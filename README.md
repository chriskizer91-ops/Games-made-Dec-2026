# Snowflake from scratch

To make a snowflake from scratch, you first have to make a universe.

This is one continuous zoom through nine live simulations. It starts with the web of galaxies and goes down through a galaxy, an exploding star, the disc around a young sun, Earth's weather, a mountain valley on a snowy night, one growing snowflake, the molecules in its ice, and a single hydrogen atom. Below the atom you come out at the top again, because, in the leading account of the Big Bang, the web of galaxies began as ripples smaller than an atom.

Nothing in it is a video or a loop. Every scale is a simulation that is running while you look at it, and every one can be touched.

Two colours keep their meaning all the way down: **rose is hydrogen** and **teal is oxygen**, the two things a snowflake is made of.

## Open it

Open `index.html` in a current Chrome, Safari, Firefox or Edge. There is nothing to install or build. It needs WebGL 2, which nearly every phone and computer from the last several years has. It watches its own frame rate and eases off on slower machines.

| To | Do this |
|---|---|
| go smaller or larger | scroll, pinch, up and down arrows, or drag the scale at the right |
| look around | drag |
| touch the simulation | tap or click |
| pause or carry on with the guided journey | Space |
| turn sound on or off | M |
| hide the words | H |
| jump to a scene | 1 to 9 |

Snowflakes you keep are stored in your own browser, and they fall in the valley.

## What is really being computed

| Scene | Running live | Put in by hand |
|---|---|---|
| Web of galaxies | 262,144 particles pulling on each other in expanding space (particle-mesh gravity) | Only gravity acts. The big knot in the middle is arranged, and the galaxies are lights placed where matter is dense |
| Galaxy | Up to 196,608 stars and 65,536 gas clouds feeling up to four galaxies at once | The spiral pattern itself, because the disc does not pull on its own stars |
| Exploding star | A real compressible gas in 3D, on a grid up to 96 cells a side | Cooling is about 100 times too fast. The finest threads are a pattern that the flow stretches and folds |
| Young sun | Gas flow, up to 229,376 grains of dust and ice, planets and comets | Distances are squeezed, planets are far too big, and most of each gap's shape comes from a formula |
| Earth | Two layers of air on a turning planet, with evaporation, cloud, rain and snow | Only two layers, sea temperature from a formula, and fine cloud texture from noise carried on the wind |
| Valley | Rivers and rain carving the land once at the start, then snow that falls, drifts and slides | The village and the line of the valley. The wind follows the ground but is not a true flow |
| Snowflake | One crystal growing from vapour, by the Gravner and Griffeath rules | The table linking temperature and moisture to shape was tuned by eye. Near -5 °C real crystals grow as needles and hollow columns, which this flat model cannot make. Real flakes are never this symmetrical |
| Ice | Around 1,300 water molecules moving under a published force law (mW) | Freezing is helped along, or you would wait hundreds of times longer |
| Hydrogen atom | Exact solutions of the Schrödinger equation for the first four energy levels | Light is drawn far more tightly rippled than it is, and real atoms choose their own moment to glow |

The figures are for the highest of three quality levels. The comment at the top of each file in `js/scenes` says more about what is computed and what is simplified.

## For anyone changing it

- `js/core.js` is the engine, `js/app.js` the page, `js/audio.js` the generated music and `js/story.js` all the words.
- Each scene is one file in `js/scenes`, and `docs/SCENES.md` says what a scene must provide.
- `node tools/shot.mjs galaxy --t 2,14 --z 0,0.6 --out galaxy.png` takes pictures of a scene without a graphics card. It needs Playwright.
- `node tools/single.mjs snowflake.html` packs everything into one HTML file.

## Credits

Land, sea and city lights are NASA's Blue Marble and Black Marble images, which are in the public domain, taken from the [three-globe](https://github.com/vasturiano/three-globe) package (MIT licence). The typeface is [Jost](https://indestructibletype.com/Jost.html), loaded from Google Fonts. If it cannot load, the page uses a similar font from your device.
