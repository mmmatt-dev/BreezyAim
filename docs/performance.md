# Making it faster

What limits a frame and input lag today, what to try next, and what has already failed. The numbers are from December 2026, on a Ryzen 5800X and an RTX 3080 with Hyprland 0.57.2, in full screen at 1920x1080. [Windows](#windows) has a section of its own. Update them when you change something here.

## Measure first

| To check | Use |
|---|---|
| FPS and frame times of two builds | `python3 tools/ab.py OLD NEW` |
| Mouse to screen, on any refresh rate | `python3 tools/lag.py OLD NEW` |
| What the player gets | `./aim bench --suite modes` on a real monitor |

- **FPS and typical frame time** are steady. A change of 1% shows up in a minute.
- **p99 and p99.9 are noisy.** Don't believe a change under 15% without more pairs. A hidden window also shows half the p99 of a visible one, because the desktop isn't drawing the game.
- **Enhanced VSync settles differently from one play to the next**, so compare it over at least five rounds.
- **Notifications change everything.** While one is showing, Hyprland copies every frame and doesn't tear. Test both with `--paths direct,copied`.
- **Tearing only behaves like itself on a real monitor.** See [the benchmark guide](benchmarks.md) for what to look for in Hyprland's log.
- **Changing mode during play can go wrong** in ways that starting in it can't. Test that with `--after MODE`.
- **FPS counts frames drawn in full, each the newest one ready to show.** The screen shows only as many as it refreshes. Keep it that way, or numbers from different versions can't be compared.

## Why did it freeze?

The game logs every time the picture stands still for 0.1 s or more during play, in `freezes.jsonl` next to the runs. It keeps the last 200 and saves them when the run pauses or ends. `./aim freezes` lists the newest first. A frame now and then in the middle of a freeze doesn't split it in two: the game gives a desktop that hangs another frame after a while, but nobody sees it.

| What it says | What happened |
|---|---|
| `game_stuck_ms` much less than `frozen_ms` | The game was running, but the desktop or the graphics driver took no frames. |
| `waited_for_cpu_ms` close to `frozen_ms` | Other programs had the CPU. |
| `ran_ms` close to `frozen_ms` | The game itself was busy. |
| None of these, and high `memory_pressure_pct` or `disk_pressure_pct` | The PC was probably short of memory, or waiting for the disk. |

For the first kind, see what the driver said when it `ended`: `journalctl -k --since "10 minutes ago" | grep -i nvidia`.

**`Flip event timeout on head 0`** means that NVIDIA's driver never heard that a frame had reached the screen. It gives up after exactly 3 seconds and holds up all of Hyprland until then, so the mouse stops too. We saw it twice, on 29 December 2026, with tearing on, driver 620.85.02 and Hyprland 0.57.2. It didn't come from our rendering, as the desktop only gets frames that the GPU has finished. From the log and the source of both, this is how it most likely comes about:

1. A torn frame reaches Hyprland before the last one is done, and fails. `gap.blood` makes that rare, but a frame that takes longer than usual to go on the screen still causes it.
2. Hyprland puts the screen's format back, even if it never changed. That alone makes its next frame a change of mode, which has to finish before anything else happens.
3. Since version 615, NVIDIA's driver waits for that change's own frame, and sometimes never hears of it ([their issue](https://github.com/NVIDIA/open-gpu-kernel-modules/issues/1361)).

[A fix in Hyprland](https://github.com/hyprwm/Hyprland/pull/17164) for the first step came after 0.57.2. Until it is out, playing without tearing avoids this way into it. Omarchy has [a change to its package](https://github.com/omacom/omarchy-pkgs/pull/4411) for the second. We haven't tested any of these, as the freeze is too rare to bring about at will.

It doesn't take a busy PC: nothing else was running the second time. That one came 0.4 s into a run, after Hyprland had turned down five frames within about 1,500. Later in a run there are usually tens of thousands between two. We left the start of a run as it is, since the fix in Hyprland should cover it too, and a change there needs a real monitor to test.

## Where a frame's time goes

Uncapped play runs at about 44,000 FPS, or 23 us a frame. Most take 19, and the clean-up below makes up the difference. The GPU sets that pace, and the CPU spends most of a frame waiting for it.

| GPU | us a frame |
|---|---:|
| Pixels, about 6.4 us for each million | 12 |
| Fixed cost inside the frame | 5 |
| Gap before the next frame | 2 |

| CPU | us a frame |
|---|---:|
| Clean-up in NVIDIA's driver ("the nudge"): 45 us every eighth frame | 5.5 |
| Looking for input | 2.3 |
| Submitting frames, four at a time | 1 |
| Handing it to the desktop | 1.9 |
| Finding a free image | 0.8 |
| Everything else, the game included | 0.7 |

## Pushing FPS further

We once hoped for 54,000 FPS. Two of the ideas behind that number gained nothing when we tried them (see below), and FPS no longer changes input lag. So there is little left to win here:

1. **Do the nudge somewhere else.** In `share.blood` we present a hidden 64x64 picture every eighth frame, because NVIDIA's driver only cleans up when something is presented. The GPU runs out of work meanwhile, which costs about 3 us a frame and is most of today's p99. A thread with a queue of its own might do it without holding up play. A rarer nudge isn't the answer: every 32 frames gave 3% more FPS, but a p99 of 80 us instead of 51.
2. **Look for input more cheaply.** About 1 us of CPU time.

**Frames go to the GPU before there is anything in them** (`ahead.blood`). Each send used to stop the GPU for a moment between two frames. Now one send brings four, and each waits for a count that the CPU raises once it has filled the frame in, so a frame still looks for input as late as before. That gave 5.5% more FPS, and 7% in full screen. Frozen for six seconds with frames waiting, the game held up no other program.

## Cutting input lag

**Uncapped lag no longer depends on FPS.** Hyprland takes the newest frame just after a refresh and shows it at the next, so with every frame handed over, what you see is always more than a refresh old: about 6.3 ms at 240 Hz. Going from 14,000 to 37,000 FPS took 0.1 ms off that.

**So we hold frames back until just before each refresh** (`hold.blood`). If nothing has changed since the last refresh, Hyprland takes a frame as soon as one comes. Mouse to screen p50 on virtual monitors:

| Refresh rate | Every frame handed over | Held back | Held back, frames copied |
|---:|---:|---:|---:|
| 60 Hz | 25.3 ms | 10.1 ms | 11.9 ms |
| 144 Hz | 10.5 ms | 4.4 ms | 6.1 ms |
| 240 Hz | 6.3 ms | 2.6 ms | 4.4 ms |
| 360 Hz | 4.2 ms | 1.8 ms | 3.7 ms |

A real 240 Hz monitor gives 6.3 and 2.7 ms. How early a frame has to be there is learned from how long the desktop takes to take one. In the first moments after going to full screen that is long, so those are forgotten after a second. They used to keep us from holding frames at all in most plays.

About half a refresh of that is only the wait for a movement to be in a picture at all, so at 240 Hz just 0.5 ms is left to gain. What is left to do:

1. **Copied frames.** NVIDIA's driver holds Hyprland up for 2 ms every 500 frames or so that it copies. We allow for that with every frame, because the alternative is a repeated refresh each time. Being able to tell when the next one is due would save 1.5 ms.
2. **Other windows that keep moving**, such as a notification sliding in. Each costs up to about three repeated refreshes, and then every frame is handed over again for a while.
3. **Cards that use the swapchain**, and an FPS limit below four times the refresh rate, get none of this. With a limit of 240 on a 240 Hz screen, lag is 5 to 9 ms, depending on when the frames happen to come.
4. **Take in input later when the GPU is the limit.** A frame waits up to 15 us for the GPU after looking for input. This matters most with tearing.

**A high FPS limit holds frames back too**, as on Windows. Four frames a refresh are enough to choose the newest from, and the game wakes up between two to hand it over. At 1,000 FPS that takes no more CPU time, as long as it sleeps until the GPU is done and doesn't keep asking. Mouse to screen p50 on virtual monitors in January 2027:

| Refresh rate and limit | Every frame handed over | Held back |
|---|---:|---:|
| 60 Hz, 240 FPS | 26.9 ms | 15.7 ms |
| 60 Hz, 600 FPS | 25.8 ms | 12.2 ms |
| 144 Hz, 600 FPS | 11.3 ms | 6.7 ms |
| 240 Hz, 1,000 FPS | 6.9 ms | 4.3 ms |
| 240 Hz, 2,000 FPS | 6.7 ms | 3.2 ms |

**On a slow graphics card only one uncapped frame is on its way at a time**, as on Windows, because a second would wait behind it and get older. With 3 ms a frame at 240 Hz that took mouse to screen from 13.3 to 10.7 ms at p50 and from 23.5 to 13.7 ms at p99. FPS went from 351 to 345. Windows gets to 5.4 ms by also starting a frame just in time for the refresh, which Linux doesn't do yet. An RTX 3080 never needs any of this, not even at 4K.

**Enhanced VSync now has about the same lag as uncapped play**, for 27 W instead of 210 W on an RTX 3080. The card used to go to sleep between frames, and then took 1 to 3 ms over the next one instead of 0.2. Its clock had little to do with it. Now we give it empty jobs while a frame waits (`awake.blood`). At 360 Hz it never had time to go to sleep. Mouse to screen p50 and power use:

| Refresh rate | Before | GPU kept awake |
|---:|---:|---:|
| 60 Hz | 10.5 ms, 17 W | 9.9 ms, 18 W |
| 144 Hz | 5.0 ms, 19 W | 4.2 ms, 23 W |
| 240 Hz | 5.4 ms, 21 W | 2.6 ms, 27 W |
| 360 Hz | 1.9 ms, 26 W | 1.9 ms, 26 W |

An FPS limit gets the same quick frames. Drawing two frames for each refresh took 3.8 to 4.3 ms at 240 Hz and made movement less even, so that is not worth another try.

Nobody has looked yet at how long the mouse's own events take to arrive, at which core each thread runs on, or at timer slack and page faults. Those may be behind what is left of p99.9.

## Tearing

It has the least lag of all, 0.3 ms at p50 and 0.9 ms at p99 on a real 240 Hz monitor. That is until Hyprland says a frame is shown, which is up to 0.2 ms before it is. A notification stops the tearing while it is up, and then frames are held back until just before each refresh, as in uncapped play.

**Each frame has to wait its turn** (`gap.blood`). With full-screen frames going straight to the screen, Hyprland 0.57 forgets that the last one is still on its way. If the next one comes too soon, showing it fails, and Hyprland copies the picture and waits for two refreshes. That happened about 115 times a second. So frames come at least 0.3 ms apart, and none at all in the 0.5 ms between two scans, where there is only room for one. Measured over 4 plays:

| | FPS | Mouse to screen p50 | p99 | Failed frames in 4 s |
|---|---:|---:|---:|---:|
| As soon as the last one is said to be shown, images from the driver | 4,107 | 0.28 ms | 8.2 ms | 98 |
| The same, but in bursts | 877 | 12.7 ms | 17.2 ms | 462 |
| Waiting their turn | 2,872 | 0.29 ms | 0.9 ms | 0 |

The bursts came from giving up on tearing too soon. The game draws one frame at a time while it takes them to tear, and otherwise as many as it can. But Hyprland never tears while they come in bursts. So the game takes them to tear until 8 in a row have waited for a refresh, and tries again every 128 refreshes.

**Draw in BGRA8.** Desktops have their own picture in that order. For one in another order to go straight to the screen, Hyprland has to change the monitor's mode, which stops the picture for a few refreshes.

Hyprland also needs care on the way out. It goes on by the last word it got about tearing, even once the object that gave it is gone, and then shows nothing new until the pointer moves. `Window.calm` hands it two frames that it has to draw itself before it says that the window no longer tears. Check every change here with `python3 tools/lag.py ./aim --after tearing`, which says when the picture stood still.

It stays experimental until someone has **watched it on a real monitor**, during quick flicks as well as slow tracking. The virtual one can't show what a tear looks like.

## Windows

Measured in January 2027 on the same PC with Windows 11, driver 621.47 and a real 240 Hz monitor, in full screen at 1920x1080. "Before" gave Windows every frame.

| | Before | Now |
|---|---:|---:|
| Uncapped FPS | 10,546 | 51,153 |
| Frame time p50 | 0.086 ms | 0.017 ms |
| Frame time p99 | 0.376 ms | 0.074 ms |
| Frame time p99.9 | 0.41 ms | 0.44 ms |
| Uncapped, mouse to screen p50 | Not known | 2.9 ms |
| Enhanced VSync, mouse to screen p50 | 14.0 ms | 2.8 ms |
| Enhanced VSync, mouse to screen p99 | 16.3 ms | 5.5 ms |

In plays of 42 seconds, 3 of 10,069 refreshes showed the last frame again with Enhanced VSync and 3 of 10,071 uncapped. Most of those are in the first seconds, while the game learns how late it can draw. A 1280x720 window gets 78,900 FPS and the same lag, so full screen has no advantage beyond showing more.

**Windows gets one frame a refresh.** Giving it one took the driver at least 80 us, which is what held uncapped play to 10,000 FPS. Now frames go into images of our own, and only the newest is handed over, just before the refresh it is for. The driver says when each was on the screen (`timing.blood`, from VK_EXT_present_timing), and `beat.blood` learns from that how early they have to be there: about 0.4 ms. Half a refresh of the 2.9 ms is only the wait for a movement to be in a picture at all.

**Enhanced VSync needed four things.** Each took away late frames or let us draw later:

1. Ask the driver about past frames before it is time to draw. It takes up to 0.25 ms, and used to start every frame that much too late.
2. Count from when a frame should have started, not from when it did. Windows wakes a program up to half a millisecond late.
3. Keep the GPU awake between frames, as on Linux.
4. Keep its clocks up, with NVIDIA's Reflex Boost (VK_NV_low_latency2). After three or four seconds of so little work the card went from P0 to P5, its memory from 9,501 to 810 MHz. Then some frames missed their refresh however early they were, up to 128 of 1,200. This takes 94 W instead of 33 W, and uncapped play takes 215 W. It goes off outside play, or the pause menu would take 94 W as well instead of 19. Check that with `nvidia-smi` after changing it.

**It has to suit other PCs too.** Nothing in the timing is set for one computer: it measures how long drawing takes and learns the rest. To check that, we built versions with changes that imitate other PCs and also tried other refresh rates. That found three problems which this PC hides at 240 Hz:

- **Slow graphics cards.** Two uncapped frames on their way at once wait behind each other. When drawing takes far longer than preparing a frame there is now only one, and none that would be in the way of the one for Windows. With 3 ms a frame that took mouse to screen from 11.5 to 5.4 ms, and FPS from 338 to 240.
- **Low refresh rates.** Learning goes by frames, and slow ones from when the window opened counted for 256 more. At 60 Hz that kept lag 8 ms too high for the first four to eight seconds. Now they are forgotten after 32.
- **Late frames with nearly a refresh to spare** made it learn four times slower, though drawing later had nothing to do with them.

| Imitated PC | Uncapped, mouse to screen p50 | Enhanced VSync |
|---|---:|---:|
| 60 Hz (half a refresh, 8.3 ms, is only the wait for a movement to be in a picture) | 11.2 ms | 10.0 ms |
| 144 Hz | 4.7 ms | 4.1 ms |
| 240 Hz, 3 ms to draw a frame, none of NVIDIA's extensions | 5.4 ms | 5.2 ms |
| 240 Hz, 6.5 ms to draw a frame, so too slow for the screen | 13.6 ms | 13.5 ms |
| 240 Hz, two CPU threads | 2.9 ms | 2.7 ms |

A real AMD or Intel card hasn't been tried. Without `VK_EXT_present_timing` every frame goes to Windows, as before, at about 10,500 FPS on this PC.

**What is left:**

- **Pixels.** At 1080p they take the RTX 3080 about 12 of the 17 us, close to the most it can fill. Without any other cost that is about 82,000 FPS, so 100,000 needs fewer pixels or a faster card.
- **p99.9 is the frame for Windows.** The driver only cleans up when something is presented, which takes 1.8 us for each frame drawn since the last time, or 0.4 ms. Presenting from another thread with a queue of its own might hide it.

**What didn't help on Windows:**

- **Sending frames ahead** (`ahead.blood`), which is worth 7% on Linux. Windows does the waiting itself, and slowly: 9,200 FPS and up to 350 ms of lag.
- **A fence every few frames, or only near the refresh.** Marks alone gave the most FPS and the least lag.
- **Presenting a hidden picture before the frame for Windows**, to have the clean-up out of the way. The hand-over then took 29 us instead of 395, but 5 to 20 of 1,200 refreshes were repeated instead of 0 or 1, and lag went up.
- **Raising the priority** of the game's thread or of the whole program, with every core kept busy by other programs. Uncapped lag is then 5.5 to 6 ms and 1 to 3% of refreshes are repeated either way. With half of the cores busy there is no difference to an idle PC.
- **Asking for GPU priority** (`VK_KHR_global_priority`, high or realtime). While another program drew 3 ms frames at 60 FPS, mouse to screen went from about 2.8 to 4 ms, and up to 1% of refreshes were repeated, with or without it.
- **Using less CPU with Enhanced VSync.** It takes 18% of a core at 240 Hz, most of it watching the clock for the last 0.4 ms, because Windows only wakes programs every 0.5 ms. Timing the naps better made no real difference. Leaving out the empty jobs while GPU boost is on saved 2% of a core, but frames came less evenly and more refreshes were repeated.
- **Asking when frames were shown less often in uncapped play.** It takes 1% of the time. With late news we don't notice a frame that waits in line, and lag went from 3 to 6 to 14 ms.
- **GPU boost with an FPS limit near the refresh rate.** 60 W more for no clear gain. Lag varied more between runs than with the setting, and with a 240 limit at 240 Hz 9 of 1,440 refreshes were repeated instead of 15.
- **DLSS** hasn't been tried. It takes far longer than our whole frame.

**Measuring:**

- **Try it as on other PCs.** `python tools/pc.py like` runs a command at another refresh rate, on fewer CPU threads or with the GPU kept busy. `pc.py cost` shows the CPU and GPU use of a play, and `pc.py upset` resizes, minimizes and covers the game during one.
- **Check the FPS meter in a real session too.** Benchmarks go straight into play. A session shows menus first, and for a while that kept uncapped play at 10,600 FPS instead of 52,000, which no benchmark showed.
- **Look for windows left open**, such as "Open With", which `aim bench` brings up on a PC without a browser set. One that had the focus took uncapped play from 51,000 to 45,000 FPS.
- **Keep the game in front.** Behind another window it gets 6,000 FPS or 30 ms of lag. `tools/ab.py --full` does that. A small window over the game makes no difference.
- **A swapchain that says when its frames are shown takes two a refresh at most.** So the lag of modes that hand over more, such as tearing or the uncapped play of older builds, can't be measured this way.
- **Times for torn frames aren't to be trusted.** Some are from before the movement, so benchmarks leave them out.
- **The monitor and the mouse are not in these numbers.** They end when the first pixel leaves for the monitor.

**Replays** are quick enough. A 60 second run takes 9.6 ms to simulate and 1.5 ms to load on Windows, and a whole command such as `summary` or `technique` takes 9 to 34 ms, 8 of which are only starting the program. `sweep.blood` could check runs in the game faster too, but nobody would notice.

## Memory

Nearly all of it belongs to the graphics driver. The game itself uses about 11 MB before it opens Vulkan. In December 2026, with NVIDIA's driver 620.85.02 and silent sound:

| | Scenario list | Paused after a run |
|---|---:|---:|
| Every driver opened | 128 MB | 135 MB |
| Only NVIDIA's (`drivers.blood`) | 92 MB | 99 MB |
| Start-up code given back (`trim.blood`) | 36 MB | 39 MB |

The first start of a new build takes about 15 MB more in the list, or 45 MB without `trim.blood`, as NVIDIA's driver compiles the shaders and keeps what it needed for that. It remembers them by the program's name, so start a renamed build twice before you compare it.

- **Vulkan's loader opens every driver on the PC**, and NVIDIA's then opens Mesa again through EGL. Where all cards are NVIDIA's, we ask for theirs alone.
- **Most of the rest was code that ran once.** NVIDIA's driver reads some 50 MB of itself while it opens. Once a menu has stood still for half a second, we drop what is still as in its file, which takes 2 ms. The first second of play then has about 6 more page faults and the same longest frame.
- **That part was never scarce.** The system could take it back by itself if it ran short, and it may stay in the file cache after we drop it. Memory without a file behind it, which it could not take back, went from 26 to 22 MB in the list and from 32 to 23 MB after a run. Most of that came from leaving out Mesa. Handing back what the heap had freed saves 5 MB after a run.
- **During play it is 50 MB**, in full screen on a virtual monitor. It was 134 MB with every driver opened and no `trim.blood`.
- **What is left is the driver's own**: 12 MB of memory it shares with the card and 11 MB on the heap. Playing sound through PipeWire adds about 5 MB.

## What didn't help

- Clearing the picture in a pass of its own, clearing inside the pass, or turning blending off for the room.
- Reusing the newest free image instead of the oldest.
- Other memory layouts for shared images. The card offers no compressed one.
- Drawing in private images that the card can compress. A frame took 1 us longer, even without the copy to a shared one.
- Drawing the room with one call instead of twelve.
- Drawing the room with a compute shader, which was slower.
- Sharing colours between 4 by 4 pixels, which was no quicker than 2 by 2.

## Not tested

- A real Mac. The Metal code has only been compiled.
- Real AMD and Intel cards. They use the driver's swapchain, so they get the savings in drawing but not the largest ones.
- Suspending the PC or locking the screen during a run.
- Desktops other than Hyprland, and a PC with two graphics cards.
