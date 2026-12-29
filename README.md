<h1><img src="assets/title.svg" width="560" alt="BreezyAim"></h1>

BreezyAim is a free, open source mouse tracking trainer for Windows, Linux and Apple silicon Macs. It also runs in desktop Chrome and Edge. Keep your crosshair on a moving target and hold fire. The more time you spend hitting it, the higher your score.

You can slow down a tricky turn, practise the same path until you get it right, then ask an agent to look through the replay and tell you where you lost the target.

<p>
  <img src="docs/images/run-off-target.png" width="49%" alt="Tracking a sphere left of the crosshair in a grid arena">
  <img src="docs/images/arena-5.png" width="49%" alt="A ringed pill target in an arena with a diamond pattern">
</p>

## Play your first run

- **Install it.** [Download BreezyAim](https://breezyaim.com/download) for Windows, Mac or Linux. That page has the steps and requirements for each. The Windows version is new and has had little testing on real PCs.
- **Try it in a browser.** [Play in desktop Chrome or Edge](https://breezyaim.com/play/) with nothing to install. The desktop game has less input lag, and agents can only connect to that one. [What else differs](docs/playing.md#in-a-browser).

You don't need an account for either. Select **Snapglide** in the scenario browser, press **Enter**, then hold **left click** to start tracking. Press **R** to restart with a random seed, **T** to repeat the same seed, **P** to pause, or **Esc** to browse scenarios while paused. Click **Resume** or press **Esc** again to continue. Click **Settings** in the scenario browser to adjust your sensitivity. You can enter it in cm/360, Overwatch or Valorant units.

### Build it yourself

In T3 Code, click **Play** to build and open the game.

Install [Blood](https://github.com/anomalyco/blood#readme) and Clang, put both on your PATH, then run these commands from the project folder. Blood selects the version pinned in `package.blood`. On **macOS**, install the Xcode command line tools. On **Linux**, you'll need x86-64, Wayland, Vulkan 1.3 and the [system libraries](docs/development.md#build-and-test). **Windows** has [its own build steps](docs/development.md#the-windows-version).

```sh
blood pkg fetch
blood build -o aim
./aim
```

The commands in these guides start with `./aim`, which is this build. For an installed game, [use its own path](docs/agents.md#which-command-to-use).

## Practise a tricky movement

Every built-in scenario comes in four groups. Choose **Breezy** for the original, or **Breezy Novice**, **Breezy Easy** or **Breezy Hard** for an adjusted version. **Snapglide** practises flicking into smooth tracking. **Swiftglide** and **Slowglide** practise staying with a fast or slow ball for longer. Your own scenarios and saved copies live in your player data. [Make a JSON scenario](docs/agents.md#making-your-own-scenario) to practise something else.

![Scenarios grouped by type, recent runs and tuning controls in the scenario browser](docs/images/browser.png)

Try **87.5% speed** and a **110% target**. Click **Share** to [send it to a friend](docs/scenario-groups.md#sharing-a-scenario) as a link that opens in the game or a browser. Choose **Save as** to give this setup its own name. Add it to a group with other scenarios you want to practise together, and [send the group to a friend](docs/scenario-groups.md) as a link or a file. Runs last a minute at any speed unless you change **Duration**. Each combination of speed, size, distance, acceleration, elevation, shape, duration and racing line keeps its own high score, so your original record stays intact.

Want another shot at exactly the same turns? Replace NAME with a scenario from `./aim list` and run the same command twice. The seed fixes the path.

```sh
./aim play NAME --seed 42 --speed 87.5 --size 110
```

## See where you lost the target

**This run** shows what you would score if you played the whole run like each moment, so you can see where you did well or badly. In this Snapglide run, the player scored 940 points. At 23 seconds, they were on pace for 789. Click the graph to review that moment, with the graph open in the replay.

![Snapglide scorecard with the graph highlighted at 23 seconds](docs/images/results-hover.png)

**Watch back** jumps to your best and weakest moments. Use the cog to change how much the curve is smoothed. **History** shows your last 100 previous scores for this setup. Click a History point to open its replay. Under **Your runs**, click a row to see its graph or its play button to watch the replay.

BreezyAim saves your inputs, with mouse movement at 1000 Hz, and plays the run again from those. Choose **Watch replay** on a scorecard or run `./aim watch latest`. **Share replay** saves the run as a [file to send to a friend](docs/playing.md#sharing-a-replay), who can [open it in a browser](https://breezyaim.com/replay/) with nothing to install, or double-click it to watch it in their game. You can also [connect an agent](docs/agents.md) and ask it to dig into the timing.

Click the **0.5s** buttons beside Play to step back or forward half a second per click. Drag the timeline to move through the run. Choose **Run graph** or press **R** to expand it into the score graph, where you can click or drag to jump to a moment.

Click **Slow Motion** to watch at a fraction of your current speed (0.25× by default), and click again to return to normal. Or hold **F** for as long as you need it. Holding also plays a paused replay, which pauses again on release.

Click **Zoom** or hold **G** to magnify the view around your crosshair (2× by default). It works while paused too, and the crosshair stays the same size so it doesn't cover the target.

Open the cog to choose the **Slow motion speed** (0.1×, 0.25×, 0.5× or 0.75×) and **Zoom level** (2×, 3×, 4× or 6×). To change a preset, click it again once it's selected and type a value: 0.01 to 0.99 for slow motion, or 1.1 to 20 for zoom. **Reset presets** brings back the originals. You can also click the value beside either button to cycle through its presets. Your choices apply to all replays and survive restarts.

![Replay settings with a zoom preset being changed to 2.5x](docs/images/replay-presets.png)

**Space** plays or pauses. Tap **Left / Right** to step back or forward 5 ms. Hold either arrow to move at 1× speed and release to pause. **H** hides the controls and **Esc** goes back. The cog lets you change shortcuts. The slow motion and zoom buttons show your current keys.

Turn on **Mouse path** to trace your last 0.65 seconds of aim. It's green where you moved at about the target's speed or slower, then turns gold and red the faster you flicked. Pause to freeze the trail or scrub to inspect another moment. Both the graph and mouse path settings carry over to the next replay until you quit.

![A replay with a mouse path that turns from green to gold where the player flicked](docs/images/mouse-path.png)

![Replay viewer with the run graph open at 20 seconds](docs/images/replay-graph.png)

Replays draw at your monitor's refresh rate.

> When the target changes direction, do I keep moving past it? Show me two examples from my last run and suggest one thing to practise.

## Benchmark your setup

Choose **Benchmark** in the scenario browser to compare video modes. For more detail, try `./aim bench`. It plays back the inputs of one of your runs, or of one that comes with the game, at their original pace and opens a report. You can see when frames slowed down, how long it took the game to respond to mouse movement and how much CPU and memory it used while paused.

Check the slowest frames alongside the average frame rate. A high average can hide a hitch in the middle of a turn.

Use `./aim report` to reopen the page. The [benchmark guide](docs/benchmarks.md) covers saving a baseline, comparing runs and interpreting mouse-to-frame timing.

## How we think about it

This is where we want to take BreezyAim. It isn't a promise about future features or prices.

- **What runs on your computer should be free.** Playing, tuning, replays, analysis and backups work without an account, and the source is under the [MIT licence](LICENSE). Your runs are files that you can copy and keep.
- **Training is for getting better.** We would rather help you understand one mistake than keep you playing for longer. Scenarios practise a technique, and replays show what happened.
- **You choose what to play next.** [Groups](docs/scenario-groups.md) collect scenarios to practise together. They never set a number of runs or move you on, so there are [no playlists](docs/scenario-groups.md#no-playlists).
- **Agents get the same tools.** The [CLI and MCP server](docs/agents.md) share one set of commands, so you can use your own agent or script, or none.
- **Online services are optional.** Joining the leaderboards and making links to your own scenarios need a server and an account. Playing and training don't. The [server's source](docs/leaderboards.md#hosting) is here too, so you can host your own. If we add managed services later, such as sync, they should stay optional, and we'd like people to be able to host them where that's practical.

## Guides

- [Playing BreezyAim](docs/playing.md) covers controls, scoring, custom textures and your own scenarios.
- [Scenario groups](docs/scenario-groups.md) covers sharing scenarios and groups, and why there are no playlists.
- [CLI and MCP](docs/agents.md) covers agent setup, replay analysis and simulations.
- [Online leaderboards](docs/leaderboards.md) covers joining, links to replays, moderating and hosting your own.
- [Backups and your data](docs/backups.md) covers backing up, restoring, moving to another computer and syncing the data folder yourself.
- [Accounts and privacy](docs/accounts.md) covers Discord and Steam logins, public profiles, what is uploaded and how to delete it.
- [Usage stats](docs/usage-stats.md) covers what the game counts anonymously and how to turn it off.
- [Development](docs/development.md) covers building, testing and finding your way around the Blood source.

## Contributing

Found a bug, have a feature request or want to contribute? Open an issue or send a pull request. First-time contributors are welcome, and AI assistance is encouraged. See [how to contribute](CONTRIBUTING.md) for tips on getting started.

## Licence

BreezyAim is licensed under the [MIT licence](LICENSE). [Third-party work](THIRD-PARTY-NOTICES.md) keeps its own licences. See the [name and logo guidelines](TRADEMARKS.md) for guidance on branding forks and hosted services.
