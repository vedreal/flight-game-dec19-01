# Solmere Skies

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/vedreal/flight-game-dec19-01/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/vedreal/flight-game-dec19-01/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

A complete, original flight game that plays offline in a desktop browser from
its own static files. You are the pilot of the Kestrel, a cream-and-scarlet
tourer based at a little airfield in the vale of Solmere: patchwork farms, a
winding river and a lake, a lamplit town with a church spire, pine forests,
and snow-capped ridges walling the valley on every side, all in late-afternoon
golden light.

**The game:** start on runway 36, throttle up, rotate, and thread every
glowing ring gate against the clock. Dead-centre through a ring is worth
1,000 points. Then come home and land — touchdown gentleness, centreline and
speed earn your landing grade, from a whispered S-grade greaser to a D-grade
arrival. Three courses share the sky: the gentle **Vale Circuit**, the
high-altitude **Ridge Runner**, and the gusty **Solmere Grand Tour**.

## How to play

Open `game/index.html` in a desktop browser (Chrome recommended), or serve it:

```
node serve.ts          # then open http://localhost:8080
```

Pick a course with **1 / 2 / 3** or a click, press **Enter**, and fly:

| Control | Action |
| --- | --- |
| ↑ / W | Push — nose down |
| ↓ / S | Pull — nose up (rotate past 55 kt) |
| ← → / A D | Bank and turn (steer on the ground) |
| Shift / Ctrl (or R / F, mouse wheel) | Throttle up / down |
| Hold left mouse | Steer toward the cursor like a stick |
| B or Space | Wheel brakes |
| C | Chase view ⇄ cockpit view (full instrument panel) |
| P / Esc | Pause |
| H | Help |
| M | Mute |
| N | New flight |

The HUD always shows altitude, speed and heading, a compass ribbon, your
score, ring progress, throttle and wind, plus an arrow and distance to the
next ring. Mind the stall warning at low speed, ride out the gusts, and
watch for the PAPI lights on final approach.

## What's inside

- **Hand-rolled 3D renderer** (`game/src/render.js`): a perspective-projected
  terrain mesh with sun shading, fog, gradient sky, sun glow, parallax ridge
  silhouettes, clouds, water glitter, runway markings and edge lights, a
  detailed chase-view aeroplane (propeller blur, nav lights, ground shadow)
  and a lit six-gauge cockpit (airspeed, artificial horizon, altimeter,
  heading gyro, climb, throttle/RPM).
- **Seeded analytic world** (`game/src/world.js`): terrain height is a pure
  function, so physics, rendering and tests agree; trees, houses and clouds
  are scattered deterministically from the seed.
- **Flight model** (`game/src/physics.js`): thrust vs drag, lift fade and a
  stall break, coordinated banked turns, ground effect, wheel braking,
  seeded wind gusts, touchdown/crash detection.
- **Courses and scoring** (`game/src/course.js`): three ring courses,
  accuracy scoring, time bonuses, landing grades, pilot ranks, personal
  bests in `localStorage`.
- **Synthesised sound** (`game/src/audio.js`): engine, slipstream, ring
  chimes, stall warble and fanfare from oscillators and filtered noise —
  no audio files, no network requests anywhere.
- **Screenshot poses**: `?shot=cover|cockpit|valley|approach&seed=1` poses
  real gameplay state for the stills in `screenshots/` (see `shots.json`).

## Entry program

`main.ts` (Node 22, standard library only) copies `game/` and `screenshots/`
to `/output` (or `MAKEFUN_OUTPUT_DIR` locally) and writes `dossier.json`
with the vendored make.fun library in `vendor/makefun-game.ts`:

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
node selftest.mjs      # 29 headless checks of world, physics and scoring
```

## License

MIT — see `LICENSE`. The world, aeroplane, names and sounds are original.
