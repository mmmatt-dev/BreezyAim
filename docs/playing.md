# Playing BreezyAim

## Speed matching

**Swiftglide** and **Slowglide** practise the same skill at different speeds. The ball speeds up and slows down along long sweeps and only sometimes turns around. Match its new speed in one smooth change instead of catching up in small steps. Swiftglide moves about four times as fast. Slowglide's ball is smaller, which is meant to make them about as hard as each other. Both have **Novice**, **Easy** and **Hard** versions.

- **Falling behind or running ahead**. Lower the speed or raise the size until you can settle into the ball's speed between changes.
- **Staying on without matching its speed**. Lower the size. **Technique** shows your **speed matching** and **shakiness** after each run, so compare those as well as your score.

## Static flicks

**Shortsnap**, **Midsnap** and **Widesnap** practise flicking between targets that stand still. You start with four. Each hit scores 100 points and a new target appears after a short delay. In Shortsnap they're close together, Midsnap is medium range, and Widesnap needs the longest flicks. **Novice**, **Easy** and **Hard** only change the size of the targets.

Click once per shot. The gun holds four shots. A hit puts its own shot back and one you missed earlier, so you only have to reload after missing several times close together.

## Starting a run

Open **Groups** to choose **Breezy Novice**, **Breezy Easy**, **Breezy** or **Breezy Hard**. Each has a version of **Snapglide**, **Swiftglide**, **Slowglide**, **Shortsnap**, **Midsnap** and **Widesnap**, and **Breezy** has the originals. They all show the **Breezy** label in the scenario list. To add your own scenarios, drop a [JSON scenario](agents.md#making-your-own-scenario) onto the window, or run `./aim import FILE` before opening it.

Run `./aim` to open the scenario browser. Select a scenario with the mouse or arrow keys and press **Enter** or **Play**. `./aim play NAME` goes directly to that scenario's ready screen. Both keep the window open between runs. A named scenario retains its launch overrides when reselected. Add `--once` for a single attempt.

In a session, click the **Seed** number at the bottom of the ready screen, type or paste a whole number, then press **Enter** to apply it or **Esc** to cancel. **Random** rolls a new seed. The arena updates before you start.

The crosshair starts on the target at the beginning of each attempt. If several targets are present, the game centres the one closest to your initial aim. If the room starts empty, you aim at the first target yourself. Respawns never move your crosshair.

Hold **left click** to start and fire, or press **Space** to start without firing. A coral marker points towards a target outside your view. If the gun has limited ammo, what's left is a number and a bar at the bottom of the screen. You can [move it](#moving-the-hud).

| During a run | Default control |
| --- | --- |
| Pause in Scenarios | **Esc** in a session. Click **Resume** or press **Esc** again to continue. If you select another scenario first, **Esc** opens that one and your paused run waits until you start it. Single-attempt mode opens pause settings instead. |
| Pause and open settings | **P**. Losing focus also pauses and releases the mouse. |
| Resume from pause settings with changes | **Space**, **P**, **Enter** or **Resume** |
| Resume from pause settings without changes | **Esc** |
| Restart with a random seed | **R** |
| Restart with the same seed | **T** |
| Move forward, left, back or right in movement drills | **W**, **A**, **S**, **D** |
| Reload, if the gun runs out | **E** |
| Follow the target automatically | Hold **B** |
| Toggle full screen on Mac | **Control-Command-F** or the green window button |

You can browse other scenarios, review scores and open **Settings** while the run is paused. **Resume** keeps the original seed, tuning and elapsed time. Starting another attempt replaces the paused run and saves its partial replay locally.

You can rebind the game controls except **Esc**. Click **Scenarios** at the top left of the ready screen, pause menu or scorecard to return to the browser. **Settings** is at the top right of the scenario browser. Leaving through settings discards unapplied changes. From the scenario list, click **Settings** and choose **Quit**, or close the window.

## Finding scenarios and scores

Click a row to select its scenario. The arena behind the panels shows a still from the selected setup. If you have a run paused on that setup, you see where you left off. Use **Search scenarios** to filter by name or tag. Tags such as **Static** and **Tracking** are below the name of the selected scenario. Click one to list every scenario that has it, and again to clear the search. Use the mouse wheel or up and down arrows to change selections, and **Page Up** or **Page Down** to move 15 at a time. **Esc** goes to the selected scenario's ready screen, and **Esc** there comes back to the list.

**By type** puts every level of a scenario together, and **By difficulty** puts every scenario of a level together. Click a heading to open it at the scenario most like the one you had selected. Left and right step through a scenario's levels in either view. Copies that you save stay with the type they came from, and everything else of yours is under **Your scenarios**. The game remembers which view you chose.

The middle panel shows your personal best, last result, up to 100 scores in chronological order, and your recent runs. The graph covers the range of those scores instead of starting at 0. Scroll the runs with the mouse wheel to see older ones. Click a run to open its scorecard for replay, scrubbing and detailed analysis. Only completed player runs with this exact tuning count. On the scorecard, **This run** shows how your score changed and **Technique** compares your movements with earlier runs.

**Groups** lets you put a scenario into any number of named collections. **New group** starts with the selected scenario. Choose a group name to filter the list, or **All** to see everything again. A group has its own order, which **Move up** and **Move down** change, and [never tells you what to play next](scenario-groups.md#no-playlists). **Share** makes [a link or a file to send to someone](scenario-groups.md#sharing-a-group). Removing a member or deleting a group leaves scenarios and scores intact.

## Wall scenarios

Scenarios with wall controls let you practise clicking and target switching. Press **Space** to start without spending a shot.

On the **Wall** tab, set **Targets** (1 to 12), **Target size** as a percentage, and **Hits to kill** (1 to 100). Click **Mode** to switch between **Clicking** (one shot per press) and **Target Switching** (hold to fire 20 shots per second). **Wobble** adds a small drift around each spawn. **General** has the usual speed, distance and shape controls. Both tabs have **Duration**. Each combination has separate scores.

## Movement drills

In scenarios with [movement scoring](agents.md#movement-scoring), use **WASD** to move relative to your view. Amber rails mark the boundary. Holding two opposite keys cancels movement along that axis.

The scorecard shows your total distance and either the distance you covered while hitting or the number of qualifying turns. For a turn to count, change direction by at least 90 degrees and cover the minimum distance on each leg.

## Tuning a scenario

The left column lists Breezy scenarios first, then your own scenarios. Each version has its own row. Left and right arrows cycle through related versions. Click a **Speed** or **Target size** percentage to type a decimal, or use the chevrons for five-point steps. **Distance** moves the target nearer or further away, so it looks bigger and faster or smaller and slower. **Acceleration** sets how quickly the target speeds up and changes direction: drag its slider left for floaty turns or all the way right for **Instant** ones, or click the value to type up to 10000%. The percentage is of the scenario's own acceleration, and each notch is about 1.4 times the last. It doesn't change the top speed or when the target turns. You can type distances up to 1000%.

**Elevation** shifts the target path up or down at its middle distance. Drag the slider in 5° steps or type any value from −30° to +30°, including decimals. Positive values aim up. Each slider marks its default. Choose **Sphere**, **Pill**, **Wide pill** or **Box**.

**Racing line** shows where the target is about to go, as arrows along its path. They're red where the target moves at full speed and turn gold, then green, as it slows down. Click it to turn it on for a tracking scenario whose target doesn't react to you. Runs with it have their own scores. In **Settings > Theme / Target**, **Racing line length** sets how far ahead it shows, 600 ms to start with, and **Racing line size** changes the arrows. Neither affects your scores. A shorter line gives you more practice at reading the target yourself.

![The Racing line switch below Elevation in the tuning panel](images/racing-line.png)

**Duration** is how long a run lasts, from 1 to 600 seconds. Use the chevrons for five-second steps or click the value to type one. It starts at the scenario's own length, which is a minute for every Breezy scenario. Changing the speed never changes it.

Press **Play** to remember that setup for this version. **Reset** restores the scenario's default tuning and shape. The CLI and MCP `tune` command reads or updates browser preferences. Direct `play` and `simulate` commands use the scenario's original values unless given overrides.

**Save as** gives your adjusted setup a name and its own row, defaults and scores. The new scenario says **Adjusted from** followed by the original name. It plays independently, even if the original changes. Saving while filtering by a group also adds the new scenario to that group.

Click the **(i)** beside any Snapglide difficulty in the list to study moments from real Normal runs. **Previous** and **Next** jump straight to a paused example. **Play** runs the clip once. Drag the timeline to pause and scrub in either direction. At the end, choose **Replay** to watch again. Speed starts at 0.25x and cycles through 0.5x, 1x and 0.1x. Every clip, including the three mistakes, is a player's own movement, sampled every 10 ms. The first four follow one turn, and each mistake is a different moment.

Land just short of centre and ease towards the middle as you match speed. Carry the flick’s momentum into the glide to avoid a second flick, following [Viscose’s second rule](https://www.youtube.com/watch?v=Qkv6XqwV7MQ&t=315s) of minimising separate movements. The arrow shows the ball’s direction and the gold trail shows the mouse movement. Use **Space** for playback, **S** for speed, the arrow keys to change steps, **R** to restart and **Esc** to exit. The guide leaves your tuning and scores alone.

![Snapglide pauses to show the gap between the aim trail and the rising ball](images/snapglide-guide.png)

The **(i)** works the same way on every **Swiftglide** and **Slowglide** level, and is about the glide itself. It starts with what to aim with: your arm with a little wrist for Swiftglide, or your wrist and fingertips for Slowglide. Then match the ball's speed and let your mouse glide. The player movement is an excerpt from a recorded Normal run, with no smoothing. The mistakes are overaiming, catching up in steps and shaking. Overaiming is a real moment from that run. The other two are the clean excerpt with the mistake added.

![Swiftglide shows the crosshair gliding at the ball's speed with a smooth trail behind it](images/swiftglide-guide.png)

On **Shortsnap**, **Midsnap** and **Widesnap**, the **(i)** shows real flicks, with a white mark where a shot hit and a red one where it missed. The arrow points to the next target. The mistakes are clicking before the crosshair is on the target and overflicking.

A scenario opens on its ready screen, which waits for you. Press **Space** to start without firing, or hold the fire button to start with a shot. **Preview**, or **V**, shows an aimbot playing the run you are about to start, with the same seed and tuning. Use the replay controls to pause, slow down or jump ahead. Press **Esc** to return to the ready screen. Previews don’t save a run or change your scores.

![The ready screen with its start, aimbot and preview keys, while the aimbot key is held](images/ready.png)

![Aimbot preview with replay controls](images/preview.png)

By default, the HUD shows seconds left and a progress bar that fills as time passes. The FPS meter in the corner updates twice a second.

- **FPS** is the average.
- **Input lag** is how long a movement of the mouse took to be on the screen, on average. It is measured, from when the desktop says it showed each frame, and it includes the wait until the next frame. What your mouse and your monitor add on their own is not in it. A Mac or a desktop that doesn't say when frames are shown leaves it out.
- **Frame time** is how long your PC took to make a frame, not counting any wait. It is the p99, so 99% of frames took less. On a Mac it leaves out the graphics card's part.
- **Wait** is how long the game then waited for the next refresh or for your FPS limit, on average. Uncapped play never waits, so it isn't shown there.

For p99 lag and to compare display modes, run `./aim bench --suite modes`.

If the picture froze during a run, see [finding out why the game froze](performance.md#why-did-it-freeze).

Completed attempts save immediately. A paused attempt stays in memory until you resume, start another run or quit. Use `./aim runs` to see all results. The browser and pause menu wait for events and retain their graphics resources. Closing the window exits the engine and releases the graphics device.

## Results

Complete an attempt in the persistent window to see your scorecard over the paused arena. Click a run in the browser to open its scorecard again. Select an earlier row under **Your runs** to see its seed, and scroll with the mouse wheel for older ones. Click the seed or **Copy** to put the number on your clipboard. **Same seed** or **T** takes you to the ready screen with that seed. **R** rolls a new one, even if you launched with `--seed`. **Retry** or **Enter** uses the same setup with a fresh seed unless you supplied a seed at launch. **Scenarios** or **Esc** returns to the browser. Single-attempt mode (`--once` and MCP `play`) returns results directly.

Once you have joined the [online leaderboards](leaderboards.md), new personal bests are submitted for you. Logging in alone [shares nothing](accounts.md). The scorecard shows how that went under **Watch back**.

**Share replay** saves the run you're looking at as a file to [send to someone](#sharing-a-replay).

- **Score** is the percentage of elapsed time spent firing on target, or points in scenarios with their own [scoring](agents.md#targets-guns-and-scoring). **Accuracy** uses only firing time and shows `--` if you never fired. For guns that shoot, it is the share of shots that hit. **On target** includes time with the trigger released. **Average error** is the angle between your aim and the target's center.
- **Reaction averages** appear in single-target [reflex drills](agents.md#reflex-practice). Each timer starts when the target appears. First motion counts any mouse movement, even if you were already moving. First shot includes misses. First hit measures how long it took to connect. Each average skips targets where that event never happened, so check **Targets hit** alongside it.
- **Previous best** and **Your runs** use completed player runs on this exact version, speed, size, distance, acceleration, elevation, shape, duration and racing line. The seed can vary. Click a row to see its graph. Click **This run** to return to the original graph. The small play button beside each row opens that replay.
- **Grade** compares each score with your last 100 scored runs through the open scorecard. **S** marks your all-time best for that setup, including ties. For other scores, **A** is the top 10%, **B** the next 20%, **C** the middle 40%, **D** the next 20% and **F** the bottom 10%. Ties share the higher grade. Assisted runs get no grade.
- **This run** is a curve of the score you'd get if you played the whole run like each moment. A bell curve centered on that moment weights nearby time most heavily. It counts time without firing as zero and adjusts for the start and end of the run. The white dashes show the graphed run’s score. If you have earlier scores, gold dashes show your personal best including the completed run. On a new record, the two colors alternate along the same line. Hover for the exact value, or click to open the replay paused at that instant. **Run graph** in the replay viewer shows the same curve above the controls.
- **Watch back** opens the replay two seconds before your best or weakest moment. It skips the first two seconds when choosing those moments.
- **Technique** measures how you moved, beside the average of up to ten earlier runs with this setup. Point at a line to see what it means. Click over- or under-aiming, overflicks or underflicks to watch the worst one.
  - **Over-aiming** and **under-aiming** are the turns where your first movement after the target changed direction ended past it or short of it. Some under-aiming is good, because the target may come back to you.
  - **Overflicks** and **underflicks** are the same for flicks to a target that appeared, blinked or replaced one you killed.
  - **Snapglide** reports a separate experimental technique score. It rewards sustained velocity matching within 550 ms of horizontal turns. Overshooting costs three times as much as stopping short. The three 150 ms contact windows show how quickly tracking returns after each turn.
  - **Swiftglide** and **Slowglide** list your speed first. **Right speed** is the time you spent within 25% of the ball's speed. Click it to watch your longest stretch outside that. **Too slow** and **Too fast** are the rest. **Time to match** runs from a change in the ball's speed until you start holding the new one for at least 150 ms, for the changes you did match.
  - **Micro adjustments** are the extra movements it took to get on target, on average for every turn or flick.
  - **Speed matching** is 100% if your crosshair always moves at the target's speed and in its direction. It leaves out flicks and the first 250 ms after each turn.
  - **Shakiness** is the typical size of your small back and forth movements while tracking. If it grows by the end of a run, check your tension management.
  - Lines without enough to go by are left out. Technique never changes your score.

  ![Snapglide technique scores for this run beside the average of the previous nine runs](images/technique.png)

- **The cog** opens the graph's settings beside it. **Standard deviation** is the width of that bell curve, from 0.5 to 5 seconds. A higher value gives a smoother curve. It's saved as `graph_sd_ms` in milliseconds, which `./aim settings` can also change.
- The CLI and MCP `scorecard` command verifies the replay and returns the cumulative score at each second.
- **History** plots up to 100 completed player runs with this setup, oldest to newest, including the run on the scorecard. Hover to see the date and score. Click a point to watch that run. **Esc** returns to the same graph and **Enter** retries from the scorecard.

## Settings and textures

Click **Settings** in the scenario browser or press **F1**. Pick a page in the sidebar or step through them with **Tab**. Chevrons, sliders and the arrow keys change values, and you can click most numbers to type. **Enter** applies and **Esc** cancels. **Reset page** previews the defaults for the open page only. You can change settings while paused. Replays follow the recorded aim settings and look. Playback changes are temporary.

**Profiles** hold a full set of settings each, for example one for flicks and one for tracking. In the scenario browser's settings, click the profile's name at the top right.

- Click a profile to use it, or press **Up** and **Down**. You see its settings at once.
- **New copy** starts one with the settings that you have now. **New from defaults** starts one with the game's own, and leaves yours in the old profile. Type a name and press **Enter**.
- **Rename** and **Delete** are for the one in use. You can have up to eight, and always keep at least one.
- **Done** goes back to the settings. Choose **Apply** to save your edits straight away or **Cancel** to discard them.

Your usage stats choice, your replay shortcuts and how the scenario list is grouped are the same in every profile.

- **Aim** shows sensitivity as degrees per count, Overwatch, Valorant or cm/360. A count is one step of mouse motion. At 800 DPI, one inch of movement produces roughly 800 counts. Changing units preserves the turn rate. Enter the actual mouse DPI for cm/360 (default 600). The hip-fire conversions use 0.0066 degrees per count per Overwatch unit and 0.07 per Valorant unit. For cm/360 the distance is 914.4 divided by DPI and degrees per count. Mouse acceleration or OS scaling can affect physical results.
- Use the preset button under sensitivity or FOV to edit up to eight comma-separated values. Use the mouse or Shift and arrows to select text. Each game or unit keeps its own sensitivity presets.
- **Controls** sets the fire, start, pause, random seed, same seed, aimbot, preview, reload and movement keys. Click one, then press a key or mouse button. Picking a key that is already in use swaps the two actions.
- Click a colour to open the **colour box**, which has every preset at once. For any other colour, drag in the square and along the hues, or type or paste six hex digits. The change shows at once. **Enter** keeps it and **Esc** puts the old one back. It works for the room, target, crosshair, outline and menus.
- **Theme** covers what you see and hear in a run.
  - **Arena** offers grid, tiles, plain, brick, stripes and diamonds. Drop a PNG or BMP up to 2048 × 2048 onto the **Walls**, **Floor** or **Ceiling** row to tile it there. The trainer saves the path, so keep the file in place for replays.
  - **Target** has a colour, another for while you're on it, and three finishes. It starts ice and turns blue. The on-target colour can be off. **Health bars** can show always, only once a target is hurt, or never. Targets that stand still have none unless you turn on **Static health bars**.
  - **Crosshair** shows magnified previews off and on target, and one at the actual size you see in a run, even while paused. Choose a dot, cross or circle (with or without a centre dot), Small +, Plus or T. Small + has fixed three-pixel arms. Plus lets you adjust their length. Cross and T let you set the gap. You can change thickness, colour, on-target colour and outline colour for every style. It starts as a small green Plus with a black outline, and the outline can be off.
  - **Sound** lets you choose and preview single hits, tracking and kills independently. The tracking rate runs from 1 to 40 hits per second and only changes the audio.
- **Interface** sets the menu theme, menu size and HUD. **Splat** uses the logo's pink and green, and there are eight more themes. In the CLI, use `--accent`. A dark custom colour is lightened so that you can read the menus. You can hide the timer, progress bar, FPS meter or off-screen target marker, and [move and resize the HUD](#moving-the-hud).
- **Video** switches between windowed and borderless fullscreen, picks the monitor and decides how frames are timed. Changes show at once and **Cancel** undoes them. To compare the settings on your own computer, run `./aim bench --suite modes`.
  - **Balanced** selects Enhanced VSync, and is how the game starts. **Uncapped** removes the frame limit and disables Enhanced VSync and tearing. **Low lag** asks for fullscreen tearing on Linux and Windows with no frame cap. If a Windows graphics driver doesn't offer it, Low lag draws the same way as Uncapped. Hover over a row or select it with the arrow keys for help. A lightning bolt marks settings that affect lag.
  - **Enhanced VSync** draws one frame for each refresh, as late as it can while still making it. It times how long your PC takes to draw and learns how much your desktop needs on top, so there is nothing to tune. The picture never tears, it has less lag than ordinary VSync, and it uses far less CPU and GPU than an uncapped game. If a frame is slow to draw or something else on the desktop moves, a refresh can repeat the last frame. It needs a desktop that reports when frames appear. Without that it is ordinary VSync. It starts on, except [in a browser](#in-a-browser). On a Mac it only matters in full screen, where it is the same as VSync. Without it the picture tears there. A window never tears on a Mac.
  - **FPS limit** starts uncapped, and the arrows step through its presets. It only counts with Enhanced VSync off. It can be any whole number from 30 to 10000, or 0 for uncapped. A limit reduces CPU and GPU use. Every frame shows your latest mouse movement. Targets move in 1 ms steps, so above 1,000 FPS a frame can repeat the target's position. Uncapped, on Linux with an NVIDIA card, the game keeps drawing as fast as it can and gives the desktop the newest frame just before each refresh, which cuts lag. A limit of at least four times the refresh rate does the same. While another window keeps redrawing it gives the desktop every frame instead, because waiting would then show some frames twice.
  - **Allow tearing (experimental)** changes the picture part way down the screen instead of waiting for the next refresh. It has the least lag, but moving edges look cut. It is off unless you turn it on. While a notification is up, Hyprland shows whole pictures, and the game carries on as in uncapped play until it has gone. It works on Linux in full screen, on desktops that allow it. A desktop can only swap so many pictures a second, and any more would wait in a queue and get older, so the game waits for each to land before drawing the next. That comes to about 2,900 FPS at 240 Hz. You don't need an FPS limit to keep lag low. Hyprland needs `general.allow_tearing`. Don't add an `immediate` window rule for the game, because that makes it tear with every setting and upsets Enhanced VSync.
  - **GPU boost** is for Windows with an NVIDIA card, and starts on. With Enhanced VSync the GPU has so little to do that the driver lowers its clocks, and then some frames miss their refresh. This asks the driver to keep them up during a run, but not while the game is paused, in a menu or minimized. It uses more power, 94 W instead of 33 W on an RTX 3080 at 240 Hz. Turn it off on a laptop battery, or if your PC gets hot or loud. It also works with an FPS limit of at least four times the refresh rate. With lower ones it made no clear difference, so there it stays off to save power. Uncapped play doesn't need it.

  From the scenario list, choose **Benchmark**, or **Settings → Video → Apply and open Performance Lab**, which also saves the settings you edited. Choose **Run benchmark** to compare modes. It plays a run that comes with the game, so you don't need one of your own and results from different PCs can be compared. **History** lets you compare, export or delete earlier results. **Copy results** copies every number with your PC's parts and settings, to paste in a message. Leave the desktop clear for about a minute. The countdown covers all three modes. To test a custom FPS limit too, use `./aim bench --suite modes`. The last comparison stays available between sessions. **Drawing** shows how long your PC takes to draw a frame next to your input lag, and whether drawing is still what holds it back. The FPS of each mode is in the panel on the right.

  Click a metric or press Left and Right to switch graphs. Select a row with the mouse or Up and Down to see the longest frame in each interval. CPU is relative to one core. GPU power covers the whole card. Missing measurements show as N/A. Lag ends when the desktop reports presentation. With tearing that can be before the centre of the screen changes.

  **Try one run** plays the selected scenario with the tested video mode and restores the previous mode afterwards. **Apply selected mode** saves it. Both use fullscreen. Keyboard shortcuts are B to benchmark, H for the history, T to try, Enter to apply and Esc to leave.

  With `render.direct_scanout` set to 2 in Hyprland, full-screen frames skip its own copy. That cuts lag, most of all with tearing, and keeps uncapped frame times steadier.

  On NVIDIA cards, uncapped play reaches a lower FPS while MangoHud, OBS game capture or the Steam overlay is on for the game.

  Enhanced VSync and tearing cannot both be on, so turning on one turns off the other. Enhanced VSync follows the screen, so the FPS limit has no effect with it.

Replays always use your current Video, menu size and key settings.

### Moving the HUD

Choose **Settings → Interface → Move HUD**, or press **H** on that page, then drag the timer, progress bar, FPS meter, ammo and warnings to where you want them. From the pause menu, the editor shows your own run behind them.

![The HUD editor, with the ammo selected at the bottom of the screen and a panel to show, hide and resize each widget](images/hud-layout.png)

- Widgets snap to the middle of the screen, to each other and to their usual places.
- Scroll over a widget or use the slider to make it 50% to 300% of its usual size. **HUD size** still changes all the text at once.
- The switches hide widgets. Warnings can't be hidden.
- **Tab** picks the next widget and the arrow keys move it a pixel, or ten with **Shift**. **R** puts it back in its usual place.
- **Done** returns to the settings, where **Apply** or **Resume** saves the layout and **Cancel** undoes it.

A widget keeps its place in a window of any size. In a replay, widgets move up if the controls would cover them. Replays use the HUD layout from when you played.

### Your data

Choose **Settings** in the scenario browser, then **Your data**, to back up your runs, scenarios and settings, restore a backup or keep your data in another folder. To move to another computer, drop the backup on the scenario list there. [Backups and your data](backups.md) has the details, and how to sync the folder yourself.

### Sharing a replay

Click **Share replay** at the bottom of the scorecard. The game saves the run as a `.breezy` file in **BreezyAim replays** in your downloads and opens that folder, so you can send the file any way you like. To share an older run, open its scorecard from the scenario browser or select its row under **Your runs** first. A minute of play takes about 10 KB.

To watch one that somebody sent you, double-click it, or open it [in a browser](#watching-in-a-browser). If the game is open, you can also drop the file on the scenario list. You don't need their scenario. Playback uses your own colours, keys and video settings, and the run never joins your scores or history.

To play the same thing yourself, click **Play scenario** in the replay, or **Same seed** to have the target make the same moves too. You get exactly their scenario and tuning with your own sensitivity, FOV and look. Your saved tuning stays as it was, and only your own runs are saved. If the scenario isn't in your list, you play it once and it isn't added.

The file has the inputs, seed, sensitivity, FOV and results of the run, and enough information to replay the scenario offline. For built-in scenarios it includes the ID and any adjustments. For custom scenarios it includes the scenario itself. Your settings, your computer, when you played and the description of your own scenario stay out of it. The game plays the run again before showing it, and refuses a file whose score doesn't match.

Double-clicking works once the [installed game](https://breezyaim.com/download) is new enough. **Update** in the scenario browser takes care of that. On Mac and Linux, versions before 0.2.5 can't update themselves, so install the new one once. In the [browser version](#in-a-browser) **Share replay** downloads the file.

### Watching in a browser

Anyone can watch at [the replay viewer](https://breezyaim.com/replay/), with nothing to install and no login. It works in current versions of Chrome, Edge, Firefox and Safari, on phones too. Choose a `.breezy` file or drop it on the page. The file stays on your device. **Watch** on the website's leaderboards opens the same viewer.

- It has the game's playback speeds, slow motion, zoom and mouse path, and the same shortcuts: **Space** plays, the arrows step, and holding **F** or **G** slows down or zooms in.
- The timeline is blue where the player was on target and pink where they weren't. **Graphs** shows the score pace and the distance off target. Click either one to go to that moment.
- For a run from the leaderboards, **Copy link** makes a link to the moment you're at, and **Open in app** shows it in the desktop game. To link to a moment yourself, add `?t=83.5` or `?t=1m23s`. On a phone it opens the share menu.
- **Play in app** and **Play in browser** open the same scenario with the same tuning. Tick **Same seed** to have the target make the same moves. Your own tuning isn't changed. For a file there is only **Play in browser**, which hands it to the game without uploading it. To play it in the desktop game, open the file there.
- If the player has beaten that run since, the page links to their best one.
- **Download** saves the replay as a `.breezy` file.
- To link to a file that you host yourself, use `https://breezyaim.com/replay/?src=ADDRESS`. The address has to start with `https://`, and its site has to let other sites read the file (CORS), as raw files on GitHub do. The viewer shows which site it came from.
- Links to leaderboard runs show the player, score and rank when you paste them in Discord and other chats.

### In a browser

[Play on the website](https://breezyaim.com/play/) in a current desktop version of Chrome, Edge, Firefox or Safari. Only Chrome and Edge can give the game a direct path to the screen, so they may have less input lag. To run it from the source instead, run `python3 tools/web.py`, or click **Play in browser** in T3 Code, then open <http://localhost:8017>. The browser keeps a separate library. Drop scenario files into the tab to add them. The desktop game shows your mouse movement sooner, so play there when that matters.

- [Leaderboards](leaderboards.md), [accounts](accounts.md) and links to your own scenarios and groups work as in the desktop game, and you can play without any of them. If your browser blocks the login window, allow pop-ups for the site. Logging in here and in the desktop game with the same Discord account shares your scores, not your saved runs.
- If the connection drops while the game is open, you can go on playing. Personal bests upload the next time you open the game online.
- Runs and settings are saved in that browser, for that address. Clearing the site's data deletes them. Click **Settings** in the scenario browser and choose **Files** to see them. [Back them up](backups.md#in-a-browser) there now and then. The desktop game can restore that backup, which is also how to let an agent look at your runs.
- For any run on that page, **Watch** plays it and **Share replay** downloads a [`.breezy` file](#sharing-a-replay) for others. **Show more** lists older runs. Drop a replay that somebody sent you there or on the game to watch it, and click **Play this scenario** to try it yourself. It isn't kept or uploaded.
- Played on the old website? In the same browser profile, open [your old files](https://breezyaim.mmmattaus.workers.dev/play/files.html) and choose **Back up everything**. Open [your new files](https://breezyaim.com/play/files.html), choose **Restore a backup** and select that file.
- Drop a `.json` scenario or a `.breezy` scenario group on the page to add it. Runs from a desktop library work too, if you drop the `.breezy` files together with their scenarios from `runs/scenarios`. They are checked like those in a backup, and a good run that you have already is never replaced. To move a whole library, [restore a backup](backups.md#in-a-browser) instead.
- Safari may clear local data after a period of inactivity. The game asks to keep your runs, but the browser can decline, so [back them up](backups.md#in-a-browser).
- Page zoom and display scaling can change how far you turn in a browser. Reset zoom in the menu with Ctrl+0 (Cmd+0 on a Mac). On Linux, turn off mouse acceleration in your desktop settings so the same distance always gives the same turn.
- To match your desktop sensitivity, measure how far you move the mouse for one full turn in each game. If the browser takes 45 cm and the desktop takes 30 cm, multiply your browser sensitivity by 1.5 (45 ÷ 30). For **cm/360**, divide the setting by 1.5 instead. Measure again to check.
- Stuck at 30 FPS on a laptop? Chrome, Edge and other Chromium browsers cap every page at 30 while Energy Saver is on, and a page can't override it. Plug in, or turn it off in the browser's settings under **Performance**.
- Frames follow the screen, so the FPS limit, tearing and monitor settings do nothing, and there is no Performance Lab.
- A browser never says when a frame reached the screen. The FPS meter leaves out input lag.
- **Enhanced VSync** starts each frame 2.5 ms before the next refresh instead of right after the last one. It starts off, because a browser never says when a frame reached the screen, so the game can't check that yours make it. Try it, and turn it off if the picture stutters. It does nothing if the browser won't give the game a direct path to the screen.

### Aimbot

Hold the aimbot key (**B** unless you change it) to keep the crosshair on the centre of the target. You can already hold it on the ready screen. It ignores the mouse until you let go, and you still fire yourself. Using it at any point removes the score from that run, and a message at the top says so. The run is saved as `aimbot`, stays out of high scores and previous results, and can be replayed.

## Your own scenarios

You can write a scenario as a list of moves, such as strafes, stops, dashes and blinks, with rules for what comes next. They can also have several targets, health and different guns. See [making your own scenario](agents.md#making-your-own-scenario). To add one that somebody sent you, drop the file on the scenario list. To send one, built-in or your own, select it and click **Share**. That copies a [link](scenario-groups.md#sharing-a-scenario) with your tuning. For your own it can also save a file in **BreezyAim scenarios** in your downloads. **Copy link** on a scorecard includes the seed. You can also [send a whole group](scenario-groups.md#sharing-a-group).

See the [command reference](agents.md) for launch options, settings examples and replay analysis.
