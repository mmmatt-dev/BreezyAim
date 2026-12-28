#!/bin/sh
# Run the tests with Clang's sanitizers: both, or the one named (asan or tsan).
cd "$(dirname "$0")/.." || exit 1
if [ "$(uname)" = Linux ]; then
    # NVIDIA's driver starts threads behind TSan's back, which crashes it. Mesa's software driver does not.
    for driver in "$VK_DRIVER_FILES" /usr/share/vulkan/icd.d/lvp_icd*.json; do [ -f "$driver" ] && break; done
    [ -f "$driver" ] || { echo "Install Mesa's software Vulkan driver first. See docs/development.md" >&2; exit 1; }
    export VK_DRIVER_FILES="$driver"
    # Keep the driver loaded, so that leak reports can tell its memory from ours.
    export VK_LOADER_DISABLE_DYNAMIC_LIBRARY_UNLOADING=1
fi
export TSAN_OPTIONS="suppressions=$PWD/tests/tsan.txt"
[ $# -gt 0 ] || set -- asan tsan
failed=0
for kind in "$@"; do blood test --release "--$kind" || failed=1; done
exit $failed
