---
name: scenario-design
description: Use when creating, tuning, naming or playtesting a BreezyAim scenario or writing its technique guide.
---

# Designing a BreezyAim scenario

## Definitions

Clicking, tracking and switching are general categories. Each can train several skills.

## What does perfect aim look like?

Three ideas, in our own words, from [Viscose's *What does perfect aim look like?*](https://www.youtube.com/watch?v=Qkv6XqwV7MQ&t=315s)

- **Economy**. Move the mouse no further than the shot needs.
- **Fewer movements**. Cover the distance in as few separate movements as you can.
- **Speed**. Make each movement as fast as you can while keeping control of it.

## Core skills

- **Smoothness**. Move fluidly without unnecessary changes in speed or direction.
  - **Speed matching**. Quickly match the target's speed and direction, then stay with it as it moves.
  - **Over-aiming**. Moving past the target during tracking is similar to overflicking. Check whether you carry too much speed into a turn.
  - **Under-aiming**. As with underflicking, aiming short can be deliberate. Practise matching the target's speed just behind its centre so you can react quickly if it reverses.
- **Tension management**. Adjust tension throughout the movement to make it easier to aim smoothly.
  - **Readiness**. Keep tension low when you expect to react or start a new movement soon.
  - **Tension release**. Release excess tension as you slow down to control where the movement ends and avoid extra corrections.
- **Flicking**. Control where a quick movement lands.
  - **Overflicking**. Landing past the target is rarely desirable because you usually have to reverse direction.
  - **Underflicking**. Stopping just short can be useful when you can finish with a small adjustment in the same direction.
  - **Micro adjustments**. Each is a short flick made in one distinct movement. It can happen during tracking or after a larger flick.
- **Reading**. Recognise what the target is doing. Smooth aim makes changes in the target's movement easier to see.
  - **Deceleration**. Notice when the target slows down without assuming it will reverse.
  - **Acceleration**. Notice when the target speeds up and by how much.
  - **Blink**. Spot where the target reappears after an instant jump.
- **Interception**. Read the target's path and aim where you'll meet it, whether you're timing a click or switching to a moving target.

## Supporting skills

- **Peripheral awareness**. Spot other targets while finishing the current one.
- **Target selection**. Choose which target to switch to next.
- **Kill confirmation**. Recognise when the current target is down.
- **Departure timing**. Start the next flick as soon as the kill registers.

## Design the scenario

1. **Start with the skills and technique to practise.** Describe what the player should do. Combine skills when practising them together helps.
2. **Choose the dodge pattern and settings.** Tune the bots' dodge pattern, size, speed, distance and acceleration together so players can practise the technique repeatedly.
3. **Set the default difficulty.** Choose who the default is for and [match the difficulty to their ability](https://pubmed.ncbi.nlm.nih.gov/15130871/). Players should be able to repeat the technique and still make mistakes they can recognise and correct.
   - **Too hard**. If players spend the whole run catching up and never settle into speed matching, slow the bots down.
   - **Too easy**. If players can stay on target despite poor speed matching, try smaller targets.
   - **Check the fit**. Compare time on target for tracking or hit rate alongside shot pace for clicking. Use playtests to suggest a range for that scenario and player level. Avoid a universal accuracy target.
4. **Give immediate feedback.** Make mistakes obvious and costly enough to break the player's rhythm. In static clicking, [limit ammo](../../../docs/agents.md#targets-guns-and-scoring) so repeated misses force an earlier reload.
5. **Keep scoring simple.** Use the score to track performance across runs. Award a fixed number of points per kill or second on target. Check that better technique beats [shortcuts like farming easy spawns](https://rawinput.net/resources/tipforallcats).
6. **Name the scenario.** Use familiar aim-training terms to describe the technique and a memorable detail to distinguish it from similar scenarios.

## Help players practise

- **Visual guide**. Start with a playable replay of a good human run. Mark the moments to watch and include the settings. For each technique, show the cue, the response and why it works.
  - For example, pause as the bot turns. Replay the small flick in slow motion, then show how the crosshair matches the bot's speed. Compare it with a run where the bot pulls away again.
- **Automated technique review**. Decide which moments [Technique](../../../docs/playing.md#results) should flag in this scenario, what to measure and what to suggest. Link each finding to the moment in the player's replay so they can compare it with the guide.
- **Adjustments**. Set up easier and harder versions that preserve the technique. Explain what to change, when to change it and how to tell if it helped.

## Test the scenario

Apply the same checks to new and existing built-ins.

- [ ] **Seeds**. Repeat `./aim preview NAME --seed 1` with different seeds and difficulty settings. Inspect paths for stuck bots, unintended pauses and too few chances to practise. Save failing seeds for retesting.
- [ ] **Scoring**. [Simulate](../../../docs/agents.md#headless-simulation) shortcuts and compare them with intended play.
- [ ] **Replays and review**. Verify playback and permission to share example runs. Check automated feedback against slow motion for both good execution and common mistakes.
- [ ] **Human playtesting**. Have players try the guide and all recommended settings without coaching. Ask how each feels. Can they spot the cue, recognise mistakes in their own replays and correct them on fresh seeds?
