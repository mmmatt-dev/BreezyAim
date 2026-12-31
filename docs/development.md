# Working on BreezyAim

## Build and test

Use Clang and [Blood](https://github.com/anomalyco/blood#readme) on one of these:

- **Linux** x86-64 with a Wayland desktop and a graphics driver with Vulkan 1.3, or 1.2 with `VK_KHR_dynamic_rendering`. The game draws with Vulkan, talks to Wayland directly and plays sound through ALSA, so it links to `libvulkan`, `libwayland-client`, `libxkbcommon` and `libasound`.
- **macOS** on Apple silicon, with Xcode or its command line tools. The game draws with Metal in an AppKit window and plays sound through CoreAudio. It needs no permissions.

`blood check` reads the code for both. `blood build --target x86_64-unknown-linux-gnu --emit ir -o /tmp/aim-linux` on a Mac compiles the Linux version without linking it.

Put `$HOME/.blood/bin` on your PATH after running the official installer. Play and Play in browser both use `blood` from PATH. Blood reads each worktree's `package.blood` and downloads the pinned compiler if needed.

Run `blood update --check` to check for a newer release and `blood update` to install it as your default. The project pin stays in place until you change it in `package.blood`.

```sh
blood pkg fetch
blood build -o aim
blood check
blood lint
blood test
```

Large records borrow by default. Keep Vulkan structures in C field order and pass slices directly to the driver where possible. The Linux screen tests check their sizes.

Build before testing, because some tests run `./aim`. They play whole sessions through a headless game (`AIM_HEADLESS=1`) with silent audio (`AIM_SOUND=null`), for most tests. On a Mac a few also open a quiet window at the edge of the screen. One draws every screen on the GPU. Set `AIM_SHOTS` to a folder to keep those pictures. `tests/runs` holds real runs, which must replay exactly on every system. To try them, copy them into `$AIM_HOME/runs`. Add `--release` to test the optimised code that players run.

To try something in a real window without it getting in the way on Hyprland, use `tests/hidden.sh ./aim bench`. `AIM_APP_ID` changes the name the desktop knows the window by. On a Mac, `AIM_ASIDE=1 ./aim bench` leaves only a strip of the window on screen, which never takes focus or the pointer.

Before merging changes to memory, pointers, threads or C calls, also run the tests with Clang's sanitizers. They look for memory errors and leaks (ASan) and threads that share memory without coordinating (TSan):

```sh
sh tests/sanitize.sh        # both, about a minute each
sh tests/sanitize.sh tsan   # just one
```

On Linux this draws with Mesa's software driver, so install it first (`vulkan-swrast` on Arch, `mesa-vulkan-drivers` on Ubuntu). NVIDIA's driver starts threads that TSan never hears about, which crashes TSan, and leaks a little memory of its own.

There is no UBSan, because Blood only uses it on a package's own C and Objective-C files, and we have none. Blood checks its own arithmetic and bounds.

## The Windows version

It runs well on one real PC, with an RTX 3080 and a 240 Hz monitor. AMD and Intel cards and mice above 1000 Hz still have to be tried.

```sh
python3 tools/wine.py            # build it and play it in Wine
python3 tools/wine.py --update   # the same, with a newer version to update to
python3 tests/windows.py         # replays and updates, without a window
```

**Play in Wine** and **Try an update in Wine** in T3 Code do the first two. They need Wine, LLD and mingw-w64-crt (`sudo pacman -S --needed wine lld mingw-w64-crt` on Arch), or unpacked copies in `.tools` in the main checkout. This copy of Windows lives in `~/.cache/breezyaim/wine`, with its own scores and settings.

The game draws with the same Vulkan code as on Linux in a Win32 window. A thread of its own reads the mouse through raw input, and WASAPI plays the sound. Uncapped, most frames go into images of our own and Windows gets one a refresh. `src/screen/windows`, `src/speaker/windows` and `src/updater` have the code. With a driver that says when frames are shown, it times them to the screen and measures input lag as on Linux. [Making it faster](performance.md#windows) has what we know about that.

A build for players comes from the **Windows** workflow on GitHub, because the one from Linux uses another C library. It only runs when someone starts it, with `gh workflow run windows.yml --ref BRANCH`. `tools/windows.py` makes one file that needs nothing but Windows 10 or later and a graphics driver with Vulkan 1.3. `blood build` and `blood test` work on Windows after `python tools/windows.py --libs`.

To see how the game runs on a friend's PC, ask them to choose **Benchmark** in the scenario browser, then **Run benchmark** and **Copy results**. `Benchmark.cmd` runs the same test for when the menus don't work, and leaves `BreezyAim results.json` beside it.

## What players install

```sh
python3 tools/package.py   # a disk image on a Mac, an archive on Linux, or an installer on Windows, in build/package
python3 tests/package.py   # install it, start it, replay runs and open links, without a window
python3 tests/updates.py   # on Linux and a Mac, offer it updates that it should take or refuse
```

- **Windows:** `tools/windows/setup.iss` is the installer, for Inno Setup 6. It installs for one user in `%LOCALAPPDATA%\Programs\BreezyAim`, so the game can still replace its own file to update. Run `tools/windows.py` first. The test installs the game for real, so it only runs on GitHub.
- **Mac:** a disk image with the app and a link to Applications.
- **Linux:** `server/public/install.sh` puts the game in `~/.local/bin` and adds it to the desktop's apps. The website serves the script for `curl | sh`, and the archive has a copy that installs what is beside it.

Each registers `breezyaim:` links and `.breezy` files, which are replays or [scenario groups](scenario-groups.md#the-file). The system then runs `BreezyAim open LINK` or `BreezyAim open FILE`, or on a Mac hands the link or file to the app, which may be open already. `src/links.blood` and `src/scenario_links.blood` take only `breezyaim://replay/RUN`, which can end in `?t=12.5`, `breezyaim://play/RUN`, which can end in `/same-seed`, `breezyaim://group/…` and `breezyaim://scenario/…`, because any web page can send one. They only fetch from our own server, and [links to built-in scenarios](scenario-groups.md#links) need no server at all. Files go through the checks in `src/sharing.blood` ([what they are](replay-storage.md#shared-replays)) or `src/group_file.blood` ([the same for groups](scenario-groups.md#what-the-game-checks-in-a-file)). On a Mac the game goes back to the scenario browser to open it, leaving a replay, a guide or a scorecard, but a run finishes first. Elsewhere each opens a window of its own, which closes after a replay, unless the player chooses to play its scenario, and goes on to the scenario browser after a group or a scenario. A `play` link opens the ready screen with the scenario and tuning of that run. The player's own tuning stays saved, and a version that isn't in their list still plays once.

**Open in app** on the website's leaderboards and **Open in BreezyAim** on the pages of scenarios and groups use these links. **Watch** goes to `/replay/RUN` instead, where the [replay viewer](#the-replay-viewer) gets the run from the server and checks it like the desktop game does. The server sends older links, `/replay/?run=RUN` and `/play/?replay=RUN`, there too. **Play in browser** on that page goes to `/play/?run=RUN`, with `&seed=same` for the same seed. A file has no address, so the viewer and the files page put it in a small database of its own in the browser (`web/pass.js`) and open `/play/#replay` or `/play/#replay-same-seed`. The game takes it out of there, checks it like any shared replay and never adds it to the library. Games from before `play` links and `?t=` refuse both and say so, and the page mentions the newest version.

An update on Windows replaces the game without running the installer, so the game registers `.breezy` itself the first time it is used after one. Keep `replay_type` in `src/update.blood` the same as `setup.iss`.

The Mac version needs Apple silicon and macOS 15 or later. Apple hasn't notarised it, which needs a paid developer account, so players have to allow it in System Settings once. The Linux version is one program that uses the player's own Wayland, Vulkan, xkbcommon and ALSA libraries. `tools/package.py` fails if it would need a newer glibc than Ubuntu 24.04 has.

## Releasing a version

The installed game looks for a newer version when it opens, and **Update to X** in the scenario browser installs it. It only accepts versions signed with our key, which isn't on the server. `src/updater` checks that with each system's own cryptography: CNG on Windows, Security on a Mac and OpenSSL 3 or 4 on Linux. Before switching, the game checks the download and starts the new version once. The version before stays beside it until the player has used the new one.

- **Windows:** the game replaces its own file, and keeps the last one as `BreezyAim.old.exe`.
- **Mac:** it copies the app out of the disk image and swaps the whole app, so the signature that covers it stays valid. The last one is `.BreezyAim.old` in the same folder.
- **Linux:** it runs the `install.sh` that came in the download, so apps, links and file types stay up to date too. Only the copy in `~/.local/bin` updates itself, never a build of ours. The last one is `.breezyaim.old` there.

So the names and layout of the packages have to stay as they are, or games that players have can't read them. Versions before 0.2.5 could only update themselves on Windows.

The **Release** workflow sends players the newest `main`, if the game has changed since the last release. It only runs when someone starts it, with **Release to players** in T3 Code or `gh workflow run release.yml`. It runs every test on Linux, builds and checks the game on all three systems and in Chromium, then signs the builds and sends them to players. The browser version goes to `play/` in the same bucket and the replay viewer to `replay/`, which the website serves at `/play/` and `/replay/`. If Linux, Windows or the browser version fails, nobody gets the new version. If only the Mac fails, the others get it and Mac players keep the one they have until a later release works there. The Mac is one of Blacksmith's, because GitHub often has none free. It takes most of a run's paid minutes, so a dry run (`-f dry_run=true`) or a run of another branch leaves it out unless you add `-f mac=true`. It takes the version after the one players have. For a bigger step, raise `RELEASE` in `src/update.blood` and `version` in `package.blood` first. Tags such as `v0.2.2` mark what players have. Add `-f dry_run=true` to stop before signing it.

The **Website** workflow tests `server/`, applies new database migrations and deploys the website when a change to `server/` reaches `main`, and again after each release. Nothing is deployed if a test fails. The website can therefore be newer than the game that players have, so keep it working with the last release.

They need five secrets on GitHub: `UPDATE_KEY`, a copy of `~/.config/breezyaim/update-key.pem`, and `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, from a Cloudflare R2 token that may only read and write objects in `breezyaim-releases`, `SERVER_CONFIG`, a copy of `~/.config/breezyaim/server.json`, and `CLOUDFLARE_API_TOKEN`, a Cloudflare token that may edit Workers Scripts and D1 and read R2 storage. The variable `CLOUDFLARE_ACCOUNT_ID` says whose bucket. Anyone who can push to this repository could use them, so only let people push whom you trust with every player's PC.

To release by hand, run the **Release** workflow with `-f dry_run=true -f mac=true`, download `BreezyAim-windows`, `BreezyAim-mac` and `BreezyAim-linux` from it, then use `sign` with all the `BreezyAim` files in them and `upload` in `tools/release.py`.

Keep a backup of the key offline. If it is lost, every player has to download the game again. If someone else gets it, they can put a program on every player's PC. Windows warns about the first download because the game has no code signing certificate, which costs money every year.

The official Worker serves both `breezyaim.com` and `breezyaim.mmmattaus.workers.dev`. Attach the custom domain to the existing Worker in Cloudflare under **Settings > Domains & Routes** before switching the game over. Release reads `/releases/windows.json` on the new domain, and Website checks it after deploying. Both addresses must serve the same database and buckets. Keep both `/login/discord` redirect URLs registered in Discord and test login on each address.

Keep the old address working directly. Installed games use it for updates and authenticated requests without following redirects, and browser players can still [get their runs](playing.md#in-a-browser) there.

## The browser version

```sh
python3 tools/web.py              # build into build/web and serve it on localhost:8017, with the replay viewer at /replay/
python3 tools/web.py --no-serve   # only build
```

This compiles the same game to WebAssembly. It also needs `wasm-ld` from LLD, on PATH or in `.tools/lld-VERSION/bin` in the main checkout. `build/web` is a static site. Whatever hosts it should send the two headers that `tools/web.py` sends, which make the browser's clock finer.

The game waits inside its loops as it does on a desktop, which needs WebAssembly JSPI: Chrome and Edge 137, Firefox 153 and Safari 27, or later. [Older browsers](#older-browsers) get another copy of the module. `src/screen/web/window.blood`, `src/speaker/web/audio.blood` and `src/web.blood` declare the functions that the page provides. When you add one, put it in `web/` too, in the list in `web/host.js` or `web/files.js` if it suspends, and in `tools/windows/absent.c`, or the Windows game won't link. The page translates the Vulkan shaders in `assets/shaders` to WebGL as it opens, so there are no copies to update.

Requests to the leaderboard server go through `PageProcess` in `src/web.blood`, which takes the place of curl, so accounts, uploads and links are the same Blood code as on a desktop. `web/host.js` sends them. A page has no threads, so what a desktop does on those (`src/board_queue.blood`) goes to two workers that run a second copy of the same module (`aim_web_serve`): one for leaderboards and one for uploads. `web/errands.js` starts each with its first job and ends it after a minute without one. Nothing starts for players who are logged out and don't look at a leaderboard. The server is always the site that the page came from, so there are no leaderboards on `localhost:8017`.

After changing any of this, play it in a headless Chromium. The test needs Node and the desktop build, which must replay the browser's run to the same digest. Give it a folder to keep pictures.

```sh
python3 tools/web.py --no-serve && blood build -o aim && node tests/web.mjs
(cd server && npm ci) && node tests/online.mjs   # accounts, switching between them, leaderboards, links and usage stats, after the same build
node tests/files.mjs   # backups, restoring and shared replays on the files page
```

`tests/online.mjs` starts the real Worker and an empty database on this computer, with a stand-in for Discord (`server/test/local.ts`). It never contacts the official server. Its databases and those of the server's tests are thrown away, so on Linux `TMPDIR=/dev/shm` makes both much faster.

It draws on the CPU, so measure speed on a real GPU, with a window.

To play a run in Firefox, WebKit (Safari's engine) and Chromium, use `tests/engines.mjs`, which needs Playwright and its browsers from outside this repository. It opens windows, and only the one with focus gets the mouse, so give it a display of its own, such as Xvfb. WebKit on Linux is not Safari: also try Safari on a Mac before relying on anything about the mouse, sound or full screen.

### Older browsers

`python3 tools/web.py --fallback` also makes `aim-fallback.wasm` and `files-fallback.wasm`, with [Binaryen](https://github.com/WebAssembly/binaryen)'s `wasm-opt` on PATH (`binaryen` on Arch). Its Asyncify pass rewrites the module so that it can put its stack aside and return to the page whenever it has to wait. `web/wait.js` picks the copy and has the few lines that both ways need. Browsers with JSPI never load it, and without the copies older browsers are told to update. Release makes them.

- The game's copy is 6.4 MB instead of 4.4 (2.4 MB instead of 1.7 compressed) and takes over a minute to make. In Chromium, Firefox and WebKit the game's own work for a frame had a median of 0.04 to 0.06 ms with JSPI and 0.05 to 0.06 ms without, in a simple scenario.
- The calls that wait come from `SUSPEND` in `web/host.js` and `WAITING` in `web/files.js`. Keep each of those lists on one line, because `tools/web.py` reads them.
- `FALLBACK=1` makes every browser test use the copies. Firefox 142 and WebKit 26.0, which have no JSPI, played runs that the desktop game replays exactly.

### Mouse movement

`movementX` is in CSS pixels, so it isn't a count of the mouse unless `devicePixelRatio` is 1. With real X11 events on Linux, Chromium 161, Firefox 162 and WebKit 27.2 all gave 100 for 200 counts at a ratio of 2. It hasn't been measured on Windows or a Mac, or with `unadjustedMovement`, which Linux doesn't have. The game doesn't correct for it, because that would change the sensitivity of everyone who plays with scaling.

In WebKit a `pointermove` only has the last of its steps, so always add up `getCoalescedEvents()`.

### Files in the browser

The library is in IndexedDB, one entry for each file, under the same paths as on a desktop with `/aim` in front. `web/files.js` is the only thing that touches it.

`web/files.html` backs up, restores and shares with the game's own code. That is `files.wasm`, a module of about 1.7 MB built from `src/files/exports.blood`, so the page doesn't load the whole game. Both modules see files through `PageFs` in `src/web.blood`:

- Settings, groups and scenarios are in memory. Runs, backups and pictures are only there by name (`by_name`), and the page reads them while they are open.
- A name under `/outside/` is a file that the player picked or is about to download. The page reads a picked one in pieces and collects a new one in blobs, which the browser can keep on the disk. So neither is ever in memory as a whole, and 5,000 runs take about 20 MB.
- Every change is a transaction that has finished before the game goes on. A full disk is an `IoError`, as it is on a desktop.

An open game shares a Web Lock, `breezyaim-library`, and a restore needs it alone. A game that starts during a restore says so instead of opening. Anything new that changes settings or groups outside the game should use `alone` in `web/files.js` too.

The browser reports a storage quota, but Chrome gives the same number however full the disk is. Don't promise the player room because of it.

Logins are under `/aim/online`, which the game always reads from IndexedDB because tabs and workers share it. Backups leave them out, and `hold_uploads` in `src/restore.blood` keeps restored runs from being uploaded, as on a desktop.

## The replay viewer

```sh
python3 tools/web.py --no-serve --replay   # build only this, into build/replay
node tests/replay.mjs                      # try it in a headless Chromium
```

`/replay/` on the website plays `.breezy` files and runs from the leaderboards in any browser with WebGL 2 and WebAssembly SIMD: Chrome and Edge 91, Firefox 89 and Safari 16.4, or later. It is a separate, smaller module than the game: about a quarter of the size, with no imports and no JSPI, because the page calls it once for each picture and it never waits.

- `src/embed.blood` is a replay on a page. It opens, checks, simulates, plays and draws with the same code as the game, so the page has no copy of any of that. `src/embed/exports.blood` has what the page can call. Those exports have a namespace of their own, which is how the module leaves out the rest of the game.
- `replay/engine.js` makes the calls. It also runs in Node. Each replay gets an instance of its own, so a file that breaks one can't touch another.
- `replay/viewer.js` is `<breezy-replay>`, the picture with its controls and graphs. `web/painter.js` draws, as it does for the browser version. It only asks for pictures while something moves and is on the screen.
- `replay/index.html` and `page.js` are the page around it: choosing files, drag and drop, links, and what to do with a run from the leaderboards.

Any page on the website can show a replay:

```html
<script type="module" src="/replay/viewer.js"></script>
<breezy-replay run="RUN_ID" start="12.5"></breezy-replay>
```

`src="FILE.breezy"` plays a hosted file instead, and `open(bytes)` one that the page already has. The top of `viewer.js` lists the rest. A file on another site needs CORS headers from there. The home page only loads the viewer once somebody presses play.

### Files on other sites

`/replay/?src=ADDRESS` plays a `.breezy` file from any `https://` address, so a link to our site can show a stranger's file. These keep that safe, so don't loosen one without the others:

- The visitor's browser fetches the file, never our server. It sends no cookies, login or referrer, and stops after 8 MB.
- The module has no imports, so a file that breaks it still can't reach the page, the network or another replay. `open_shared` checks the file as it does for one that a player double-clicks.
- The page puts names and numbers from the file in as text, and never shows what the other server says went wrong. Its Content-Security-Policy refuses code from anywhere but our own site.
- The picture and the title name the site it came from. Nothing about it says leaderboard, rank or player, because a file can claim any scenario name, and its inputs can come from a program.

A file can still waste time. The longest and busiest that we could make, ten minutes with 12 targets, freezes its own tab for about four seconds. The other site also sees the visitor's IP address, as with any link to it.

### Previews in chats

For `/replay/RUN`, the server puts the player, score, scenario and rank in the page's `og:` tags, and the moment if the link has one. It names players as the leaderboard does and says nothing about a run that is hidden or whose player left. The card is of the small kind, `summary`, with the icon beside it. Links to files on other sites get the general one, as our server never opens those.

The tests check it against the digest that the desktop game gives. After changing how it looks or draws, also try Firefox and Safari, which the test doesn't cover.

## Checking replays on a server

`check_replay` in `src/verify.blood` takes a replay file and the scenario it names, plays the run again from its seed and inputs, and works out the score itself. It refuses the file if that isn't what the file claims. Nothing uses it yet. A server should look the scenario up by the ID in the file, from its own copies. Replays from before scenarios had files of their own need none.

```sh
python3 tools/verifier.py           # build into build/verifier/verify.wasm
python3 tools/verifier.py --bench   # and time it on tests/runs, or on the files and folders you name
```

This needs the same linker as the browser version, and the benchmark needs Node. To see what a change to the simulation does, keep the old module and compare. It fails if the two ever give a different answer:

```sh
node tools/verifier.mjs build/verifier/verify.wasm --against old.wasm ~/.local/share/breezyaim/runs
```

`src/sweep.blood` is what makes it quick. When there is one target that never dies and doesn't react, its path doesn't depend on the player, so it works out a quarter of a second at a time, two numbers to an instruction. Every other scenario goes through `Run.advance` as in the game, and only the error is left to be summed in bulk. Both give the same score and digest as the game, to the bit. The error may be off by one part in ten billion, and if that could change its last digit, the run is played again the long way.

**When you change how targets move or how a run is scored, change `src/sweep.blood` too.** The tests in `src/verify_tests.blood` play every kind of scenario both ways and fail if they differ.

## Updating assets

After editing `assets/title.svg`, run `rsvg-convert -w 512 -h 117 title.svg | magick - -background white -alpha background title.png` and put its base64 text in `src/assets.blood`. The white stops dark edges when the game scales it.

The menus use Fredoka for small text and Titan One, the title's font, for headings, buttons and the HUD. Both are under the SIL Open Font License, which is beside them in `assets/fonts`. After changing a font or `assets/splat.svg`, run `python3 tools/font.py`. It needs numpy, scipy, Pillow and fontTools.

After editing a shader in `assets/shaders`, run `glslc -O --target-env=vulkan1.3 scene.frag -o scene.frag.spv`, or the same for the `.vert` file you changed, and put its base64 text in `src/screen/linux/shaders.blood`. For the Mac, make the same change in `scene.metal` and paste it into `src/screen/mac/shaders.blood`. A test fails when a copy differs from its file.

## Layout

- `src/simulation.blood` owns seeded motion, aim, scoring and the replay verification digest.
- `src/verify.blood` checks replays for a server, and `src/sweep.blood` is its quick way to simulate them.
- `src/pattern.blood` picks and runs a target's moves, and holds the scenarios made from them. `src/range.blood` has health, guns, several targets and points. `src/preview.blood` measures moves and generates aimbot inputs for previews.
- `src/session.blood` runs the game loop and moves between screens. `src/game.blood` is the window during a run, and `src/menu.blood` and `src/browser.blood` are the screens around it.
- `src/canvas.blood` turns a screen into triangles. `src/arena.blood` lays out the room behind it, which the GPU keeps and places by itself. `src/sound.blood` makes the hits.
- `src/screen/` is the window, renderer, mouse, keyboard and clipboard. `screen.blood` picks between `linux/` (Vulkan and Wayland), `mac/` (Metal and AppKit) and `web/` (WebGL 2 and the DOM). `src/speaker/` does the same for sound and `src/meter/` for the benchmark's measurements. Nothing else depends on the system.
- `src/screen/linux/beat.blood` decides when to draw with Enhanced VSync. It measures how long drawing takes, learns how much time to spare the compositor needs, and leaves out a refresh when the last frame has not shown up in time. Keep times that suit one computer out of it. Its tests play it against pretend compositors.
- `src/screen/linux/awake.blood` gives an NVIDIA GPU empty jobs while a frame waits for its time, with Enhanced VSync or an FPS limit. Without them the GPU goes to sleep and takes 1 to 3 ms over a frame instead of 0.2.
- `src/screen/linux/hold.blood` decides which uncapped frames the desktop gets. Hyprland shows the first one that comes after a refresh, so we hold them back and give it the newest just before the next. It uses the refreshes `beat.blood` has found, learns how long the desktop takes to take a frame, and gives it every frame again wherever holding them does not help. Its tests play it against pretend desktops too.
- `src/screen/linux/gap.blood` spaces out frames that tear. Each needs a moment to go on the screen, and between two scans there is only room for one.
- `src/screen/linux/lag.blood` works out the input lag for the FPS meter from the frames the desktop says it showed. Where nothing else asks about those, it asks about a few, four times a second.
- `src/screen/linux/share.blood` hands the desktop our own images on NVIDIA, where the driver's swapchain is slow. Only frames that follow each other at once use it. Enhanced VSync, plain VSync, an FPS limit and every other graphics card go through the swapchain, and so does everything else as soon as any step of sharing fails. `marks.blood` tells it when the GPU has finished a frame without the 2 us that a fence costs, and `ahead.blood` sends uncapped frames to the GPU four at a time, before they are filled in.
- `src/freezes.blood` logs the times the picture stood still during play ([how to read it](performance.md#why-did-it-freeze)).
- `src/colour.blood` has the preset colours and the box for picking any colour.
- `src/keys.blood` names the keys and buttons and says which action each one does.
- `src/viewer.blood` plays replays back and seeks in them. `src/replay_controls.blood` draws its controls and saves their shortcuts.
- `src/runs.blood` keeps the library of runs and `src/analysis.blood` queries it. `src/replay.blood` has the layout of a replay file and `src/recording.blood` packs its inputs, with help from the coder in `src/squeeze/` ([how it works](replay-storage.md)). `src/technique.blood` measures flicks, turns, speed matching and shakiness. `src/scenarios.blood` loads scenarios from player data, and `src/settings.blood` saved settings.
- `src/backup.blood` packs the player's data into one file and `src/restore.blood` puts it back ([how it works](backups.md#the-file)). `src/archive.blood` reads and writes the ZIP file they use. `src/data_folder.blood` finds and moves the data folder, and `src/data_page.blood` has the page for all of it. If you save a new kind of file, add it to `part_of` or it won't be backed up.
- `src/commands.blood` lists every command once for the CLI and MCP. `src/main.blood` runs the CLI and `src/mcp_server.blood` the MCP server, with Blood's `mcp` package.
- `src/online.blood` talks to the leaderboard server, which is the TypeScript in `server/` ([how it works](leaderboards.md)). `src/submissions.blood` uploads personal bests for players who joined. `src/account.blood` has their account and that choice, and `src/account_page.blood` has the page for it ([how it works](accounts.md)). `src/sharing.blood` writes and reads the replays that players send each other, `src/group_file.blood` does the same for scenario groups, `src/scenario_links.blood` has links to scenarios ([how they work](scenario-groups.md#links)), and `src/links.blood` opens what the system hands to the game.
- `src/usage.blood` counts what gets used and reports it without an ID ([what is sent](usage-stats.md)).
- `src/web.blood` runs the game in a browser tab, and `web/` is the page around it: `window.js` has the canvas, input and frame timing, `painter.js` draws with WebGL, `files.js` keeps files in IndexedDB, `host.js` and `errands.js` talk to the leaderboard server with `worker.js` in the background, and `files.html` with `shelf.js` is the page for backups, restoring and sharing. `src/web_files.blood` does that page's work ([how](#files-in-the-browser)).
- `src/embed.blood` plays a replay on a web page, and `replay/` is that page and the element that others can use ([how it works](#the-replay-viewer)).
- `src/bench.blood` measures performance. `src/page.blood` is its page. `src/bench_history.blood` keeps every result, compares two and reads and writes files of them ([how](benchmarks.md#history)), and `src/bench_page.blood` has the pages for that in the game. `src/speed_bench.blood` holds the small benchmarks for `blood bench`.

See [performance benchmarks](benchmarks.md) for measuring changes, [making it faster](performance.md) for what limits FPS and input lag and what to try next, and the [CLI and MCP reference](agents.md) for replay storage and analysis.
