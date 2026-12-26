# How a scene works

*Snowflake from scratch* is one continuous zoom through nine live simulations:

| # | id | what | size of the picture |
|---|---|---|---|
| 0 | `web` | the cosmic web falling together out of ripples | 500 million light-years |
| 1 | `galaxy` | a spiral galaxy and the ones that pass it | 150,000 light-years |
| 2 | `remnant` | a star blows up and throws out its oxygen | 20 light-years |
| 3 | `disc` | a young sun, its disc and the snow line | 10 billion km |
| 4 | `earth` | Earth's weather | 20,000 km |
| 5 | `valley` | a mountain valley on a snowy night | 2 km |
| 6 | `snowflake` | one snow crystal growing as it falls | about 5 mm, following the crystal |
| 7 | `lattice` | the water molecules in the ice | 3 nanometres |
| 8 | `atom` | one hydrogen atom | about 1 nanometre, more when the atom is excited |

After the atom it goes back to the web, and that is real physics: the pattern of galaxies began as quantum ripples smaller than an atom.

A scene is one plain script, `js/scenes/<id>.js`, that calls `SFS.scene({...})` once. No imports, no build, no libraries, nothing fetched. Everything it needs is in `js/core.js`; read that file first, it is short.

## Two colours that mean something

A snowflake has two ingredients. They keep the same colour in every scene, so that a person can follow them all the way down:

* **Hydrogen is rose**: `HYDROGEN` in GLSL. Real glowing hydrogen is this colour.
* **Oxygen is teal**: `OXYGEN` in GLSL. Real glowing oxygen in a nebula is this colour.

Use them for hydrogen and oxygen (and for water, ice and cold: teal leaning to white). Starlight, lamplight and hot things may be white to gold. `NIGHT` is the ground colour: every scene sits on that near-black blue. Leave out other strong hues, above all purple, green and neon.

## The fields

```js
SFS.scene({
  id: 'galaxy', order: 1,
  span: 30,             // how much bigger things get from z = 0 to z = 1
  exposure: 1,          // optional brightness trim
  bloom: 0.10,          // optional 0..0.3
  vignette: 1,          // optional 0..1
  orbit: { yaw: 0.4, pitch: 0.5, minPitch: -1.4, maxPitch: 1.4, drift: 0.03 },
  controls: [ ... ],

  async init(G, engine) {},   // compile and allocate, once
  enter() {},                 // it has just come on screen (may happen many times)
  cue() {},                   // the guided journey has arrived: do the showpiece now
  step(dt, { time, z, q, calm }) {},  // advance the simulation
  render(view) {},            // draw one frame into view.target
  pointer(e) {},              // a touch; return true if you used it
  labels(view) {},            // up to 3 words pinned to things in the picture
  readout() {},               // one short live fact
  settle() {},                // tests only: a promise that a worker has caught up
});
```

Inside methods `this` is the scene object; keep your state on it.

### Zoom, the thing that must be right

`view.z` runs from about -0.68 (seen from far out, coming in) through 0 (the scene's own framing) to +0.68 (diving in). `view.zoom` is `span ** z`: with a span of 30 that is 0.1 to 10.

* **At z = 0** the subject fills the frame handsomely, with a composition that works both wide (1440 x 900) and tall (390 x 780). Keep the bottom quarter quieter: captions sit there, bottom left on a wide screen and along the bottom on a phone. When `aspect < 1`, back the camera off so that the subject still fits.
* **Towards z = -0.68** the subject gets smaller, in proportion to `zoom`, around the middle of the screen, on a dark surround that fits the scene before it. No visible edges, boxes or tiling.
* **Towards z = +0.68** the camera dives at the *focal point*, which must arrive at the exact middle of the screen by z = 0.4 at the latest. It has to stay rich when magnified ten times: add detail, never show blur or blocky texels.
* Zoom is always changing smoothly. Nothing may pop, jump or reset because z changed.
* For a 3D scene the usual way is `const cam = SFS.math.orbit({ yaw: view.yaw, pitch: view.pitch, dist: BASE / view.zoom, aspect: view.aspect, fov: 0.8, at })`, moving `at` smoothly from the middle of the subject to the focal point as z goes from 0 to 0.4.

Between z = 0.32 and 0.68 two scenes are on screen: the next one opens out of the middle of the picture.

### Drawing

* Draw linear light into `view.target` (an RGBA16F target with a depth buffer, already cleared to black). Values above 1 are fine and glow. **No tone mapping, gamma, bloom, vignette or grain of your own**: the engine does those the same way for all scenes. As a guide, 0.02 is just visible, 0.2 is a mid tone, 1 is bright, 4 to 20 glows.
* Half floats top out at 65504 and additive passes add up: keep every pixel finite. Clamp before you square, normalise or take a log. One NaN pixel becomes a black square through the bloom.
* Fill the ground yourself with something close to `NIGHT`, with depth in it (faint stars, haze, gas). Never leave pure black.
* `G.pass`, `G.drawIds` and `mesh.draw` set the target, viewport, blend, depth and cull state from what you pass, every time. If you call raw `gl` for something else, put it back.
* Never sample a texture that you are drawing into.
* Point sprites: scale with `view.h` so that a small and a large canvas look the same, keep `gl_PointSize` at or below 64 and fade a point's brightness instead of letting its size fall under one pixel. For anything bigger draw quads.
* You may keep your own lower-resolution targets, for example to raymarch at half size. Allocate again only when `view.w/h` change, and remember that they change now and then while running.

### Simulating

* It has to be a real simulation: state that evolves by a rule, not a looped animation. Simplify honestly and say in the header comment what is simplified.
* `dt` is real seconds, between 0.004 and 0.05, and uneven. Use your own fixed or clamped internal step. It must be stable forever, at any quality.
* It must put on a show with nobody touching it: something worth watching within the first five seconds, a clear event within about fifteen, and still alive after ten minutes. No dead end states: when it burns out, bring it round again gracefully, never with a hard cut.
* `cue()` starts the showpiece from its beginning, without a visible jump.
* Heavy work on the CPU goes in a worker (`SFS.worker(fn)`; have a fallback if it returns null). `init` should block for less than about 50 ms at a time: `await SFS.breathe()` between chunks.
* Randomness: use `SFS.math.rng(seed)` with a seed kept on the scene, so that tests repeat.

### Quality

`view.q` and `step`'s `q` are 0 (old phone, basic laptop), 1 or 2 (good graphics card), and can change while running, so allocate for q = 2 and use less of it at lower tiers: fewer particles drawn, fewer ray steps, fewer sub-steps. It must look lovely at q = 1 and still good at q = 0. The person this is for may well be on a phone or a basic laptop.

`node tools/shot.mjs <id> --bench --w 960 --h 600 --q 2` times it in software. Aim for: q 2, `renderMs` under 400 and `stepMs` under 90; q 1, 200 and 50; q 0, 90 and 25. (A small laptop's graphics chip is some thirty times as fast.) Run it once before timing: the first frame includes compiling.

### Touch

`pointer(e)`: `e.type` is `'tap'`, `'down'`, `'move'` or `'up'`; `e.x`, `e.y` are -1..1 with y up; `e.aspect` is width / height; `dx`, `dy` are the change since the last event. A one-finger drag turns the view unless `pointer` returned `true` for its `'down'`. Zooming is handled for you. A tap must do something visible *where the finger is* and feel good at once.

`controls` is a list of at most three:

```js
{ type: 'slider', id: 'heat', label: 'Temperature', min: -40, max: 0, step: 0.1, value: -15, format: v => v.toFixed(0) + ' °C', on(v) {} }
{ type: 'button', id: 'burst', label: 'Set off a star', on() {} }
{ type: 'pad', id: 'air', label: 'The air around it', x: { label: 'Temperature', min: -30, max: 0 }, y: { label: 'Moisture', min: 0, max: 1 }, value: [-15, 0.6], on([x, y]) {} }
```

Keep `value` true to the state: the page reads it, so that a slider moves by itself when the scene changes. Labels are plain words in sentence case.

`SFS.sound(name, { v, x, pitch })` plays a sound if the person has sound on: `'thump'` (deep), `'chime'` (glass, pitch 0..1), `'whoosh'`, `'tick'`, `'swell'`. `v` is 0..1, `x` is -1..1 for left to right. Use it for real events in the simulation, sparingly.

`labels(view)` returns `[{ x, y, text, a }]` in -1..1 screen coordinates with `a` for opacity 0..1; fade them out as `|z|` passes 0.25. One to three plain words each. `readout()` returns a short sentence-case fact from the live state, such as `1.9 billion years after the start`.

## Looking at it

```
node tools/shot.mjs galaxy --t 1,6,20 --z -0.6,-0.3,0,0.3,0.6 --out /tmp/galaxy.png
```

See the top of `tools/shot.mjs` for the rest (`--phone`, `--act`, `--q`, `--bench`, `--Z` for the finished composite).
