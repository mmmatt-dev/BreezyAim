// The virtual monitor of tools/monitor.py, loaded into a private Hyprland with LD_PRELOAD. It replaces the parts of libaquamarine that would open a seat or a
// monitor with nothing at all, and turns the headless output into a screen that refreshes on time: a frame committed
// before a refresh, whose drawing is done by then, is shown at that refresh. A tearing frame is shown once it is drawn.
// AIM_LATCH_US is how long before a refresh a real card stops taking frames for it, and AIM_CARD is the GPU's render node.
#include <aquamarine/backend/Backend.hpp>
#include <aquamarine/backend/DRM.hpp>
#include <aquamarine/backend/Headless.hpp>
#include <aquamarine/backend/Session.hpp>
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <drm_fourcc.h>
#include <fcntl.h>
#include <linux/sync_file.h>
#include <sys/ioctl.h>
#include <unistd.h>
#include <cstring>
#include <map>

using namespace Aquamarine;
using namespace Hyprutils::Memory;
using namespace std::chrono;
#define SP CSharedPointer

// No seat, no card. Ever.
std::vector<SP<CDRMBackend>> CDRMBackend::attempt(SP<CBackend>) { return {}; }
SP<CSession>                 CSession::attempt(SP<CBackend>) { return nullptr; }

static const char* card() {
    const char* c = getenv("AIM_CARD");
    return c ? c : "/dev/dri/renderD128";
}
static int renderNode() {
    static int fd = open(card(), O_RDWR | O_CLOEXEC);
    return fd;
}
int CHeadlessBackend::drmFD() { return renderNode(); }
int CHeadlessBackend::drmRenderNodeFD() { return renderNode(); }

// What the card can draw to, asked the way the real backend does.
static std::vector<SDRMFormat> cardFormats() {
    std::vector<SDRMFormat> out;
    auto devices   = (PFNEGLQUERYDEVICESEXTPROC)eglGetProcAddress("eglQueryDevicesEXT");
    auto name      = (PFNEGLQUERYDEVICESTRINGEXTPROC)eglGetProcAddress("eglQueryDeviceStringEXT");
    auto display   = (PFNEGLGETPLATFORMDISPLAYEXTPROC)eglGetProcAddress("eglGetPlatformDisplayEXT");
    auto modifiers = (PFNEGLQUERYDMABUFMODIFIERSEXTPROC)eglGetProcAddress("eglQueryDmaBufModifiersEXT");
    EGLDeviceEXT all[16];
    EGLint       n = 0;
    devices(16, all, &n);
    for (int i = 0; i < n; i++) {
        const char* node = name(all[i], EGL_DRM_RENDER_NODE_FILE_EXT);
        if (!node || strcmp(node, card()))
            continue;
        EGLDisplay d = display(EGL_PLATFORM_DEVICE_EXT, all[i], nullptr);
        if (!eglInitialize(d, nullptr, nullptr))
            break;
        for (uint32_t format : {DRM_FORMAT_XRGB8888, DRM_FORMAT_ARGB8888, DRM_FORMAT_XBGR8888, DRM_FORMAT_ABGR8888}) {
            EGLuint64KHR mods[128];
            EGLBoolean   external[128];
            EGLint       m = 0;
            if (!modifiers(d, format, 128, mods, external, &m))
                continue;
            SDRMFormat f{.drmFormat = format, .modifiers = {}};
            for (int k = 0; k < m; k++)
                if (!external[k])
                    f.modifiers.push_back(mods[k]);
            out.push_back(f);
        }
        break;
    }
    return out;
}
std::vector<SDRMFormat> CHeadlessBackend::getRenderFormats() {
    static const auto formats = cardFormats();
    return formats;
}

// Stands in for the output's backend, so that Hyprland treats it as a real monitor: with a refresh rate and tearing.
class CMonitorBackend : public IBackendImplementation {
  public:
    SP<IBackendImplementation> real;
    eBackendType                           type() override { return AQ_BACKEND_DRM; }
    bool                                   start() override { return true; }
    std::vector<SP<SPollFD>>               pollFDs() override { return {}; }
    int                                    drmFD() override { return renderNode(); }
    bool                                   dispatchEvents() override { return true; }
    uint32_t                               capabilities() override { return 0; }
    void                                   onReady() override {}
    std::vector<SDRMFormat>                getRenderFormats() override { return real->getRenderFormats(); }
    std::vector<SDRMFormat>                getCursorFormats() override { return {}; }
    bool                                   createOutput(const std::string&) override { return false; }
    SP<IAllocator>                         preferredAllocator() override { return real->preferredAllocator(); }
    std::vector<SP<IAllocator>>            getAllocators() override { return real->getAllocators(); }
    CWeakPointer<IBackendImplementation>   getPrimary() override { return real->getPrimary(); }
    int                                    drmRenderNodeFD() override { return renderNode(); }
};

// Hyprland offers explicit sync only when one of its backends is DRM. This one says so when it is first asked, for that,
// and not when the lease protocol asks next, which would want a real card.
class CSyncBackend : public CMonitorBackend {
  public:
    int          asked = 0;
    eBackendType type() override { return asked++ ? AQ_BACKEND_NULL : AQ_BACKEND_DRM; }
};
const std::vector<SP<IBackendImplementation>>& CBackend::getImplementations() {
    static std::vector<SP<IBackendImplementation>> all;
    static auto                                    sync = makeShared<CSyncBackend>();
    all         = implementations;
    sync->real  = implementations.at(0);
    sync->asked = 0;
    all.push_back(sync);
    return all;
}

static const auto LATCH = microseconds(getenv("AIM_LATCH_US") ? atoi(getenv("AIM_LATCH_US")) : 0);

struct SScan {
    bool                     pending = false, immediate = false;
    int                      fence = -1;
    unsigned                 seq   = 0;
    steady_clock::time_point origin = steady_clock::now(), committed;
    // The pictures that will be on the screen and that are. A client must not get one back before the next is up.
    SP<IBuffer> coming, showing;
};
static std::map<CHeadlessOutput*, SScan> scans;

SP<IBackendImplementation> CHeadlessOutput::getBackend() {
    static SP<CMonitorBackend> stand;
    if (!stand) {
        stand       = makeShared<CMonitorBackend>();
        stand->real = backend.lock();
    }
    return stand;
}

static nanoseconds period(const COutputState::SInternalState& s) {
    int64_t mHz = s.mode ? s.mode->refreshRate : s.customMode ? s.customMode->refreshRate : 0;
    return nanoseconds(1000000000000LL / (mHz > 0 ? mHz : 60000));
}

// When the frame's drawing was done: the past, or nothing if it still goes on.
static bool drawn(int fence, steady_clock::time_point& at) {
    if (fence < 0)
        return true;
    sync_fence_info info[8] = {};
    sync_file_info  file    = {};
    file.num_fences     = 8;
    file.sync_fence_info = (uint64_t)info;
    if (ioctl(fence, SYNC_IOC_FILE_INFO, &file) < 0 || file.status < 0)
        return true;
    if (file.status == 0)
        return false;
    for (unsigned i = 0; i < file.num_fences; i++)
        at = std::max(at, steady_clock::time_point(nanoseconds(info[i].timestamp_ns)));
    return true;
}

bool CHeadlessOutput::pendingPageFlip() { return scans[this].pending; }

bool CHeadlessOutput::commit() {
    auto& scan = scans[this];
    if (scan.pending)
        return false; // as a real card says while a flip is on its way
    const auto snapshot = state->snapshot();
    const auto s        = snapshot.state();
    scan.fence          = (s.committed & COutputState::AQ_OUTPUT_STATE_EXPLICIT_IN_FENCE) && s.explicitInFence >= 0 ? fcntl(s.explicitInFence, F_DUPFD_CLOEXEC, 0) : -1;
    scan.immediate      = s.presentationMode == AQ_OUTPUT_PRESENTATION_IMMEDIATE;
    scan.committed      = steady_clock::now();
    scan.pending        = true;
    scan.coming         = s.buffer;
    if (scan.coming)
        scan.coming->backendPin();
    supportsExplicit    = true;
    events.commit.emit();
    state->consume(snapshot);
    needsFrame = false;

    const auto P = period(s);
    // `next` looks again until the frame can be shown. Shared so that it can name itself.
    auto next = std::make_shared<std::function<void(steady_clock::time_point)>>();
    *next     = [this, weak = self, P, next](steady_clock::time_point tick) {
        if (!weak) {
            *next = nullptr;
            return;
        }
        auto& scan = scans[this];
        auto  done = scan.committed;
        bool  ok   = drawn(scan.fence, done);
        if (!ok || (!scan.immediate && done > tick - LATCH)) {
            const auto again = scan.immediate ? steady_clock::now() + 20us : tick + P;
            backend->addTimer(again, [next, again] { if (*next) (*next)(again); });
            return;
        }
        if (scan.fence >= 0)
            close(scan.fence);
        scan.fence   = -1;
        scan.pending = false;
        const auto gone = std::exchange(scan.showing, std::exchange(scan.coming, nullptr));
        if (gone)
            gone->backendUnpin();
        const auto at  = (scan.immediate ? done : tick).time_since_epoch();
        timespec   when{.tv_sec = duration_cast<seconds>(at).count(), .tv_nsec = (at % 1s).count()};
        const auto keep = weak;
        auto       self_ = next; // outlives the reset below
        events.present.emit(IOutput::SPresentEvent{.presented = true, .when = &when, .seq = ++scan.seq, .refresh = (int)P.count(),
                                                   .flags = (scan.immediate ? 0u : (uint32_t)AQ_OUTPUT_PRESENT_VSYNC) | AQ_OUTPUT_PRESENT_HW_CLOCK | AQ_OUTPUT_PRESENT_HW_COMPLETION});
        if (keep && !frameScheduled)
            events.frame.emit();
        backend->backend->addIdleEvent(makeShared<std::function<void()>>([self_] { *self_ = nullptr; }));
    };
    const auto now  = steady_clock::now();
    const auto tick = scan.immediate ? now : scan.origin + ((now + LATCH - scan.origin) / P + 1) * P;
    backend->addTimer(tick, [next, tick] { if (*next) (*next)(tick); });
    return true;
}

// A real card asks for a frame at once when no flip is on its way, and otherwise when it lands.
void CHeadlessOutput::scheduleFrame(const scheduleFrameReason) {
    needsFrame = true;
    if (frameScheduled || scans[this].pending)
        return;
    if (!framecb)
        framecb = makeShared<std::function<void()>>([this, weak = self] {
            if (!weak)
                return;
            frameScheduled = false;
            if (!scans[this].pending)
                events.frame.emit();
        });
    frameScheduled = true;
    backend->backend->addIdleEvent(framecb);
}
