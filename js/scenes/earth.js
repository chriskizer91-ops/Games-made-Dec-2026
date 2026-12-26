/* Scene 4: Earth's weather.
 *
 * THE WEATHER is worked out step by step on the graphics card: a planet's air in
 * two layers, the kind of model with which Norman Phillips made the first
 * climate simulation in 1956. Each layer has its own wind. The Sun keeps the
 * tropics warm and the poles cold; that difference drives the jet streams, the
 * turning of the planet bends them, and they break into the lows and highs of our
 * weather. Two dozen weak lows are put in at the start to set this off. After
 * that no storm is placed by hand, except the ones you stir up.
 *   - Grid: 512 x 256 points in longitude and latitude (256 x 128 at the lowest
 *     quality), 220 steps for a day. Winds are kept as arrows in space and every
 *     point looks at neighbours the same 78 km away, so the poles are no special
 *     places.
 *   - Each step: carry wind and warmth along (Lax-Wendroff), push the air from
 *     high to low pressure, turn it by the Coriolis angle, let the ground rub.
 *     Where the lower winds run together the air rises and cools, and takes its
 *     wind along to the upper layer; elsewhere it sinks and dries.
 *   - Water: it evaporates from open sea (more when warm and windy), travels
 *     with the wind, turns to cloud when the air that carries it rises, cools or
 *     climbs a mountain, and rains out, or lies as snow where it is cold.
 *     The warmth that condensing water gives off feeds the storm.
 *   - The clouds' fine texture is noise, but noise whose coordinates have been
 *     carried by the simulated wind. That is what draws it into fronts, commas
 *     and spirals. Two sheets overlap at any time and one is always fading in.
 *
 * What comes out, without being put in: trade winds towards the equator, west
 * winds in the middle latitudes, jet streams of 30 to 50 m/s above them, strongest
 * in the winter half, and lows that turn leftwards in the north and rightwards in
 * the south.
 *
 * THE PICTURE is two passes over the pixels: the first finds how high cloud and
 * land stand at each spot, the second lights them by Sun or Moon, with shadows
 * found by walking towards the light across the first. Sunlight scattered once
 * in the air makes the blue rim and the red of dusk. Colours of land and sea,
 * heights and city lights are NASA's Blue Marble and Black Marble pictures.
 *
 * WHAT IS SIMPLIFIED
 *   - Two layers instead of a hundred. Pressure waves are slower than the real
 *     ones, so that the steps can be long, and no wind may pass 92 m/s.
 *   - Sea temperature is a formula of latitude and month, with a warm patch for
 *     the Gulf Stream; there are no ocean currents. The rates of rain, snow and
 *     thaw are tuned by eye. After a change of month snow and warmth catch up
 *     eight times faster for a few seconds.
 *   - A tap gives a patch of air spin, a warm heart and moisture. What becomes of
 *     it is up to the model.
 *   - A day of weather takes 8 seconds, longer close up. The Earth is shown
 *     turning far more slowly than that, or the Sun would flash by.
 *   - Seen from afar the air is drawn about 4 times too deep, clouds 7 times and
 *     mountains 10 times too high, or we would see nothing of them.
 *   - The Moon is placed for the picture, and its light is brightened as we come
 *     down, while the Sun is moved until the mountains below lie in dusk.
 *   - Aurora, airglow and lightning are drawn, not simulated; so are the single
 *     lights of a town.
 */
(() => {
'use strict';
const SFS = window.SFS, M = SFS.math;
const { clamp, smooth, lerp } = M;

const NLON = 512;                 // weather grid: this many longitudes, half as many latitudes
const DAY = 8;                    // seconds of watching for one day of weather
const DT = 1 / 220;               // days per step on that grid
const LIVES = [210, 210, 64, 64]; // steps that each sheet of cloud texture is carried before it is renewed
const FOV = 0.8;
const HOME = -45;                 // the longitude that faces us at the start
const TAU = Math.PI * 2, DEG = Math.PI / 180;

/* ---------------------------------------------------- GLSL: the weather
 * Lengths are in Earth radii (6371 km), times in days: 1 radius a day is 74 m/s.
 * Texture A: wind of the upper layer (xyz) and warmth (w); B: wind of the lower
 * layer and pressure; C: vapour, cloud, snow on the ground, how lumpy the cloud is. */

const SPHERE = `
// The globe: x points to 90 E, y north, z to 0 E. Maps have south at v = 0.
vec3 dirOf(vec2 uv){ float lo = (uv.x - .5) * TAU, la = (uv.y - .5) * PI, c = cos(la); return vec3(c * sin(lo), sin(la), c * cos(lo)); }
vec2 uvOf(vec3 p){ return vec2(atan(p.x, p.z) / TAU + .5, asin(clamp(p.y / length(p), -1., 1.)) / PI + .5); }
bool iceSheet(float x, float lon){ return x < -.87 || (x > .857 && lon > -1.31 && lon < -.3); }   // Antarctica, Greenland
// The wind that carries clouds: between the two layers, a little nearer the lower one.
vec3 steer(vec4 a, vec4 b){ return mix(a.xyz, b.xyz, .6); }
`;

/* What the Sun would make of each place if the air stood still. x is the sine of
 * the latitude, uSeason runs from -1 (January) to 1 (July); degrees Celsius. */
const CLIMATE = `
uniform float uSeason;
float restWarmth(float x, float inland){ return -x * x * (1. + 1.05 * x * x) + uSeason * x * (.25 + .55 * inland); }
float airTemp(float warmth){ return 27. + 25. * warmth; }
float seaTemp(float x, float lon){
  float gulf = 7. * exp(-pow((lon + .12) / .6, 2.)) * smoothstep(.62, .85, x);
  return 28. - 31. * x * x + 5. * uSeason * x + gulf; }
float landTemp(float x, float inland, float height){ float y = x * x;   // height 1 is 6.5 km; 6.5 degrees colder for each km
  return 27. - 32. * y - 12. * y * y * y + 22. * uSeason * x * inland - 42. * height; }
float vapourLimit(float T){ return exp(.062 * (T - 27.)); }             // warm air holds more water: 6 % for each degree
`;

const STENCIL = `
uniform float uH;                                                       // distance to the neighbours
vec2 E, W, N, S; vec3 P, e, n;                                          // where they are on the map; this point; its east and north
void stencil(){
  float lo = (uv.x - .5) * TAU, la = (uv.y - .5) * PI, c = cos(la), s = sin(la);
  P = vec3(c * sin(lo), s, c * cos(lo)); e = vec3(cos(lo), 0., -sin(lo)); n = cross(P, e);
  float dl = atan(sin(uH), c * cos(uH)) / TAU, v = asin(s * cos(uH)) / PI + .5, dv = uH / PI;
  E = vec2(uv.x + dl, v); W = vec2(uv.x - dl, v);
  N = uv.y + dv > 1. ? vec2(uv.x + .5, 2. - uv.y - dv) : vec2(uv.x, uv.y + dv);   // over the pole and down the other side
  S = uv.y - dv < 0. ? vec2(uv.x + .5, dv - uv.y) : vec2(uv.x, uv.y - dv);
}
`;

/* Jet streams in balance with the warmth, calm air at the ground, and two dozen small lows to upset them. */
const START = `
uniform vec4 uLow[24]; uniform sampler2D uMaps; uniform float uF;
void main(){
  vec3 P = dirOf(uv), e = normalize(vec3(P.z, 0., -P.x));
  float x = P.y, inland = 1. - textureLod(uMaps, uv, 6.).g, warmth = restWarmth(x, inland), f = uF * x, p = 0.;
  float slope = (restWarmth(sin(asin(x) + .02), inland) - restWarmth(sin(asin(x) - .02), inland)) / .04;
  vec3 jet = -e * slope * .8 * f / (f * f + 6.), a = jet * 2., b = vec3(0.);
  for (int i = 0; i < 24; i++){
    vec3 d = (P - uLow[i].xyz) / uLow[i].w; float g = exp(-dot(d, d)); vec3 round = cross(P, d) * sign(uLow[i].y) * g * .12;
    p -= .55 * g; a += round * .7; b += round; warmth -= .14 * g * dot(d, e); }
  o = vec4(a, warmth); o1 = vec4(b, p + warmth + .6);
  o2 = vec4(vapourLimit(airTemp(warmth)) * .8, 0., smoothstep(1., -5., landTemp(x, inland, textureLod(uMaps, uv, 2.).r)), 0.);
}`;

const WIND = `
uniform sampler2D uA, uB, uMaps; uniform float uDt, uF; uniform vec4 uStir[4]; uniform float uStirK[4];
const float NU = .015;                                                  // a touch of friction between neighbours, to keep the grid out of it
// Next to the poles neighbours on the map almost coincide. Average along the row, or they drift apart.
vec4 centre(sampler2D t){ vec4 c = texture(t, uv); if (abs(P.y) < .96) return c;
  vec2 d = vec2(.4 * (E.x - uv.x), 0.); return mix(c, .5 * (texture(t, uv + d) + texture(t, uv - d)), .4 * smoothstep(.96, .985, abs(P.y))); }
// Carry q along with the wind for one step: c is the wind in grid steps. The last terms keep the short waves steady (Lax-Wendroff);
// cd, the difference between the two layers, does the same for the exchange between them.
#define CARRY(q, qE, qW, qN, qS, c) (q - .5 * c.x * (qE - qW) - .5 * c.y * (qN - qS) + (.5 * c.x * c.x + .3 * cd.x * cd.x + NU) * (qE - 2. * q + qW) + (.5 * c.y * c.y + .3 * cd.y * cd.y + NU) * (qN - 2. * q + qS))
// Coriolis: in one step the wind turns by the angle a. No wind may pass 92 m/s.
vec3 bend(vec3 v, float a){ v -= P * dot(P, v); v *= min(1., 1.25 / max(length(v), 1e-4)); return v * cos(a) + cross(P, v) * sin(a); }
void main(){
  stencil();
  vec4 a = centre(uA), aE = texture(uA, E), aW = texture(uA, W), aN = texture(uA, N), aS = texture(uA, S);
  vec4 b = centre(uB), bE = texture(uB, E), bW = texture(uB, W), bN = texture(uB, N), bS = texture(uB, S);
  vec2 ca = vec2(dot(a.xyz, e), dot(a.xyz, n)) * uDt / uH, cb = vec2(dot(b.xyz, e), dot(b.xyz, n)) * uDt / uH, cm = .5 * (ca + cb), cd = ca - cb;
  float warmth = CARRY(a.w, aE.w, aW.w, aN.w, aS.w, cm);
  vec3 push = (e * (aE.w - aW.w) + n * (aN.w - aS.w)) * uDt / (2. * uH);  // warm air is tall: it pushes outward above, inward below
  vec3 pull = (e * (bE.w - bW.w) + n * (bN.w - bS.w)) * uDt / (2. * uH);  // pressure pushes both layers alike
  // Air that rises or sinks takes its wind along to the other layer.
  float outA = dot(e, aE.xyz - aW.xyz) + dot(n, aN.xyz - aS.xyz), outB = dot(e, bE.xyz - bW.xyz) + dot(n, bN.xyz - bS.xyz);
  vec3 swap = (a.xyz - b.xyz) * clamp((outB - outA) * uDt / (8. * uH), -.2, .2);
  vec3 u = CARRY(a, aE, aW, aN, aS, ca).xyz - pull - push + swap, v = CARRY(b, bE, bW, bN, bS, cb).xyz - pull + push + swap;
  vec4 ground = textureLod(uMaps, uv, 2.);
  v /= 1. + uDt * (.5 + (1. - ground.g) * .7 + 5. * ground.r);          // sea, land and mountains rub
  vec3 rub = (u - v) * uDt * .05; u -= rub; v += rub;                   // and the layers rub on each other a little
  float turning = uF * P.y, way = clamp(turning * .6, -1., 1.);         // a stirred-up storm spins the way the planet does there
  for (int i = 0; i < 4; i++) if (uStirK[i] > 0.){ vec3 d = (P - uStir[i].xyz) / uStir[i].w, spin = cross(P, d) * exp(-dot(d, d)) * uStirK[i] * way * uDt; u += spin * .7; v += spin; }
  o = vec4(bend(u, -turning * uDt), warmth); o1 = vec4(bend(v, -turning * uDt), b.w);
}`;

const WATER = `
uniform sampler2D uA, uB, uC, uMaps, uNoise; uniform float uDt, uHurry; uniform vec4 uStir[4]; uniform float uStirK[4];
const float INNER = .22, OUTER = 1.1;                                   // squared speeds of waves between the layers, and in both together
void main(){
  stencil();
  vec4 a = texture(uA, uv), aE = texture(uA, E), aW = texture(uA, W), aN = texture(uA, N), aS = texture(uA, S);
  vec4 b = texture(uB, uv), bE = texture(uB, E), bW = texture(uB, W), bN = texture(uB, N), bS = texture(uB, S);
  float outA = (dot(e, aE.xyz - aW.xyz) + dot(n, aN.xyz - aS.xyz)) / (2. * uH), outB = (dot(e, bE.xyz - bW.xyz) + dot(n, bN.xyz - bS.xyz)) / (2. * uH);
  float rise = .5 * (outA - outB);                                      // out above and in below: the air between has to rise
  float warmth = a.w + .06 * (.25 * (aE.w + aW.w + aN.w + aS.w) - a.w), pressure = b.w + .06 * (.25 * (bE.w + bW.w + bN.w + bS.w) - b.w);

  float x = P.y, inland = 1. - textureLod(uMaps, uv, 6.).g; vec4 ground = textureLod(uMaps, uv, 2.);
  float uphill = (dot(b.xyz, e) * (textureLod(uMaps, E, 2.).r - textureLod(uMaps, W, 2.).r) + dot(b.xyz, n) * (textureLod(uMaps, N, 2.).r - textureLod(uMaps, S, 2.).r)) / (2. * uH);
  float heart = 0., ring = 0.;                                          // stirred-up storms: warm in the middle, moist round it
  for (int i = 0; i < 4; i++) if (uStirK[i] > 0.){ vec3 d = (P - uStir[i].xyz) / uStir[i].w; float g = uStirK[i] * exp(-dot(d, d)); heart += g; ring += g * (.1 + 1.4 * dot(d, d)); }

  vec4 here = texture(uC, uv), from = texture(uC, uvOf(P - steer(a, b) * uDt)); float vapour = from.x, cloud = from.y, snow = here.z;
  float T = airTemp(a.w), sea = seaTemp(x, (uv.x - .5) * TAU), soil = landTemp(x, inland, ground.r) + 8. * (a.w - restWarmth(x, inland));
  float lift = clamp(rise + uphill * 3. + ring * .25 - heart * .1, -2., 3.), limit = .88 * vapourLimit(T - 4. * lift);

  vapour += uDt * ground.g * (.5 + 1.6 * length(b.xyz)) * max(.8 * vapourLimit(min(sea, T + 6.)) - vapour, 0.);
  vapour += uDt * (1. - ground.g) * .25 * max(.55 * vapourLimit(T) - vapour, 0.);
  if (ring > 0.) vapour += uDt * ring * max(0., textureLod(uNoise, P.xy * 1.7 + P.zz, 3.).r - .4) * 4.;   // in patches, so that there is something to wind up
  vapour *= 1. - uDt * .35 * max(-lift, 0.);
  float wet = max(vapour - limit, 0.) * min(1., uDt * 10.); vapour -= wet; cloud += wet * 9. / sqrt(vapourLimit(T) + .02);
  float dry = max(0., 1. - vapour / limit), rain = cloud * cloud * 1.3;
  cloud = max(0., cloud - uDt * (rain + cloud * (.3 + 3.5 * dry)));
  float lumpy = mix(here.a, max(ground.g * smoothstep(3., 14., sea - T), smoothstep(.62, .9, vapour)), uDt * 4.);   // cold air over warm sea, and the tropics
  snow += uDt * uHurry * (smoothstep(2., -2., soil) * (rain * 1.6 + .12 * smoothstep(-2., -10., soil)) - max(soil, 0.) * .12);

  warmth += uDt * (uHurry * (restWarmth(x, inland) - a.w) / 6. - INNER * rise + heart * .12) + wet * .5;
  // Air piles up where the winds run together. Very slowly the pressure drifts to where the ground wind would be calm, or it would wander off.
  pressure -= uDt * (OUTER * .5 * (outA + outB) + .03 * (pressure - warmth - .6) + heart * .1);
  o = vec4(a.xyz, clamp(warmth, -5., 2.)); o1 = vec4(b.xyz, clamp(pressure, -4., 4.));
  o2 = vec4(clamp(vapour, 0., 2.), clamp(cloud, 0., 3.), clamp(snow, 0., 1.), clamp(lumpy, 0., 1.));
}`;

/* Cloud texture rides on the wind: each sheet remembers how far away the air at
 * every point was when the sheet was new. */
const RIDE = `
uniform sampler2D uA, uB, uD0, uD1, uD2, uD3; uniform float uDt; uniform vec4 uKeep;
void main(){
  vec3 P = dirOf(uv), back = -steer(texture(uA, uv), texture(uB, uv)) * uDt; vec2 from = uvOf(P + back);
  o = vec4((texture(uD0, from).xyz + back) * uKeep.x, 0.);
  o1 = vec4((texture(uD1, from).xyz + back) * uKeep.y, 0.);
  o2 = vec4((texture(uD2, from).xyz + back) * uKeep.z, 0.);
  o3 = vec4((texture(uD3, from).xyz + back) * uKeep.w, 0.);
}`;

const COPY = `
uniform sampler2D uA, uB, uC, uD;
void main(){ o = texture(uA, uv); o1 = texture(uB, uv); o2 = texture(uC, uv); o3 = texture(uD, uv); }`;

/* A small map for counting: how fast the low air turns the way storms do, land, and the snow on it. */
const SURVEY = `
uniform sampler2D uB, uC, uMaps;
void main(){
  stencil(); float turning = dot(n, texture(uB, E).xyz - texture(uB, W).xyz) - dot(e, texture(uB, N).xyz - texture(uB, S).xyz);
  o = vec4(turning / (2. * uH) * sign(P.y), 1. - textureLod(uMaps, uv, 4.).g, texture(uC, uv).z, 1.);
}`;

/* ------------------------------------------------- GLSL: made at the start */

/* A tile of noise, seven octaves deep, so that one look-up is enough.
 * r: soft clouds, g: billows, b: mountain ridges, a: soft again. */
const TILE = `
float perlin(vec2 p, float per){ vec2 i = floor(p), f = fract(p), u = f*f*f*(f*(f*6.-15.)+10.); float r = 0.;
  for (int k = 0; k < 4; k++){ vec2 c = vec2(k & 1, k >> 1), w = mix(1. - u, u, c); float t = TAU * hash12(mod(i + c, per) + per * 7.); r += w.x * w.y * dot(vec2(cos(t), sin(t)), f - c); } return r * 1.5; }
float cells(vec2 p, float per){ vec2 i = floor(p), f = fract(p); float m = 1.;
  for (int k = 0; k < 9; k++){ vec2 c = vec2(k % 3, k / 3) - 1., d = c + hash22(mod(i + c, per) + per * 3.) - f; m = min(m, dot(d, d)); } return sqrt(m); }
vec2 swirl(vec2 p, float f){ return vec2(perlin(p * f, f), perlin(p * f + .37, f)); }
void main(){
  // Bend the tile twice before the octaves go on, or they line up like scales.
  vec2 p = uv + swirl(uv, 3.) * .11; p += swirl(p, 9.) * .035;
  vec4 s = vec4(0.); float a = 1., carry = clamp(.75 + 1.6 * perlin(p * 5., 5.), .2, 1.);
  for (float f = 4.; f < 300.; f *= 2.){
    float n = perlin(p * f, f), m = perlin(p * f + .5, f), ridge = 1. - min(sqrt(m * m + .003) * 1.8, 1.); s.r += a * n; s.a += a * m;
    ridge *= ridge * carry; s.b += a * (ridge - .3); carry = clamp(ridge * 1.6, .15, 1.); a *= .56; }
  a = 1.; for (float f = 5.; f < 100.; f *= 2.){ s.g += a * (.42 - cells(p * f, f)); a *= .52; }
  o = clamp(.5 + s * vec4(.5, .55, .45, .5), 0., 1.);
}`;

/* Continents out of noise, in case the pictures of Earth are missing. */
const INVENT = `
void main(){
  vec3 p = dirOf(uv); float h = fbm(p * 1.9 + 4.2, 7) - .54, land = smoothstep(-.004, .004, h), dry = fbm(p * 3. + 9., 5);
  vec3 c = mix(vec3(.05, .09, .02), vec3(.42, .29, .15), smoothstep(.4, .62, dry - abs(p.y) * .2));
  o = vec4(mix(vec3(.002, .008, .03), c, land), 1.);
  o1 = vec4(land * clamp(h * 3. + (fbm(p * 14., 5) - .5) * h * 6., .01, .8), 1. - land, land * step(abs(p.y), .85) * step(.72, noise(p * 60.)) * step(.5, noise(p * 9.)), 1.);
}`;

/* ------------------------------------------------------- GLSL: pictures */

const CAMERA = `
uniform vec3 uEye, uFwd, uRt, uUp; uniform vec2 uShift; uniform mat4 uVP; uniform float uPix;
vec3 rayAt(vec2 q){ q = q * 2. - 1. - uShift; return normalize(uFwd + uRt * q.x + uUp * q.y); }
// Bicubic look-up: no trace of the grid, however close we come.
vec4 smoothTex(sampler2D t, vec2 u, vec2 size){
  vec2 p = u * size - .5, i = floor(p), f = p - i, f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f2 + 3. * f3) / 6., w3 = f3 / 6., w2 = 1. - w0 - w1 - w3;
  vec2 a = w0 + w1, b = w2 + w3, A = (i - .5 + w1 / a) / size, B = (i + 1.5 + w3 / b) / size;
  return a.y * (a.x * textureLod(t, A, 0.) + b.x * textureLod(t, vec2(B.x, A.y), 0.)) + b.y * (a.x * textureLod(t, vec2(A.x, B.y), 0.) + b.x * textureLod(t, B, 0.)); }
const vec2 MAP = vec2(2048., 1024.); const float TEXELS = 326.;          // size of the map, and its texels to a radian
vec4 mapAt(sampler2D t, vec2 u, float foot){ float l = log2(foot * TEXELS); return l < -.7 ? smoothTex(t, u, MAP) : textureLod(t, u, max(l, 0.)); }
vec2 seen(vec3 p){ vec4 c = uVP * vec4(p, 1.); return c.xy / c.w * .5 + .5; }
`;

/* First pass: what stands on each spot of the globe that a pixel looks at.
 * r: height of the cloud top, g: height of the land, b: fine grain, a: snow. */
const LAY = `
uniform sampler2D uA, uB, uC, uD0, uD1, uD2, uD3, uMaps, uNoise;
uniform vec4 uMix; uniform vec3 uOff[4]; uniform vec2 uGrid; uniform float uAhead;
// The noise tile is laid on the globe from the three sides of a cube, faded into each other near the edges.
vec3 side;
void sides(vec3 s){ vec3 a = abs(s); side = max(a - max(a.x, max(a.y, a.z)) + .12, 0.); side /= length(side); }
vec4 tile(vec3 p, float f, float foot, float least){ p *= f; float l = max(least, log2(foot * f * 1024.)); vec4 c = vec4(0.);
  if (side.x > 0.) c += side.x * (textureLod(uNoise, p.yz, l) - .5);
  if (side.y > 0.) c += side.y * (textureLod(uNoise, p.zx + .37, l) - .5);
  if (side.z > 0.) c += side.z * (textureLod(uNoise, p.xy + .71, l) - .5);
  return c; }
void main(){
  vec3 dir = rayAt(uv); float b = dot(uEye, dir); vec3 cv = uEye - dir * b; float r2 = dot(cv, cv);
  o = vec4(0.);
  if (b < 0. && r2 < 1. - 6. * b * uPix){                               // a few pixels past the edge, so that the edge itself is filled
    float h = sqrt(max(1. - r2, 0.)); vec3 s = normalize(cv - dir * h); float c = max(length(s.xz), .02);
    float foot = (-b - h) * uPix / pow(max(h, .05), .8);               // the ground that a pixel covers: more where we see it at a slant
    sides(s);

    // The weather moves in steps. In between, look up where the air has come from since the last one.
    vec2 geo = uvOf(s); vec3 wind = steer(texture(uA, geo), texture(uB, geo)) * uAhead;
    vec2 g = geo - vec2((wind.x * s.z - wind.z * s.x) / (c * c * TAU), wind.y / (c * PI));

    // Large shapes are carried far and drawn out, fine grain is renewed more often.
    vec4 w = smoothTex(uC, g, uGrid);
    vec4 b0 = tile(s + texture(uD0, g).xyz + uOff[0], 1.55, foot, 4.), b1 = tile(s + texture(uD1, g).xyz + uOff[1], 1.55, foot, 4.);
    vec4 broad = (b0 * uMix.x + b1 * uMix.y) / length(uMix.xy); vec3 curl = s + broad.rag * .035;
    vec4 f0 = tile(curl + texture(uD2, g).xyz + uOff[2], 11.3, foot, 0.), f1 = tile(curl + texture(uD3, g).xyz + uOff[3], 11.3, foot, 0.);
    vec4 grain = (f0 * uMix.z + f1 * uMix.w) / length(uMix.zw);
    float body = max(w.y * 1.25 / (1. + .3 * w.y) + broad.r * 1.5 + mix(grain.r, grain.g, .15 + .6 * w.a) * .9 - .36, 0.);
    float veil = smoothstep(.2, 1., w.y * 1.5 + broad.a * 1.5 + grain.a * .8);

    vec4 m = mapAt(uMaps, geo, foot), k = tile(s, 17., foot, 0.);              // high land is rough, ice sheets are smooth
    float land = m.r + k.b * (iceSheet(s.y, (geo.x - .5) * TAU) ? .04 : smoothstep(.02, .3, m.r) * .55);
    o = vec4(1. - exp(-1.5 * body * body / (body + .16) - .02 * veil * veil), land, k.r, w.z);
  }
}`;

const AIR = `
uniform float uHr; uniform vec3 uSun, uMoon; uniform int uAirSteps;
const vec3 RAY = vec3(.015, .050, .168), OZONE = vec3(.010, .022, .002); const float HAZE = .02;
// How much air a beam meets, in units of one column looking straight up (Schueler's fit to the Chapman function).
float airMass(float r, float mu){
  float X = 1. / uHr, h = max((r - 1.) / uHr, 0.), c = sqrt(1.5708 * (X + h));
  if (mu >= 0.) return c / (c * mu + 1.) * exp(-h);
  float x0 = sqrt(max(1. - mu * mu, 0.)) * (X + h);
  return min(2. * sqrt(1.5708 * x0) * exp(min(X - x0, 12.)) - c / (1. - c * mu) * exp(-h), 1e4); }
vec3 through(float am){ return exp(-(RAY + OZONE + HAZE) * am); }
// Sunlight arriving somewhere, as white when the Sun is high. The air is drawn too deep, which makes low beams too short: 1.5 puts that right.
vec3 sunbeam(float r, float mu){ return through(max(airMass(r, mu) * 1.5 - 3., 0.)); }
`;

const LIGHT = `
uniform sampler2D uL, uColor, uMaps, uB, uNoise;
uniform vec3 uMoonDisc, uPole; uniform mat3 uSky; uniform float uTall, uNight, uTime; uniform vec2 uSize; uniform int uSteps, uShade, uCurtain;
const vec3 SUN = vec3(2.6, 2.55, 2.5), MOONLIGHT = vec3(.085, .165, .36), LAMP = vec3(1., .56, .20);
float H(vec2 q){ return textureLod(uL, q, 0.).r; }

// Space: faint stars, most of the cells empty, and a small Moon.
vec3 sky(vec3 d){
  vec3 c = NIGHT * .5;
  for (int l = 0; l < 2; l++){ vec3 p = uSky * d * (90. + 110. * float(l)), i = floor(p), h = hash33(i + float(l) * 17.);
    if (h.x > .95){ vec3 f = p - i - .5 - (h.yzx - .5) * .6; c += exp(-dot(f, f) * 90.) * (.12 + .7 * pow(h.y, 6.)) * mix(vec3(1., .72, .5), vec3(.62, .78, 1.), h.z); } }
  float r = length(d - uMoonDisc) / .0085;
  if (r < 1.3){ vec3 x = normalize(cross(vec3(0., 1., 0.), uMoonDisc)), y = cross(uMoonDisc, x);
    vec2 p = vec2(dot(d, x), dot(d, y)) / .0085; vec3 n = x * p.x + y * p.y - uMoonDisc * sqrt(max(0., 1. - r * r));
    float mare = smoothstep(.35, .62, textureLod(uNoise, p * .11 + .3, 1.).r), lit = max(dot(n, uSun), 0.) + .004;
    c = mix(c, vec3(.95, .9, .82) * lit * mix(.35, 1.1, mare), smoothstep(1.06, .94, r)); }
  return c; }

// Towns, broken up into single lights when we come close.
float lamps(vec3 s, float f, float town){ vec3 p = s * f, i = floor(p), h = hash33(i), d = p - i - .3 - .4 * h.yzx; return step(h.x, town) * exp(-dot(d, d) * 34.) * (.4 + h.y); }

// Aurora: folded curtains of air glowing teal, 100 to 300 km up, in a ring round the magnetic pole.
// The steps along the line of sight get short where a curtain is near.
vec3 aurora(vec3 dir, float t, float t1){
  vec3 x = normalize(cross(uPole, vec3(0., 0., 1.))), y = cross(uPole, x); float sum = 0.;
  for (int i = 0; i < uCurtain && t < t1; i++){
    vec3 p = uEye + dir * t; float r = length(p), a = (r - 1.016) / .034;
    vec2 q = vec2(dot(p, x), dot(p, y)) / r, f = textureLod(uNoise, q * .5 + uTime * .0012, 3.).ra - .5;
    float ring = length(q + f * .3) - .36, go = clamp(abs(ring) * .55, .014, .09);
    if (a > 0. && abs(ring) < .07 && dot(p, uPole) > 0.){
      float k = textureLod(uNoise, q * 3.1 - uTime * .004, 1.).b;
      sum += go * exp(-ring * ring * 4000.) * smoothstep(0., .1, a) * exp(-a * 3.2) * (.15 + 2.2 * k * k) * smoothstep(.02, -.16, dot(p, uSun)); }
    t += go; }
  return sum * vec3(.04, 1., .84) * 9.; }

void main(){
  vec3 dir = rayAt(uv); float b = dot(uEye, dir); vec3 cv = uEye - dir * b; float rc = length(cv), top = 1. + 7. * uHr;
  float edge = b < 0. ? clamp((1. - rc) / (-b * uPix) + .5, 0., 1.) : 0., hit = 0.;
  vec3 col = edge < 1. ? sky(dir) : vec3(0.);
  if (edge > 0.){
    float h = sqrt(max(1. - rc * rc, 0.)); vec3 s = normalize(cv - dir * h); hit = -b - h;
    float vn = max(dot(-dir, s), .2), foot = hit * uPix / sqrt(max(h, .08));

    // Which light rules here: the Sun until it has set, then the Moon.
    float mu = dot(s, uSun); bool day = mu > -.05; vec3 L = day ? uSun : uMoon; float ln = dot(s, L);
    vec3 lt = L - s * ln; float lh = max(length(lt), 1e-3), cot = lh / max(ln, .14);
    vec2 dl = seen(s + lt / lh * uTall) - uv;                            // one cloud height towards the light, on the map
    float near = max(foot * 1.6, 1.3 * uTall / max(length(dl * uSize), .05)); vec2 dn = dl * near / uTall;   // and a pixel or two towards it, to feel the slope
    vec3 night = MOONLIGHT * uNight, dusk = SUN * smoothstep(-.05, .02, mu), moon = night * smoothstep(-.05, -.16, mu) * smoothstep(0., .3, ln);
    vec3 amb = vec3(.13, .19, .31) * smoothstep(-.12, .6, mu) + night * .03;

    // Come down through the clouds. We see them where the line of sight first dips below their tops (q),
    // and they hide what is behind them the more, the deeper it runs under those tops.
    vec2 down = seen(s - (dir + s * dot(-dir, s)) / vn * uTall) - uv, q = uv;
    int steps = min(uSteps, 2 + int(length(down * uSize) * .5)); float tall = H(uv), under = tall, dz = 1. / float(max(steps, 1)), prev = -1.;
    for (int i = 0; i < steps && under < .8; i++){ float z = 1. - dz * float(i + 1), over = H(uv + down * z) - z;
      if (over > 0. && prev <= 0.){ float meet = z + dz * over / (over - prev); q = uv + down * meet; tall = max(H(q), meet); }
      under = max(under, over); prev = max(prev, over); }
    float alpha = 1. - exp(-under * 5.), lod = max(0., log2(foot * TEXELS)); vec2 geo = uvOf(s); vec3 lit = vec3(0.);

    if (alpha < .985){
      vec4 lay = textureLod(uL, uv, 0.), maps = mapAt(uMaps, geo, foot);
      vec3 base = textureLod(uColor, geo, max(0., lod - .5)).rgb;
      float sea = smoothstep(.38, .62, maps.g + lay.b * 1.1), x = s.y, lon = (geo.x - .5) * TAU;
      float slope = (textureLod(uL, uv + dn, 0.).g - textureLod(uL, uv - dn, 0.).g) * .010 / near;

      // Land. The picture has spring snow baked in: take that out and lay the simulated snow instead.
      // Trees stand dark in the valleys, bare snow lies above them, and rock shows where it is steep.
      if (!iceSheet(x, lon)) base = mix(base, vec3(.055, .055, .03), smoothstep(.10, .45, min(base.r, min(base.g, base.b))) * smoothstep(.55, .8, abs(x)) * (1. - sea));
      base *= 1. + lay.b * .8;
      float snow = smoothstep(.3, .7, lay.a + lay.b * .3 + (lay.g - maps.r) * 1.2);
      float forest = smoothstep(.12, .03, lum(base)) * smoothstep(.96, .9, abs(x)) * smoothstep(.32, .12, lay.g) * smoothstep(-.4, .2, lay.b + .1);
      vec3 land = mix(base * 1.1, vec3(.80, .83, .87) * (1. + lay.b * .3) * (1. - .65 * forest) * (1. - .6 * smoothstep(.5, 1.4, abs(slope))), snow);
      float ice = smoothstep(-1., -3., seaTemp(x, lon) + lay.b * 4.);
      vec3 water = mix(base * .4 + vec3(.0008, .0035, .011), vec3(.60, .66, .72) * (1. + lay.b * .8), ice), ground = mix(land, water, sea);
      if (!day) ground = mix(ground, vec3(lum(ground)), .75) * .6;        // by moonlight we hardly see colour

      float shade = 0.;                                                   // shadows of the clouds
      for (int i = 0; i < uShade; i++){ float z = (float(i) + .65) / float(uShade); shade += smoothstep(0., .25, H(uv + dl * cot * z) - z * .8); }
      vec3 key = (day ? dusk * sunbeam(1., mu) : moon) * exp(-3. * shade / float(uShade));
      slope *= 1. - sea;
      lit = ground * (key * max(ln - slope * lh, 0.) / sqrt(1. + slope * slope) + amb);

      // Glint: the waves spread it more widely where the simulated wind is strong (Cox and Munk). At the water the wind has
      // about 0.6 of the strength it has in the lower layer. When the Sun is low the waves shade each other.
      if (sea > 0. && ice < .9 && ln > 0.){
        float m2 = .003 + .00512 * 74. * .6 * length(textureLod(uB, geo, 0.).xyz); vec3 hv = normalize(L - dir);
        float nh = max(dot(s, hv), .05), n2 = nh * nh, fres = .02 + .98 * pow(1. - max(dot(hv, -dir), 0.), 5.);
        lit += key * min(exp((1. - 1. / n2) / m2 * (1. + lay.b * .5)) / (m2 * n2 * n2) * fres / (4. * vn), 6.) * min(ln * 2.5, 1.) * sea * (1. - ice); }
    }

    // Towns shine up through thin cloud and light thick cloud from below.
    float dark = smoothstep(.02, -.12, mu); vec3 glow = vec3(0.);
    if (dark > 0.){ float town = smoothstep(.06, .9, textureLod(uMaps, geo, lod).b), close = smoothstep(.0035, .0013, foot);
      if (close * town > 0.) town = mix(town, (lamps(s, 420., town) + lamps(s.zxy, 900., town * .8)) * 2.2 + town * town * .2, close);
      lit += LAMP * dark * town * 1.7;
      glow = LAMP * dark * smoothstep(.02, .4, textureLod(uMaps, geo, max(3.5, lod)).b) * .25 * (1. - alpha * .6);
      // Lightning flickers in thick cloud over warm places.
      vec3 cell = s * 24., mid = floor(cell); float spark = hash13(mid + floor(uTime * 6. + hash13(mid) * 9.) * .173); cell -= mid + .5;
      if (spark > .993) glow += vec3(.55, .75, 1.) * exp(-dot(cell, cell) * 14.) * dark * smoothstep(.5, .85, tall) * smoothstep(.62, .35, abs(s.y)); }

    if (alpha > .01){
      float up = (H(q + dn) - H(q - dn)) * uTall / near, shade = 0.;
      for (int i = 0; i < uShade; i++){ float z = (float(i) + .65) / float(uShade); shade += max(0., H(q + dl * min(cot, 3.) * z * .5) - tall - z * .4); }
      // Thin clouds are high ones: they keep the light longest.
      vec3 key = day ? dusk * sunbeam(1. + uHr * (.2 + .6 * tall + 1.3 * (1. - alpha)), mu) : moon;
      float facing = mix(.4, max(ln * .85 + .10 - up * lh, 0.) / sqrt(1. + up * up), smoothstep(.1, .7, alpha));   // light goes right through a thin one
      vec3 cloud = .92 * (key * facing * exp(-3.5 * shade / float(uShade)) * (.82 + .18 * alpha) + amb * (.7 + .6 * tall));
      lit = mix(lit, cloud + glow, alpha); }
    col = mix(col, lit, edge);
  }

  // The air itself: light scattered once on its way to the eye, and a rough share for light scattered more than once, which keeps dusk blue.
  if (b < 0. && rc < top){
    float chord = sqrt(top * top - rc * rc), t0 = max(-b - chord, 0.), t1 = edge > .5 ? hit : -b + chord;
    int steps = edge > .5 ? uAirSteps / 2 + 1 : uAirSteps; float dt = (t1 - t0) / float(steps), od = 0., mu, c = dot(dir, uSun); vec3 sum = vec3(0.);
    for (int i = 0; i < steps; i++){
      vec3 p = uEye + dir * (t0 + dt * (float(i) + .5)); float r = length(p), d = exp(-max(r - 1., 0.) / uHr) * dt / uHr;
      mu = dot(p, uSun) / r;
      od += d * .5; sum += d * (through(od + 1.5 * airMass(r, mu)) + .13 * smoothstep(-.12, .35, mu)); od += d * .5; }
    vec3 T = through(max(od - 1., 0.) * .8);                             // white balance: one column of air counts as clear
    col = col * T + sum * (RAY * .75 * (1. + c * c) + HAZE * .5 / pow(1.58 - 1.52 * c, 1.5)) * SUN * .40 + (1. - through(od)) * MOONLIGHT * uNight * .16;
  }

  // Airglow: a thin shell of oxygen, 90 km up, that shines faintly all night. Then the aurora, higher still.
  if (b < 0. && rc < 1.05){
    float g = (rc - 1.0145) / .0024; col += vec3(.010, .034, .030) * exp(-g * g) * smoothstep(.1, -.2, dot(cv, uSun)) * (1. - edge);
    float chord = sqrt(1.1025 - rc * rc), t0 = max(-b - chord, 0.), t1 = rc < 1. ? -b - sqrt(1.0323 - rc * rc) : -b + chord, m = clamp(dot(uPole - uEye, dir), t0, t1);
    if (dot(uEye + dir * m, uPole) > .74) col += aurora(dir, t0, t1) * uNight;
  }
  o = vec4(clamp(col, 0., 40.), 1.);
}`;

/* --------------------------------------------------------------- places */

const halfTurn = a => M.mod(a + Math.PI, TAU) - Math.PI;
const place = (lat, lon) => [Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG), Math.cos(lat * DEG) * Math.cos(lon * DEG)];
/* Snowy mountains that the zoom can dive at. */
const RANGES = [[61.6, 8.3], [42.9, 43.5], [42, 79], [49.5, 88], [56, 160], [36.3, 137.8], [63, -150], [51.5, -116.5], [39.5, -106], [64.8, -18.5], [59, -64.5], [-33, -70], [-49, -73], [-43.6, 170.1]].map(p => place(...p));

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const today = () => { const d = new Date(); return d.getMonth() + (d.getDate() - 1) / 31; };

SFS.scene({
  id: 'earth', order: 4, span: 30, bloom: .08,
  orbit: { yaw: 0, pitch: 0.42, drift: 0 },
  month: today(), spin: 1,

  controls: [
    { type: 'slider', id: 'season', label: 'Time of year', min: 0, max: 11.99, step: .01, value: today(), format: v => MONTHS[Math.floor(v) % 12],
      on(v) { const s = SFS.byId.earth; s.month = v; s.hurry = 8; } },
    { type: 'slider', id: 'spin', label: 'How fast it turns', min: 0, max: 3, step: .05, value: 1, format: v => v < .05 ? 'not at all' : `1 day = ${Math.round(24 / v)} hours`,
      on(v) { SFS.byId.earth.spin = v; } },
    { type: 'button', id: 'storm', label: 'Stir up a storm', on() { SFS.byId.earth.cue(); } },
  ],

  async init(G) {
    this.G = G;
    const sim = (name, body, outputs, more = []) => G.screen('earth ' + name, body, { outputs, chunks: ['common', ...more] });
    this.p = {
      start: sim('start', SPHERE + CLIMATE + START, 3), wind: sim('wind', STENCIL + WIND, 2), water: sim('water', SPHERE + CLIMATE + STENCIL + WATER, 3),
      ride: sim('ride', SPHERE + RIDE, 4), copy: sim('copy', COPY, 4), survey: sim('survey', STENCIL + SURVEY, 1), tile: sim('tile', TILE, 1, ['hash']),
      lay: sim('lay', SPHERE + CAMERA + LAY, 1), light: sim('light', SPHERE + CLIMATE + CAMERA + AIR + LIGHT, 1, ['hash']),
    };
    await this.loadMaps(G);
    this.noise = this.withMips(G.target(1024, 1024, { fmt: 'rgba8', wrap: 'repeat' }), t => G.pass(this.p.tile, t));
    await SFS.breathe();
    Object.assign(this, {
      turn: 0, steps: 0, clock: 0, stirs: [], hurry: 1, shown: this.month, rand: M.rng(4), off: LIVES.map(() => [0, 0, 0]),
      zoom: 0, storms: [], snowy: 0, mark: { at: [0, 0, 1], a: 0 }, nextSurvey: 0,
    });

    // Give the weather a head start of four days on the coarse grid. This start grows a fine storm over the Atlantic.
    this.coarse = this.world(NLON / 2, 2); this.fine = this.world(NLON, 1); this.now = this.coarse;
    const r = M.rng(10), lows = [];
    for (let i = 0; i < 24; i++) lows.push(...place((i % 2 ? -1 : 1) * r.range(35, 63), (i + r()) * 15), r.range(.09, .16));
    this.light(0);
    G.pass(this.p.start, this.coarse.air.read, { uLow: lows, uMaps: this.maps, uF: 2 * TAU, uSeason: this.season });
    for (let i = 0; i < 440; i++) { this.weather(); if (i % 14 === 13) await SFS.breathe(); }

    this.small = G.target(128, 64, {}); this.pixels = new Float32Array(128 * 64 * 4); this.pbo = G.gl.createBuffer();
  },

  async loadMaps(G) {
    const round = ['repeat', 'clamp'], d = SFS.data && SFS.data.earth;
    const load = async (src, fmt) => { const im = new Image(); im.src = src; await im.decode(); return G.texture(im.width, im.height, { fmt, wrap: round, mips: true, flipY: true, data: im }); };
    try { this.color = await load(d.color, 'srgb8'); this.maps = await load(d.maps, 'rgba8'); }
    catch {
      const t = G.target(1024, 512, { wrap: round, count: 2 });
      G.pass(G.screen('earth invent', SPHERE + INVENT, { outputs: 2, chunks: ['common', 'hash', 'noise'] }), t);
      [this.color, this.maps] = t.texs.map(x => this.withMips(x));
    }
  },

  withMips(t, draw) {
    const gl = this.G.gl; if (draw) draw(t);
    gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return t;
  },

  /* One grid of weather. pace: how many of the fine grid's steps one of its steps is worth. */
  world(w, pace) {
    const o = { fmt: 'rgba16f', wrap: ['repeat', 'clamp'] }, h = w / 2, G = this.G;
    return { w, h, pace, air: G.pair(w, h, { ...o, count: 3 }), mid: G.target(w, h, { ...o, count: 2 }), ride: G.pair(w, h, { ...o, count: 4 }) };
  },

  /* Move the weather to the other grid when the quality changes. */
  use(w) {
    if (this.now === w) return;
    const { G, p, now } = this, name = t => Object.fromEntries(t.map((x, i) => ['u' + 'ABCD'[i], x]));
    G.pass(p.copy, w.ride.read, name(now.ride.read.texs)); G.pass(p.copy, w.air.read, { ...name(now.air.read.texs), uD: now.air.read.texs[2] });
    this.now = w;
  },

  /* Where the Sun stands. Warmth follows it about a month late. */
  light(dt) {
    const gap = M.mod(this.month - this.shown + 6, 12) - 6; this.shown = M.mod(this.shown + gap * (1 - Math.exp(-dt * 4)), 12);
    const a = TAU * (this.shown / 12 + 10 / 365);
    this.sunLat = -23.44 * DEG * Math.cos(a);
    this.season = -Math.cos(a - TAU / 12);
  },

  /* How many steps ago sheet i of the cloud detail was renewed. */
  ageOf(i) { return (this.steps + (i & 1) * LIVES[i] / 2) % LIVES[i]; },

  /* One step of the weather. */
  weather() {
    const { G, p, now: w } = this, dt = DT * w.pace, common = { uMaps: this.maps, uNoise: this.noise, uDt: dt, uH: Math.PI / w.h }, a = w.air.read.texs, m = w.mid.texs;
    const at = new Float32Array(16), k = new Float32Array(4);
    this.stirs.forEach((s, i) => { at.set([...s.at, s.size], i * 4); k[i] = s.k; });
    Object.assign(common, { uStir: at, uStirK: k });
    G.pass(p.wind, w.mid, { ...common, uA: a[0], uB: a[1], uF: 2 * TAU * this.spin });
    G.pass(p.water, w.air.write, { ...common, uA: m[0], uB: m[1], uC: a[2], uSeason: this.season, uHurry: this.hurry });
    w.air.swap();
    this.steps += w.pace;
    const keep = LIVES.map((_, i) => {
      if (this.ageOf(i) >= w.pace) return 1;
      this.off[i] = [this.rand(), this.rand(), this.rand()]; return 0; });
    const A = w.air.read.texs, D = w.ride.read.texs;
    G.pass(p.ride, w.ride.write, { uA: A[0], uB: A[1], uD0: D[0], uD1: D[1], uD2: D[2], uD3: D[3], uDt: dt, uKeep: keep });
    w.ride.swap();
  },

  step(dt, { time, z, q, calm }) {
    this.use(q ? this.fine : this.coarse);
    this.light(dt);
    this.hurry = 1 + (this.hurry - 1) * Math.exp(-dt / 5);
    this.turn -= dt * .0105 * this.spin * (1 - smooth(0, .05, z)) * (calm ? .3 : 1);
    this.stirs = this.stirs.filter(s => (s.age += dt) < s.life);
    for (const s of this.stirs) s.k = s.power * smooth(0, .3, s.age) * smooth(s.life, s.life * .6, s.age);
    const len = DT * this.now.pace, slow = this.stirs.length ? 1.3 : 4;   // the closer, the slower
    this.clock = Math.min(this.clock + dt / (DAY * lerp(1, slow, smooth(0, .6, z))), len * 2.2);
    while (this.clock >= len) { this.clock -= len; this.weather(); }
    this.collect();
    if (!this.fence && time > this.nextSurvey) { this.nextSurvey = time + 1; this.survey(); }
    this.follow(dt);
  },

  /* Count the storms and the snow about once a second, reading the numbers back without making the graphics card wait. */
  survey() {
    const { G, small } = this, gl = G.gl, a = this.now.air.read.texs;
    G.pass(this.p.survey, small, { uB: a[1], uC: a[2], uMaps: this.maps, uH: Math.PI / 100 });
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, this.pixels.byteLength, gl.STREAM_READ); gl.readPixels(0, 0, small.w, small.h, gl.RGBA, gl.FLOAT, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
  },
  collect() {
    const gl = this.G.gl, d = this.pixels, w = 128, h = 64;
    if (!this.fence || gl.clientWaitSync(this.fence, 0, 0) === gl.TIMEOUT_EXPIRED) return;
    gl.deleteSync(this.fence); this.fence = null;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, d); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    let land = 0, white = 0; this.storms = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, lat = (y + .5) / h * 180 - 90, area = Math.cos(lat * DEG), v = d[i];
      land += area * d[i + 1]; white += area * d[i + 1] * smooth(.3, .7, d[i + 2]);
      if (v < 5 || Math.abs(lat) < 15 || Math.abs(lat) > 78) continue;
      let top = true; const rx = Math.min(12, Math.round(3 / area));
      for (let b = -3; b <= 3 && top; b++) for (let a = -rx; a <= rx; a++) if ((a || b) && d[(clamp(y + b, 0, h - 1) * w + M.mod(x + a, w)) * 4] >= v) { top = false; break; }
      if (top) this.storms.push({ at: place(lat, (x + .5) / w * 360 - 180), v, lat });
    }
    this.snowy = white / Math.max(land, 1e-6);
  },
  async settle() { while (this.fence) { await SFS.breathe(); this.collect(); } },

  /* Keep the label on the strongest northern storm that faces us in daylight. */
  follow(dt) {
    if (!this.eye) return;
    const m = this.mark, toUs = M.norm(this.eye), shows = (at, least) => M.dot(at, toUs) > least && M.dot(at, this.sun) > 0;
    if (m.a < .02) { const [top] = this.storms.filter(s => s.lat > 25 && shows(s.at, .5)).sort((a, b) => b.v - a.v); if (top) m.at = top.at; }
    const now = this.storms.find(s => M.dot(s.at, m.at) > .985), on = now && shows(m.at, .4);
    if (on) m.at = M.norm(M.add(m.at, M.scale(M.sub(now.at, m.at), 1 - Math.exp(-dt * 1.5))));
    m.a = clamp(m.a + (on ? dt : -dt * 2));
  },

  /* Set a patch of air turning, warm its heart and moisten it all round. The model does the rest. */
  stir(at, size, power, life) {
    if (this.stirs.length > 3) this.stirs.shift();
    this.stirs.push({ at, size, power, life, age: 0, k: 0 });
  },
  /* The showpiece: a great winter storm over the ocean in the middle of the picture. */
  cue() { this.stir(place(40, HOME + 4 + (this.turn + this.orbit.yaw) / DEG), .12, 9, 5); SFS.sound('whoosh', { v: .5, x: 0 }); },

  pointer(e) {
    if (e.type !== 'tap') return false;
    const c = this.camera(this.zoom, e.aspect), x = e.x * c.half * e.aspect, y = (e.y - c.lift) * c.half;
    const d = M.norm(M.add(c.fwd, M.add(M.scale(c.right, x), M.scale(c.up, y)))), b = M.dot(c.eye, d), h = b * b - M.dot(c.eye, c.eye) + 1;
    if (h < 0 || b > 0) return false;
    this.stir(M.norm(M.add(c.eye, M.scale(d, -b - Math.sqrt(h)))), lerp(.085, .05, smooth(0, .5, this.zoom)), 10, 3.5);
    SFS.sound('whoosh', { v: .6, x: e.x });
    return true;
  },

  labels(view) {
    const { at, a } = this.mark; if (a < .02 || Math.abs(view.z) > .25) return [];
    const c = this.camera(view.z, view.aspect), p = M.project(c.VP, at);
    const fade = a * smooth(.25, .1, Math.abs(view.z)) * smooth(0, .1, M.dot(at, c.sun)) * smooth(.3, .4, M.dot(at, M.norm(c.eye)));
    return fade < .02 ? [] : [{ x: p.x, y: p.y, text: this.season < -.3 ? 'winter storm' : 'storm', a: fade }];
  },
  readout() {
    if (!this.snowy) return '';
    return Math.floor(this.age / 9) % 2 ? `Snow on ${Math.round(this.snowy * 100)}% of the land` : this.storms.length ? `${this.storms.length} storms turning right now` : 'No storms: nothing turns the wind';
  },

  /* Up to z = 0 the camera circles the globe. From there it swings over a range of
   * snowy mountains, comes down and tips up to see the horizon. */
  camera(z, aspect) {
    const o = this.orbit, half = Math.tan(FOV / 2), zoom = this.span ** z, w = smooth(0, .38, z);
    const far = Math.hypot(1, 1 / ((aspect < 1 ? .94 : .86) * half * Math.min(1, aspect)));   // the globe just fills the frame
    const near = smooth(-.35, .1, z), sunLon = HOME * DEG + this.turn - 55 * DEG;
    let lon = HOME * DEG + this.turn + o.yaw, lat = o.pitch, dist = near + (far - near) / zoom, at = [0, 0, 0], up = [0, 1, 0];
    if (z <= 0 || !this.focus) this.choose(lon, sunLon);

    const { p: f, lon: fLon, yaw, pitch } = this.focus, east = M.norm([f[2], 0, -f[0]]), north = M.cross(f, east);
    if (w > 0) {
      const heading = clamp(o.yaw - yaw, -1.5, 1.5) - .5, tilt = clamp(.95 - (o.pitch - pitch) * .5, .5, 1.15) * smooth(.06, .5, z), reach = (far - 1) / zoom;
      const ahead = M.add(M.scale(north, Math.cos(heading)), M.scale(east, Math.sin(heading)));
      const eye = M.add(f, M.add(M.scale(f, reach * Math.cos(tilt)), M.scale(ahead, -reach * Math.sin(tilt)))), d = Math.hypot(...eye);
      lon = lerp(lon, fLon + halfTurn(Math.atan2(eye[0], eye[2]) - fLon), w); lat = lerp(lat, Math.asin(eye[1] / d), w); dist = lerp(dist, d, w);
      at = M.scale(f, w); up = M.add(M.scale(up, 1 - w), M.scale(ahead, w));
    }
    const eye = M.scale(place(lat / DEG, lon / DEG), dist), V = M.lookAt(eye, at, up), P = M.perspective(FOV, aspect, .01, 100);
    const lift = (aspect < 1 ? .14 : .03) * (1 - smooth(.05, .35, Math.abs(z)));   // leaves room for the caption
    P[9] = -lift;

    // The Sun keeps its place in space, but comes to stand 8 degrees below the horizon of the place we dive at.
    const c = Math.cos(this.sunLat), hour = Math.acos(clamp((Math.sin(-8 * DEG) - f[1] * Math.sin(this.sunLat)) / (c * Math.hypot(f[0], f[2])), -1, 1));
    const sun = place(this.sunLat / DEG, (sunLon + halfTurn(fLon - hour - sunLon) * w) / DEG);
    return { eye, VP: M.mul(P, V), right: [V[0], V[4], V[8]], up: [V[1], V[5], V[9]], fwd: [-V[2], -V[6], -V[10]], half, aspect, lift, sun, f, east, north };
  },

  /* Dive at the snowy range that is nearest to dusk. */
  choose(lon, sunLon) {
    const aim = place(this.season > .3 ? -47 : 47, sunLon / DEG + 108), p = RANGES.reduce((a, b) => M.dot(b, aim) > M.dot(a, aim) ? b : a);
    this.focus = { p, lon: lon + halfTurn(Math.atan2(p[0], p[2]) - lon), yaw: this.orbit.yaw, pitch: this.orbit.pitch };
  },

  render(view) {
    const { G, p } = this, { z, q, w, h, aspect, target } = view, c = this.camera(z, aspect), deep = smooth(0, .5, z), wide = c.half * aspect;
    this.zoom = z; this.eye = c.eye; this.sun = c.sun;
    const scale = [.55, .62, 1][q], lw = Math.round(w * scale), lh = Math.round(h * scale);
    if (!this.sheet || this.sheet.w !== lw || this.sheet.h !== lh) { if (this.sheet) this.sheet.dispose(); this.sheet = G.target(lw, lh, {}); }
    const [uA, uB, uC] = this.now.air.read.texs, [uD0, uD1, uD2, uD3] = this.now.ride.read.texs;
    const cam = { uEye: c.eye, uFwd: c.fwd, uRt: M.scale(c.right, wide), uUp: M.scale(c.up, c.half), uShift: [0, c.lift], uVP: c.VP, uPix: 2 * c.half / h };
    G.pass(p.lay, this.sheet, {
      ...cam, uPix: 2 * c.half / Math.sqrt(h * lh), uA, uB, uC, uD0, uD1, uD2, uD3, uMaps: this.maps, uNoise: this.noise, uAhead: this.clock, uGrid: [this.now.w, this.now.h],
      uMix: LIVES.map((life, i) => 1 - Math.abs(2 * (this.ageOf(i) + this.clock / DT) / life - 1)), uOff: this.off.flat(),
    });

    // The Moon hangs in the upper right of the opening picture. Once we are down there it lights the clouds from the side.
    const m = M.lookAt(place(24, this.turn / DEG + HOME), [0, 0, 0], [0, 1, 0]), x = (aspect < 1 ? .55 : .66) * wide, y = .7 * c.half;
    const disc = M.norm([0, 4, 8].map(i => m[i] * x + m[i + 1] * y - m[i + 2])), k = smooth(.02, .3, z);
    const side = M.norm(M.add(M.scale(c.f, .42), M.add(M.scale(c.east, .75), M.scale(c.north, .35))));
    const cos = Math.cos(this.turn), sin = Math.sin(this.turn);
    G.pass(p.light, target, {
      ...cam, uL: this.sheet, uColor: this.color, uMaps: this.maps, uB, uNoise: this.noise, uSeason: this.season, uTime: view.time, uSize: [lw, lh],
      uSun: c.sun, uMoonDisc: disc, uMoon: M.norm(M.add(M.scale(disc, 1 - k), M.scale(side, k))), uSky: [cos, 0, sin, 0, 1, 0, -sin, 0, cos],
      uPole: M.scale(place(80.7, -72.7), this.season > 0 ? -1 : 1), uHr: lerp(.0055, .0026, deep), uTall: lerp(.011, .006, deep), uNight: lerp(.25, 1.25, deep),
      uAirSteps: [5, 6, 10][q], uSteps: [0, 5, 9][q], uShade: [2, 2, 4][q], uCurtain: [14, 18, 28][q],
    });
  },
});
})();
