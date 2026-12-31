# Performance benchmarks

From the scenario list, choose **Benchmark** for the in-game comparison. Allow about a minute. Each fullscreen mode warms up for seven seconds, then measures FPS for four seconds. On Linux and Windows it replays those same four seconds to measure mouse to screen. It samples CPU and GPU use last so the sampling cannot affect frame times. The countdown covers all modes.

The Lab uses the bundled replay and saves the comparison in `bench/video.json`. Results include `protocol: lab` in the conditions. For more stable tail percentiles or to include your own FPS limit, run `./aim bench --suite modes`. That longer test updates the same comparison. **History** lists [every earlier result](#history).

```sh
./aim bench
./aim bench --suite play --start 20 --seconds 2 --repeat 5
./aim bench --run RUN_ID --save
./aim report
```

`bench` feeds a saved replay through the game's normal input, simulation and drawing code at its original pace. It then opens a page with the results and prints a short summary. `report` opens the last page again. Add `--json` for the numbers alone. The full benchmark takes about a minute and opens several windows.

The first benchmark picks the completed player run with the most mouse input per second and reuses it. Before you have one, it plays the run that comes with the game. Pass `--run` with a saved run's ID to switch, or `--run sample` for the one that comes with the game, which is the same on every PC. By default it measures 5 seconds from 10 seconds in, three times, after 1.2 seconds of warm-up.

## What each suite measures

- **play** reports FPS, frame time and the delay from each mouse event to the first finished frame that shows it (`input_to_frame_ms`), at p50, p99, p99.9 and p99.99. On Linux and Windows with an NVIDIA card, where we draw in images of our own, finished means that the GPU has drawn it. Elsewhere it is the return of the present call, or with Enhanced VSync the end of drawing. FPS counts every frame that was finished, each the newest there was. Uncapped play may only give the desktop one of them for each refresh, so `handed_fps` says how many it was given a second, and `input_to_present_ms` is the delay until it was given one with the movement. That includes waiting for the right moment before the refresh, so compare `input_to_frame_ms` with the `input_to_present_ms` of older versions. A percentile is null if there are too few samples for it. On Linux, and on Windows with a driver that says when frames are shown, it also plays once more to measure mouse to screen: the time from each mouse event until the desktop or driver reports the first frame with it on screen. That includes waiting for the game to look at the mouse. This is the number to watch for **Enhanced VSync** and **Tearing**, which change how fresh each picture is and not how many there are. `uneven_ms` is how far the time between two pictures in the game is from the time between showing them. It needs a visible window, and following every frame lowers FPS, so that play counts for nothing else. The suite also measures CPU, GPU and memory use during play.
- **modes** plays the same part of the run in full screen uncapped, with Enhanced VSync and with tearing, and with your own FPS limit if you have set one. The page draws the frame time and mouse to screen of each on the same graphs, and lists FPS, repeated refreshes, and CPU and GPU use. It warms up for 7 seconds and measures 10, because graphics drivers lower the GPU's clock a few seconds into light work and frames then take many times longer to draw. A shorter test makes Enhanced VSync look better than it is. It plays each once unless you pass `--repeat`, takes two to three minutes, and only runs with `--suite modes`.
  On Windows, `wait_ms` says what a frame waited for on average: `gpu` for an earlier frame to be drawn, `image` for Windows to give a picture back, and `present` for it to take the new one. `presents` is how the driver shows frames: `mailbox` is the newest whole one, `immediate` can tear and `fifo` waits for each refresh. If **Tearing** says `mailbox`, the driver doesn't offer tearing. The Windows renderer records when the Vulkan present call returns. A frame can still wait in a queue or be replaced before it reaches the screen, so mouse to screen stays null. When no mode reports presentation timing, the Performance Lab shows **Input p50** and **Input p99** for mouse to frame (`input_to_frame_ms`). The modes report uses the same endpoint for its Input columns and graph. Older Lab results with neither measurement still open on Drawing.
- **idle** measures the scenario list and the ready screen once the GPU has settled. The full benchmark adds the pause menu. Each measurement covers both the game and the whole PC.
- **tools** times replay commands, and saving a run and opening the library with 10, 1,000 and 10,000 saved runs. It opens no windows.
- **arenas** compares every texture and tile size. It only runs with `--suite arenas`.

## History

Every benchmark that finishes is kept, whether you start it in the game, from the CLI or through MCP. The first time, the history also takes in the latest result and the baselines that older versions left. `latest.json`, the baselines and `--save` work as before.

In the Performance Lab, choose **History** or press H. Open a result to compare it, open its report, export it or delete it. A long list has pages: use the arrows at the top, or ← and →. Drop a file on the list to import it.

```sh
./aim bench-history --suite modes              # newest first, 20 unless you pass --limit
./aim bench-show RESULT                        # every number, or latest for the last one measured here
./aim bench-compare BEFORE AFTER
./aim bench-compare BEFORE AFTER --similar     # with all others that have the same setup as each
./aim bench-export                             # all of them, to your downloads
./aim bench-export --result ID,ID --path results.breezybench
./aim bench-import results.breezybench --check # only say what it would add
./aim bench-delete ID
./aim report --result ID
```

They answer in JSON. In MCP they are `benchmark_history`, `benchmark_result`, `compare_benchmarks`, `export_benchmarks`, `import_benchmarks`, `delete_benchmark` and `benchmark_report`.

### Comparing two results

The two can come from different computers, builds, systems and settings. The comparison starts with what differs between them. If that is more than one kind of thing, no change can be put down to any one of them. Details that only one of the two has are listed as unknown.

Play is only compared if both played the same part of the same run, tools if they used the same run, and idle use always. Whatever doesn't fit is left out, with the reason. To compare computers, use `--run sample` or the in-game benchmark, which play the same run everywhere.

Each change has a verdict:

| Verdict | Meaning |
|---|---|
| `better`, `worse`, `changed` | The 95% interval of the change leaves out 0. `changed` is for numbers where neither way is better |
| `no clear change` | The interval includes 0, so this many plays can't tell |
| `unknown` | At least one side was only measured once |

The interval is Welch's t interval on the logarithms of the separate plays, so it needs at least two on each side. Three is the default for `play`, and five or more make it much narrower. **modes** plays each mode once by default, so pass `--repeat`, or run it several times on each setup and use `--similar`. The game calls that **Add matching results**. It takes every result with exactly the same computer, build, settings and replay as each side, and counts each benchmark once. That also covers what changes between one benchmark and the next, which repeats within one can't.

An interval misses the true change 1 time in 20, so with many numbers one or two will look clear by chance. The [advice on p99](performance.md#measure-first) holds here too. To judge a code change, `tools/ab.py` is still better, because it plays the two builds in turns.

### Files

Each result is one line of JSON in `bench/history/TIME-SUITE-HASH.json`, 1 to 20 KB. It never changes, and the end of its name is the start of its SHA-256, so an edited or damaged one is noticed. It has the time, suite, computer, conditions, results, charts, the numbers of each play under `repeats`, and `rig`: the hash of the program, the system, the NVIDIA driver, the desktop and the display mode.

A `.breezybench` file has one result on each line, exactly as it was kept, so two files can be joined with `cat`. `bench-import` also takes what **Copy results** and `bench --json` give, from this version or an older one. Results that you have already are skipped, and lines that don't check out are named and left out. A result says which processor, graphics card and system it is from, and the ID of the run it played, which has the time you played it. It has no name, account or folder. It could be made up, as nothing is signed.

Deleting a result can't be undone. The latest result and baselines are files of their own and stay.

## Comparing with a baseline

`--save` keeps a result as the baseline for its suite. Later runs show the change if the conditions match. Results depend on the window size and on whether the window is visible, so leave the desktop alone while it runs. Input delay excludes the GPU queue, compositor and display. Mouse to screen includes the first two, but not the mouse or the monitor themselves. Benchmarks use a silent audio device. GPU figures need `nvidia-smi` on Linux. macOS only gives them for the whole computer.

macOS shows a window at most about 400 new pictures a second, whatever the game does. The mouse, simulation and sound carry on at 1,000 steps a second or more in between, so only the picture waits. In full screen it waits for the display, usually 60 or 120 times a second, because anything faster would tear.

To compare two builds, `python3 tools/ab.py OLD NEW` plays them in turn in hidden windows for about a minute, then shows each change with its 95% interval. Hidden windows make p99 look better than it is, because the desktop isn't drawing the game. Check p99 in a visible window too.

On Windows, `python tools/ab.py OLD NEW` plays in a small window that never takes the focus. Add `--full` to fill the monitor, which is what players get, and `--timed` for mouse to screen and repeated refreshes. `--set enhanced_vsync=on` picks a mode.

## Input lag on a virtual monitor

`python3 tools/lag.py BUILD` measures how long a mouse movement takes to reach the screen, without using yours. It plays a run in full screen on a private Hyprland with a monitor that exists only in memory, so you can keep working, and it gives the same answers with the real monitor off.

```sh
python3 tools/lag.py ./aim                                  # every mode at 240 Hz, under a minute
python3 tools/lag.py OLD NEW --rounds 5 --modes enhanced    # compare builds
python3 tools/lag.py ./aim --hz 60,144,240,360              # a set of monitors
python3 tools/lag.py ./aim --paths direct,copied            # with and without the desktop copying each frame
python3 tools/lag.py ./aim --modes 240,1000 --json          # FPS limits, and every play as JSON
python3 tools/lag.py ./aim --after tearing                  # each mode, changed to from tearing during play
```

Uncapped play comes out within a few per cent of a real 240 Hz monitor. Enhanced VSync comes out near the slow end of what a real one gave, so use that to compare builds. **Tearing is nothing like a real monitor here**, because the virtual one shows any frame at once. A change that made it look twice as quick made it 40 times slower on a real one. So check a real monitor with `./aim bench --suite modes` before you call a change to lag done, and look for what went wrong in Hyprland's log:

```sh
grep -c "page-flip is awaiting" "$XDG_RUNTIME_DIR"/hypr/*/hyprland.log   # frames that failed
grep -c "Modesetting" "$XDG_RUNTIME_DIR"/hypr/*/hyprland.log             # changes of mode
```

`python3 tools/monitor/monitor.py --hz 144 COMMAND` runs any program on the same virtual monitor.

It needs Linux with Hyprland and its headers, `g++`, `pkg-config` and `bwrap`. The monitor is `tools/monitor/screen.cpp`, which replaces parts of Hyprland's aquamarine library, so a new Hyprland can break it. It was made for 0.57.

For quick checks while changing code, `blood bench` times drawing, simulation and saving without a window or a saved run. Compare on the same computer:

```sh
blood bench --save before
blood bench --compare before
```

Blood has no garbage collector. Growth in memory or page faults during play points to allocation in the engine or the graphics driver.
