/* Scene 3: a young sun, its disc of gas, dust and ice, and the snow line.
 *
 * WHAT IS SIMULATED
 * Gas. Flow in the plane of the disc on a grid of 512 directions by 192 rings,
 *   the rings evenly spaced in the logarithm of the distance. Every step follows
 *   the flow back to where the gas came from and fetches it from there (cubic
 *   interpolation), then lets the pressure and the pull of the planets change
 *   its speed, then lets the speed change its density. The spiral wakes of the
 *   planets come out of this by themselves.
 * Grains. 49,000 to 229,000 of them, each with its own size, feel the sun, the
 *   planets and the drag of the gas. The drag makes them drift to where the
 *   pressure is highest. That is why the rings are so sharp, here and in the
 *   pictures from the ALMA telescope.
 * Planets and comets. Every planet pulls on every other one, on the gas, on the
 *   grains and on the comets, in fixed steps (leapfrog).
 * Light. For every place on the grid the dust between it and the sun is added
 *   up, so that rings, wakes and planets throw shadows outwards.
 * The snow line. Water freezes at 2.74 times the Earth-Sun distance under a sun
 *   as bright as today's, and that distance goes with the square root of the
 *   brightness. A grain that crosses it inwards loses its ice as vapour, which
 *   the gas carries along; one that crosses outwards freezes. A comet grows a
 *   tail when it comes inside it, and the tail points away from the sun.
 *
 * WHAT IS SIMPLIFIED
 * Scale. The distance drawn is the square root of the real distance, or else the
 *   inner planets would vanish in the glare. Kepler's laws hold in the drawing,
 *   so the outer disc goes round faster than it should, compared with the inner.
 *   The sun and the planets are drawn very much too big, and most planets are too
 *   heavy as well (the third one weighs as much as Jupiter), so that they show.
 * Time. A planet needs thousands of orbits to clear its gap. Here the average
 *   shape of a gap, a few Hill radii wide, is laid down by formula in some ten
 *   seconds, and so are a few extra rings of high pressure that no planet makes
 *   (real discs have such rings; why is still debated). The waves on top of that
 *   are computed, and drawn stronger than they are.
 * Growth. Grains that touch a planet are swept up, and new ones fall in from the
 *   cloud, but how fast the planet gains weight is a formula. The grains do not
 *   push back on the gas, and the gas keeps the temperature it has.
 * Height. The disc is computed flat. Its thickness follows from its temperature.
 * Texture. The silky lines finer than the grid are painted noise, carried round
 *   at the local orbital speed. So are the jets and the cloud around the disc.
 * Comets. Many trial comets are flown ahead of time, and the few that come near
 *   the third planet get their aim corrected so that they hit it. After that
 *   they fly by the same laws as everything else.
 * Water. That comets and other icy bodies from beyond the snow line brought the
 *   Earth its ocean is one leading idea, not settled: much of the water may have
 *   been in the rock that the Earth was made of. Each hit here adds a quarter of
 *   an ocean. Seen close up, the planet always has most of its water, because the
 *   next scene begins there.
 *
 * Units: the third planet's orbit has radius 1 and takes 2 pi; the sun's mass is 1.
 */
(() => {
'use strict';
const M = SFS.math, TAU = Math.PI * 2;

const NPHI = 512, NR = 192;               // the gas grid: directions and rings
const L_IN = Math.log(0.40), L_OUT = Math.log(7.2), DY = (L_OUT - L_IN) / NR;
const GRAIN_W = 512, GRAIN_ROWS = [96, 256, 448]; // grains, one per texel; rows in use at each quality
const MAXP = 8, MAXC = 24, MAXS = 40;     // planets, comets, sparks
const TAIL = 16;                          // pieces in a comet's tail
const H0 = 0.06;                          // thickness of the disc over its radius, at radius 1
const RATE = 0.7;                         // units of time per second: a year in nine seconds
const FIXED = 0.01;                       // step for planets and comets
const THIRD = 2, GIANT = 3;               // places in the list of planets

const COMMON = `
const ivec2 GRID = ivec2(${NPHI}, ${NR});
const float L_IN = ${L_IN.toFixed(6)}, DY = ${DY.toFixed(8)}, DPHI = ${(TAU / NPHI).toFixed(8)}, H0 = ${H0};
float thick(float r){ return H0 * r * sqrt(sqrt(r)); }
// Height of the visible surface over the middle of the disc, where the dust
// above has an optical depth of about one; it sinks away in the gaps and
// towards the outer rim.
float lift(float r, float lnSigma){
  float t = 14. * exp(lnSigma);
  return thick(r) * sqrt(2. * log(1. + t)) * t / (t + 1.6) * (1. - smoothstep(4.4, 6.7, r));
}
vec2 polar(vec2 p){ return vec2(atan(p.y, p.x) / 6.28318530718, (log(max(length(p), 1e-3)) - L_IN) / (DY * float(GRID.y))); }
`;

const PLANETS = `uniform vec4 uPl[${MAXP}];`;

/* ------------------------------------------------------------ simulation */

const GAS_KICK = COMMON + PLANETS + `
uniform sampler2D uGas, uProf, uDust; uniform float uDt;
vec4 at(int i, int j){ return texelFetch(uGas, ivec2(i & (GRID.x - 1), clamp(j, 0, GRID.y - 1)), 0); }
vec4 cubic(vec4 a, vec4 b, vec4 c, vec4 d, float f){
  return b + .5 * f * (c - a + f * (2. * a - 5. * b + 4. * c - d + f * (3. * (b - c) + d - a)));
}
float slope(float a, float b, float c, float d, float f){ return .5 * (c - a + f * (2. * (2. * a - 5. * b + 4. * c - d) + f * 3. * (3. * (b - c) + d - a))); }
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy);
  float r = exp(L_IN + (float(c.y) + .5) * DY), vk = 1. / sqrt(r), om = vk / r;
  vec4 g = at(c.x, c.y);
  // Follow the flow back to where this gas came from, and read its state and
  // the slope of its density there.
  vec2 from = vec2(c) - uDt * vec2((om + g.z / r) / DPHI, g.y / (r * DY));
  ivec2 i = ivec2(floor(from)); vec2 f = from - vec2(i);
  vec4 row[4], along;
  for (int k = 0; k < 4; k++){
    vec4 A = at(i.x - 1, i.y - 1 + k), B = at(i.x, i.y - 1 + k), C = at(i.x + 1, i.y - 1 + k), D = at(i.x + 2, i.y - 1 + k);
    row[k] = cubic(A, B, C, D, f.x); along[k] = slope(A.x, B.x, C.x, D.x, f.x);
  }
  vec4 q = cubic(row[0], row[1], row[2], row[3], f.y);
  float sp = mix(along.y, along.z, f.y) / DPHI, sr = slope(row[0].x, row[1].x, row[2].x, row[3].x, f.y) / DY + 1.5 * om * uDt * sp;
  // pressure, and the pull of the planets
  float cs2 = H0 * H0 / sqrt(r), ph = (float(c.x) + .5) * DPHI;
  vec2 er = vec2(cos(ph), sin(ph)), p = er * r, a = vec2(0.);
  float soft = .36 * thick(r) * thick(r);
  for (int k = 0; k < ${MAXP}; k++){ vec2 d = p - uPl[k].xy; float s = dot(d, d) + soft; a -= uPl[k].z * d / (s * sqrt(s)); }
  float vr = q.y + uDt * ((2. * vk + q.z) * q.z / r - cs2 / r * (sr - .5) + dot(a, er));
  float u = q.z + uDt * (-.5 * vr * vk / r - vr * q.z / r - cs2 / r * sp + dot(a, vec2(-er.y, er.x)));
  // quiet edges, so that waves do not bounce back in
  vec4 pr = texelFetch(uProf, ivec2(c.y, 0), 0);
  float y = (float(c.y) + .5) / float(GRID.y), quiet = uDt * (.06 + 4. * om * (1. - smoothstep(0., .06, y) + smoothstep(.93, 1., y)));
  quiet = min(quiet, 1.);
  float steam = texelFetch(uDust, c, 0).y;
  o = vec4(q.x, clamp(mix(vr, 0., quiet), -.5 * vk, .5 * vk), clamp(mix(u, pr.y, quiet), -.5 * vk, .5 * vk), min((q.w + steam * uDt * 1.2) * exp(-uDt * .8), 4.));
}`;

const GAS_FLOW = COMMON + `
uniform sampler2D uGas, uProf; uniform float uDt; uniform vec4 uPulse;
vec4 at(int i, int j){ return texelFetch(uGas, ivec2(i & (GRID.x - 1), clamp(j, 0, GRID.y - 1)), 0); }
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy);
  float r = exp(L_IN + (float(c.y) + .5) * DY), ph = (float(c.x) + .5) * DPHI;
  vec4 g = at(c.x, c.y), pr = texelFetch(uProf, ivec2(c.y, 0), 0);
  vec4 n = at(c.x, c.y + 1), m = at(c.x, c.y - 1), e = at(c.x + 1, c.y), w = at(c.x - 1, c.y);
  float div = ((n.y - m.y) / (2. * DY) + g.y + (e.z - w.z) / (2. * DPHI)) / r;
  float y = (float(c.y) + .5) / float(GRID.y), om = 1. / (r * sqrt(r));
  float s = g.x - uDt * div + pr.z;
  // a little viscosity, on the waves only and not on the rings
  float up = texelFetch(uProf, ivec2(min(c.y + 1, GRID.y - 1), 0), 0).x, dn = texelFetch(uProf, ivec2(max(c.y - 1, 0), 0), 0).x;
  s += .04 * (n.x - up + m.x - dn + e.x + w.x - 2. * pr.x - 4. * (g.x - pr.x));
  g.yz += .04 * (n.yz + m.yz + e.yz + w.yz - 4. * g.yz);
  s = mix(s, pr.x, min(1., uDt * (.05 + 4. * om * (1. - smoothstep(0., .06, y) + smoothstep(.93, 1., y)))));
  vec2 d = r * vec2(cos(ph), sin(ph)) - uPulse.xy;
  float hit = exp(-dot(d, d) / max(uPulse.z * uPulse.z, 1e-6)) * uPulse.w;
  o = vec4(clamp(s + hit, pr.x - 4., pr.x + 2.5), g.yz, g.w + hit);
  if (!(dot(o, o) < 1e4)) o = vec4(pr.x, 0., pr.y, 0.); // never let a bad number spread
}`;

const GRAINS = COMMON + PLANETS + `
uniform sampler2D uPos, uMore, uGas, uProf, uSurf; uniform float uDt, uSnow, uSeed; uniform float uBite[${MAXP}];
vec4 gasAt(vec2 p){
  vec2 q = polar(p) * vec2(GRID) - .5, f = fract(q); ivec2 i = ivec2(floor(q)), m = ivec2(GRID.x - 1, GRID.y - 1);
  ivec2 a = ivec2(i.x & m.x, clamp(i.y, 0, m.y)), b = ivec2((i.x + 1) & m.x, clamp(i.y + 1, 0, m.y));
  return mix(mix(texelFetch(uGas, a, 0), texelFetch(uGas, ivec2(b.x, a.y), 0), f.x), mix(texelFetch(uGas, ivec2(a.x, b.y), 0), texelFetch(uGas, b, 0), f.x), f.y);
}
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(uPos, c, 0), b = texelFetch(uMore, c, 0);
  float id = float(c.x + c.y * ${GRAIN_W});
  vec3 h = hash31(id * .173 + 1.), luck = hash33(vec3(c, uSeed));
  vec2 p = a.xy + a.zw * uDt * .5, v = a.zw;
  float r = length(p), r3 = r * r * r;
  vec2 acc = -p / r3;
  bool eaten = false;
  for (int k = 0; k < ${MAXP}; k++){
    vec2 d = p - uPl[k].xy; float d2 = dot(d, d), s = d2 + uPl[k].w;
    acc -= uPl[k].z * d / (s * sqrt(s));
    if (uPl[k].z > 0. && d2 < uBite[k] * uBite[k]) eaten = true;
  }
  // Gas drag. Big grains answer slowly, fine ones at once.
  vec4 g = gasAt(p);
  vec2 er = p / r, ep = vec2(-er.y, er.x), wind = er * g.y + ep * (1. / sqrt(r) + g.z);
  float om = 1. / (r * sqrt(r)), stokes = mix(.06, .5, h.x * h.x);
  vec2 kick = acc * uDt;
  v += kick - (1. - exp(-uDt * om / stokes)) * (v + kick * .5 - wind);
  // turbulence: a small random walk
  v += (luck.xy - .5) * .016 * sqrt(uDt * om) / sqrt(r);
  p += v * uDt * .5;
  // ice comes and goes at the snow line
  float edge = uSnow * (1. + (h.y - .5) * .03), icy = step(edge, r), ice = mix(b.x, icy, 1. - exp(-uDt * 9.));
  float puff = max(b.y * exp(-uDt * 1.1), b.x > .5 && ice <= .5 ? 1. : 0.);
  float life = min(b.z + uDt * .8, 1.);
  // A grain that is swept up is replaced by a new one falling in from the cloud.
  if (eaten || !(r > .43 && r < 7.) || luck.z < uDt * .006){
    float y = texelFetch(uProf, ivec2(int(hash12(vec2(id, uSeed)) * float(GRID.y)), 0), 0).w + (luck.x - .5) * .02;
    float ph = luck.y * TAU; r = exp(y); p = r * vec2(cos(ph), sin(ph)); v = vec2(-sin(ph), cos(ph)) / sqrt(r);
    ice = step(uSnow, r); puff = 0.; life = 0.;
  }
  // how brightly the sun lights it here, kept so that drawing it is cheap
  float shine = life * (.22 + textureLod(uSurf, polar(p), 0.).w) * (.3 + 1.6 * h.x * h.x) / (.34 + .8 * pow(r, .75));
  o = vec4(p, v); o1 = vec4(ice, puff, life, shine);
}`;

/* Count the grains (x) and the vapour they have just given off (y) on the grid. */
const COUNT_VS = COMMON + `
uniform sampler2D uPos, uMore; uniform float uSeed, uSmear; uniform int uFirst; flat out vec4 vC;
void main(){
  int i = uFirst + gl_VertexID; ivec2 c = ivec2(i & ${GRAIN_W - 1}, i / ${GRAIN_W});
  vec4 a = texelFetch(uPos, c, 0), b = texelFetch(uMore, c, 0);
  vec2 q = polar(a.xy); q.x = fract(q.x + 1. + (hash12(vec2(float(i), uSeed)) - .5) * uSmear);
  vC = vec4(b.z, b.y, 0., 0.);
  gl_Position = vec4(q * 2. - 1., 0., 1.); gl_PointSize = 1.;
}`;

/* Between counts the old counts fade, spread a little along the orbit and go
 * round with it. */
const CARRY = COMMON + `
uniform sampler2D uDust; uniform float uKeep, uDt;
vec4 at(int i, int j){ return texelFetch(uDust, ivec2(i & (GRID.x - 1), j), 0); }
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy); float r = exp(L_IN + (float(c.y) + .5) * DY);
  float from = float(c.x) - uDt / (r * sqrt(r)) / DPHI; int i = int(floor(from)); float f = from - float(i);
  vec4 n = mix(at(i, c.y), at(i + 1, c.y), f), w = at(i - 2, c.y) + at(i + 3, c.y), m = at(i - 1, c.y) + at(i + 2, c.y);
  o = (n * .4 + m * .19 + w * .11) * uKeep;
}`;

/* How much of the sun reaches each place: add up the dust along the way. */
const SHADE = COMMON + PLANETS + `
uniform sampler2D uGas; uniform vec4 uBody[${MAXP}];
void main(){
  float y = uv.y * float(GRID.y), r = exp(L_IN + y * DY); int i = int(uv.x * float(GRID.x));
  float el = 1.12 * lift(r, texelFetch(uGas, ivec2(i, int(y)), 0).x) / r, sum = 0.;
  const int N = 22;
  float dy = y / float(N);
  for (int k = 0; k < N; k++){
    float yy = (float(k) + .5) * dy, rr = exp(L_IN + yy * DY), hh = thick(rr), z = el * rr / hh;
    sum += 14. * exp(texelFetch(uGas, ivec2(i, int(yy)), 0).x) * exp(-.5 * z * z) / hh * rr * dy * DY;
  }
  float lit = exp(-sum * .045);
  vec2 e = vec2(cos(uv.x * TAU), sin(uv.x * TAU));
  for (int k = 0; k < ${MAXP}; k++){
    float R = uBody[k].x, d = length(uPl[k].xy); if (R <= 0. || d >= r) continue;
    float side = abs(e.x * uPl[k].y - e.y * uPl[k].x) / d, along = dot(e, uPl[k].xy);
    lit *= 1. - .8 * step(0., along) * (1. - smoothstep(R / d * .55, R / d * 1.15, side)) * smoothstep(d, d + R, r) * exp(-(r - d) * .9 / d);
  }
  o = vec4(lit, 0., 0., 1.);
}`;

/* Everything the picture needs to know about the disc, on the polar grid. */
const SURFACE = COMMON + `
uniform sampler2D uGas, uDust, uShade, uProf; uniform float uPer;
vec4 at(int i, int j){ return texelFetch(uGas, ivec2(i & (GRID.x - 1), clamp(j, 0, GRID.y - 1)), 0); }
// density for the eye: the waves are drawn stronger than they are
float seen(int i, int j){ float s0 = texelFetch(uProf, ivec2(clamp(j, 0, GRID.y - 1), 0), 0).x; return s0 + clamp(1.7 * (at(i, j).x - s0), -1.4, .9); }
float top(int i, int j){ return lift(exp(L_IN + (float(j) + .5) * DY), seen(i, j)); }
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy); float r = exp(L_IN + (float(c.y) + .5) * DY);
  vec4 d = vec4(0.);
  for (int k = -2; k <= 2; k++) d += texelFetch(uDust, ivec2((c.x + k * 3) & (GRID.x - 1), c.y), 0) * (k == 0 ? .3 : abs(k) == 1 ? .225 : .125);
  d *= uPer;
  float s = seen(c.x, c.y);
  o = vec4(lift(r, texelFetch(uProf, ivec2(c.y, 0), 0).x) / r, (top(c.x, c.y + 1) - top(c.x, c.y - 1)) / (2. * DY * r), (top(c.x + 1, c.y) - top(c.x - 1, c.y)) / (2. * DPHI * r), texture(uShade, uv).x);
  o1 = vec4(exp(s), d.x, at(c.x, c.y).w + d.y * .3, s - texelFetch(uProf, ivec2(c.y, 0), 0).x);
}`;

/* --------------------------------------------------------------- picture */

const RAY = `
uniform vec3 uEye, uRight, uUp, uFwd; uniform vec2 uTan;
vec3 ray(vec2 p){ p = p * 2. - 1.; return normalize(uFwd + uRight * p.x * uTan.x + uUp * p.y * uTan.y); }
`;

/* The cloud that the sun was born in. The jets have blown two hollows into it,
 * above and below, and the sun lights their walls; the disc keeps the space
 * around its own plane in shadow. Soft enough to draw small. */
const COCOON = RAY + `
uniform sampler2D uNoise; uniform float uTime, uSteps, uSun, uFar;
void main(){
  vec3 d = ray(uv), e = uEye;
  // far behind it all, what is left of the nebula
  vec2 s = d.xz / (1.35 - d.y);
  float a = texture(uNoise, s * .35 + .1).x, b = texture(uNoise, s * .8 + a * .3 + .6).w, c = texture(uNoise, s * .5 + vec2(.4, b * .25)).x;
  vec3 col = NIGHT * (.8 + 1.1 * b);
  col += HYDROGEN * .032 * pow(sat(a * 1.5 - .35), 2.) * b + OXYGEN * .026 * pow(sat(c * 1.7 - .5), 2.);
  const float R = 40.;
  float B = dot(e, d), D = B * B - dot(e, e) + R * R, T = 1.;
  vec3 sum = vec3(0.);
  if (D > 0.){
    float t0 = max(-B - sqrt(D), 0.), dt = (max(-B + sqrt(D), 0.) - t0) / uSteps;
    for (float k = .5; k < uSteps; k++){
      vec3 p = e + d * (t0 + k * dt); float r = length(p), q = length(p.xz), y = abs(p.y), an = atan(p.z, p.x) / TAU;
      float hollow = 1.4 + 1.25 * pow(y, .76), side = q / hollow;
      float thread = textureLod(uNoise, vec2(an * 3., side * .30 + y * .010 - uTime * .004), 1.).x, wisp = textureLod(uNoise, vec2(an * 7. + .3, y * .030 + side * .1), 1.).w;
      side += (thread - .5) * .9;
      float skin = smoothstep(.55, 1.05, side) * exp(-max(side - 1., 0.) * 1.7), rim = 1. - smoothstep(R * .4, R * .95, r);
      float light = uSun / (1. + r * r * .010) * smoothstep(.03, .5, y / (q + .5)) * rim;
      vec3 tint = mix(vec3(1., .52, .20), mix(vec3(.75, .10, .10), OXYGEN * .55, smoothstep(.38, .62, wisp)), smoothstep(3., 17., r));
      sum += T * dt * skin * light * (.06 + 9. * thread * thread * thread * wisp) * tint * .058 * uFar;
      T *= exp(-dt * .022 * rim * smoothstep(.8, 1.5, side) * (.3 + 1.4 * wisp));
    }
  }
  o = vec4(col * T + sum + NIGHT * (1. - T) * .8, T);
}`;

const DISC = COMMON + RAY + `
uniform sampler2D uHaze, uNoise, uSurf, uMat; uniform float uTime, uSnow, uSun, uPix, uSteps, uFine, uGlare, uFar;
const float PER = 7.;
// height of a typical ring, for finding the surface quickly
float about(float r){ return 1.72 * thick(r) * (1. - smoothstep(4.4, 6.7, r)); }
/* Fine texture below the size of the grid: noise carried round at the local
 * orbital speed. Two copies fade in and out so that it never winds up.
 * Returns the value and its slopes across and along the orbit. */
vec3 silk(float ly, float ph, float om, vec2 tiles, float lod){
  vec3 s = vec3(0.);
  for (int k = 0; k < 2; k++){
    float c = uTime / PER + .5 * float(k), n = floor(c), f = c - n - .5, sweep = om * f * PER / TAU;
    vec4 t = textureLod(uNoise, vec2((ph - sweep) * tiles.x, ly * tiles.y) + hash21(n + float(k) * 37. + tiles.y), lod);
    s += (1. - 2. * abs(f)) * vec3(t.x - .5, t.z * tiles.y + t.y * tiles.x * 1.5 * sweep, t.y * tiles.x / TAU);
  }
  return s;
}
void main(){
  vec3 ro = uEye, rd = ray(uv);
  vec4 haze = texture(uHaze, uv);
  float tDisc = 1e9;
  // ---- the disc surface
  float t = ro.y > .7 ? (.7 - ro.y) / min(rd.y, -1e-4) : 0.;
  float level = length(rd.xz), r = 0., gap = 1., cosv = max(-rd.y, 0.) + .15 * level + .02; vec3 p;
  for (float k = 0.; k < uSteps; k++){
    p = ro + rd * t; r = length(p.xz); gap = p.y - about(r);
    if (abs(gap) < .002 * t || t > 90.) break;
    t += gap / cosv;
  }
  float A = 0.; vec3 disc = vec3(0.);
  if (rd.y < .12 && r < 7.2 && abs(gap) < .02 + .004 * t){
    vec2 pc; vec4 s; cosv = max(-rd.y, .12);
    // Settle onto the rings. The waves only bend the light: the ray would slip
    // on their steep fronts. Seen from low down it would slip on the rings too,
    // so there the surface is the typical one and the rings are only shading.
    float relief = smoothstep(.12, .40, -rd.y);
    for (int k = 0; k < 2; k++){
      p = ro + rd * t; r = max(length(p.xz), 1e-3); pc = polar(p.xz); s = texture(uSurf, pc);
      t += (p.y - mix(about(r), s.x * r, relief)) / (cosv + .5 * level);
    }
    vec4 m = texture(uMat, pc);
    float ly = log(r), om = 1. / (r * sqrt(r)), tilt = dot(p.xz, rd.xz) / (r * level + 1e-4);
    // how much of the disc one pixel covers, measured across the rings
    float px = 1.5 * uPix * t / r * sqrt(1. - tilt * tilt + tilt * tilt / (cosv * cosv));
    vec3 f1 = silk(ly, pc.x, om, vec2(3., 5.), max(0., log2(px * 256. * 3.6)));
    float lod2 = log2(px * 256. * 16.), k2 = 1. - smoothstep(uFine - 1., uFine, lod2);
    vec3 f2 = k2 > 0. ? k2 * silk(ly, pc.x, om, vec2(9., 31.), max(0., lod2)) : vec3(0.);
    // grooves: rings too fine for the grid
    vec4 g1 = textureLod(uNoise, vec2(.13, ly * 2.7), max(0., log2(px * 256. * 2.7)));
    float fine = f1.x * 1.1 + f2.x * .7 + (g1.x - .5) * 2.1;
    // the thin sheet of bigger grains at mid-height, seen through the haze
    vec3 pm = ro - rd * ro.y / min(rd.y, -.05); vec4 mm = texture(uMat, polar(pm.xz));
    float thin = exp(-m.x * 1.1), grains = 1. - exp(-mm.y * .55);
    float alpha = 1. - exp(-m.x * exp(1.1 * fine) * 9. / cosv);
    alpha *= smoothstep(.24, .52, r) * (1. - smoothstep(5.7, 6.7, r + sat(fine + .5) * .6));
    // the crest of the far side fades out instead of ending in steps
    alpha *= smoothstep(.01, .09, -rd.y + (about(r + .05) - about(r - .05)) * 10. * tilt * level);
    // light rakes across from the middle: slopes that face the sun catch it
    float sr = s.y + f1.y * .010 + f2.y * .0035 + (g1.z * 2.7) * .022, sp = s.z + f1.z * .02 + f2.z * .006;
    float facing = sr - s.x + .28 / (r + .2);
    float face = pow(clamp(mix(.30, .22, smoothstep(1.8, 3., r)) + facing * 1.05, 0., 1.7), 1.6), lit = s.w;
    float power = uSun / (.34 + .8 * pow(r, .75));
    // dry rock inside the snow line, ice outside it
    // (judged at mid-height, where the grains are)
    float w = max(.009, px * .8), x = (log(length(pm.xz)) - log(uSnow) + f1.x * .03) / w;
    float ice = smoothstep(-1., 1., x);
    vec3 dry = mix(vec3(1., .60, .27), vec3(.92, .33, .20), smoothstep(.6, 1.7, r)), wet = mix(vec3(.74, .98, 1.), vec3(.26, .72, .79), smoothstep(1.7, 4.8, r));
    vec3 alb = mix(dry, wet, ice) * exp(1.9 * fine + 1.4 * m.w);
    vec3 sunlight = mix(vec3(1., .88, .70), vec3(.80, .97, 1.), ice) * power * face * mix(.04, 1., lit) * mix(1.15, 3., ice);
    vec3 sky = mix(vec3(.13, .040, .020), vec3(.002, .036, .052), ice) * power * (.2 + .8 * lit);
    disc = alb * (sunlight + sky);
    vec3 core = mix(vec3(1., .42, .13), vec3(.50, .96, 1.), ice);
    disc += core * grains * grains * thin * power * (.25 + .75 * lit) * mix(.55, 1.5, ice) * exp(1.4 * fine);
    disc += vec3(1., .30, .075) * .45 * uSun * exp(-(r - .4) * 1.9);
    // the snow line itself
    disc += mix(OXYGEN, vec3(.85, 1., 1.), .75) * power * exp(-x * x * .55) * (.8 + 2.4 * lit) * (.8 + fine);
    disc += (OXYGEN * .5 + vec3(.25, .4, .42)) * m.z * power * .35;
    A = alpha; tDisc = t;
    if (A < .02) tDisc = 1e9;
  }
  vec3 col = haze.rgb;
  if (A < .97) col += haze.a * starfield(rd, 1.) * .5;
  // ---- polar jets, where this ray comes closest to the axis of the disc
  float tj = -(ro.x * rd.x + ro.z * rd.z) / max(level * level, 1e-3); vec3 pj = ro + rd * tj, jets = vec3(0.);
  float ay = abs(pj.y), w = .016 + .010 * ay, wide = .06 + .10 * ay, off = dot(pj.xz, pj.xz);
  if (tj > 0. && off < wide * wide * 5.){
    float knot = textureLod(uNoise, vec2(.37, (ay - uTime * 1.8) * .07), 1.).x, veil = textureLod(uNoise, vec2(sqrt(off) * .25, (ay - uTime * .7) * .05), 1.).w;
    jets = exp(-off / (w * w)) * (.15 + 3. * pow(sat(knot * 1.8 - .5), 2.)) / (.5 + ay) * .5 * mix(vec3(1., .75, .5), OXYGEN + .1, smoothstep(.8, 5., ay));
    jets += exp(-off / (wide * wide)) * .035 * veil / (.4 + .5 * ay) * mix(vec3(1., .45, .22), HYDROGEN + .03, smoothstep(.4, 3., ay));
    jets *= smoothstep(.1, .5, ay) * exp(-ay * .16);
  }
  // the lower jet lies behind the disc, the upper one before it
  col = mix(col + (pj.y < 0. ? jets : vec3(0.)), disc, A) + (pj.y < 0. ? vec3(0.) : jets);
  // ---- the sun, and its light in the thin air above the disc
  float b = -dot(ro, rd); vec3 near = ro + rd * b;
  if (b > 0.){
    const float RS = .15;
    float g = dot(near, near) / (RS * RS);
    col += vec3(1., .60, .27) * uSun * (2.4 / pow(1. + g * .9, 1.6) + .05 / (1. + g * .06) + .006 / (1. + g * .006) + uFar * uFar * .10 / (1. + g * .004));
    if (g < 1.3){
      float face = sqrt(sat(1. - g * .8)), boil = textureLod(uNoise, near.xy * 3. + uTime * .02, 0.).x;
      col += mix(vec3(1., .42, .10), vec3(1., .80, .48), face) * uSun * (b < tDisc ? 1. : 1. - A) * uGlare * (1. + 3.4 * face * (.5 + boil)) * (1. - smoothstep(.75, 1.12, sqrt(g)));
    }
  }
  o = vec4(min(col, 200.), 1.);
}`;

/* Every grain is a short soft stroke along its own path: one thin triangle. */
const STROKE_VS = COMMON + `
uniform sampler2D uPos, uMore; uniform mat4 uVP; uniform float uAmp, uLen, uWide; uniform vec2 uRes; out vec3 vC; out vec2 vP;
const vec2 CORNER[3] = vec2[3](vec2(-1, 0), vec2(1, -1), vec2(1, 1));
void main(){
  int i = gl_VertexID / 3; ivec2 c = ivec2(i & ${GRAIN_W - 1}, i / ${GRAIN_W}); vP = CORNER[gl_VertexID % 3];
  vec4 a = texelFetch(uPos, c, 0), b = texelFetch(uMore, c, 0); vec3 h = hash31(float(i) * .173 + 1.);
  float r = length(a.xy), y = thick(r) * (h.y - .35) * 1.6;
  vec2 go = a.zw * r * uLen * (.5 + h.z);
  vec4 A = uVP * vec4(a.x - go.x, y, a.y - go.y, 1.), B = uVP * vec4(a.x + go.x, y, a.y + go.y, 1.);
  if (min(A.w, B.w) < .01){ gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 along = (B.xy / B.w - A.xy / A.w) * uRes; along /= max(length(along), 1e-4);
  gl_Position = vP.x < 0. ? A : B;
  gl_Position.xy += vec2(-along.y, along.x) * vP.y * uWide / uRes * 2. * gl_Position.w;
  vec3 dry = mix(vec3(1., .60, .26), vec3(.95, .34, .19), sat((r - .7) * 1.1)), wet = mix(vec3(.62, .97, 1.), OXYGEN + vec3(.08, .12, .14), h.z * .8);
  vC = uAmp * b.w * (mix(dry, wet, b.x) + vec3(.75, 1., 1.) * b.y * 5.);
}`;
const STROKE_FS = `in vec3 vC; in vec2 vP; void main(){ float w = .5 + .5 * vP.x, y = vP.y / max(w, .05); o = vec4(vC * w * (1. - w) * 6. * max(1. - y * y, 0.), 0.); }`;

const BALL_VS = `
uniform mat4 uVP; uniform vec3 uRight, uUp, uFwd, uEye; uniform vec4 uPl[${MAXP}], uBody[${MAXP}];
out vec2 vP; flat out int vK; flat out vec4 vBody; flat out vec3 vAt;
void main(){
  int k = gl_InstanceID; vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  vec3 at = vec3(uPl[k].x, 0., uPl[k].y); float R = uBody[k].x;
  vP = q * 2.; vK = k; vBody = uBody[k]; vAt = at;
  gl_Position = R > 0. ? uVP * vec4(at + (uRight * q.x + uUp * q.y) * R * 2., 1.) : vec4(2., 2., 2., 1.);
}`;
const BALL_FS = `
in vec2 vP; flat in int vK; flat in vec4 vBody; flat in vec3 vAt;
uniform vec3 uRight, uUp, uFwd, uEye; uniform mat4 uVP; uniform float uTime, uSun, uWater;
void main(){
  // hidden behind the sun?
  vec3 at = vAt + (uRight * vP.x + uUp * vP.y) * vBody.x, look = normalize(at - uEye); float b = -dot(uEye, look); vec3 near = uEye + look * b;
  if (dot(near, near) < .0225 && b < length(at - uEye)) discard;
  float d2 = dot(vP, vP), R = vBody.x, kind = vBody.z, hot = vBody.w, aa = fwidth(vP.x) * 1.2;
  float edge = 1. - smoothstep(1. - aa, 1. + aa, sqrt(d2));
  vec3 n = uRight * vP.x + uUp * vP.y - uFwd * sqrt(max(1. - d2, 0.));
  vec3 L = normalize(-vAt), V = -uFwd;
  float nl = dot(n, L), day = smoothstep(-.3, .85, nl); // a big young sun near by, so a soft edge to the night
  float power = uSun * 2.3 / (.25 + length(vAt.xz));
  float turn = uTime * .35 + kind; vec3 s = n; s.xz *= rot(turn);
  vec3 alb, limb;
  float f = fbm(s * 2.6 + kind * 7., 5);
  if (kind < .5){ // rock
    alb = mix(vec3(.10, .06, .045), vec3(.48, .33, .23), f * f * 1.6); limb = vec3(.30, .14, .07);
  } else if (kind < 1.5){ // the third planet: rock, then water
    float land = smoothstep(.50, .56, fbm(s * 1.9 + 3.1, 5) + .10 * (1. - uWater));
    vec3 rock = mix(vec3(.13, .10, .09), vec3(.42, .33, .27), f);
    float w = fbm(s * vec3(2.2, 4.2, 2.2) + 1.6 * fbm(s * 2.2 + uTime * .02, 3), 5);
    float cloud = smoothstep(.50, .72, w);
    vec3 sea = vec3(.012, .085, .24) + vec3(.0, .05, .06) * f;
    float wet = smoothstep(f - .15, f + .15, uWater * 1.3 - .15);
    alb = mix(rock, mix(sea, mix(vec3(.16, .15, .09), rock, .4), land * .75), wet);
    float glint = pow(max(dot(reflect(-L, n), V), 0.), 40.) * wet * (1. - land);
    alb += glint * .6;
    alb = mix(alb, vec3(.92, .96, 1.), cloud * smoothstep(.1, .8, uWater) * .92);
    limb = mix(vec3(.10, .07, .05), vec3(.10, .42, .85), uWater);
  } else if (kind < 2.5){ // gas giant
    float b = s.y * 7. + (fbm(s * vec3(3., 9., 3.), 4) - .5) * 2.6;
    alb = mix(vec3(.86, .66, .44), vec3(.55, .26, .17), smoothstep(-.4, .9, sin(b) + .5 * sin(b * 2.3 + 1.))); alb = mix(alb, vec3(.95, .88, .75), smoothstep(.6, 1., sin(b * .7 + 2.)) * .7);
    limb = vec3(.75, .45, .25);
  } else { // ice giant
    alb = mix(vec3(.30, .62, .68), vec3(.62, .86, .88), fbm(s * vec3(1.5, 8., 1.5), 4)); limb = vec3(.2, .6, .7);
  }
  float fr = pow(1. - max(dot(n, V), 0.), 3.);
  vec3 bounce = mix(vec3(1., .55, .25), vec3(.3, .8, .9), smoothstep(1.4, 2., length(vAt.xz))) * (.5 - .5 * n.y);
  vec3 c = alb * power * (day * 1.7 + bounce * .10 + .012) + limb * power * fr * smoothstep(-.35, .5, nl) * .9;
  c += limb * .05 * fr;
  c = mix(c, vec3(1., .33, .08) * (1.2 + 3. * f), hot);
  // air just outside the edge
  float out_ = sqrt(d2) - 1., air = exp(-max(out_, 0.) * (kind == 1. ? 9. : 6.)) * smoothstep(-.5, .7, dot(normalize(n + 1e-4), L)) * (1. - edge);
  vec3 halo = limb * power * air * .55 * (1. - smoothstep(1.2, 1.9, sqrt(d2))) + vec3(1., .4, .12) * hot * exp(-out_ * 2.) * (1. - edge) * (1. - smoothstep(1.1, 1.9, sqrt(d2)));
  o = vec4(c * edge + halo, edge);
  vec4 z = uVP * vec4(vAt + n * R, 1.); gl_FragDepth = edge > .5 ? clamp(z.z / z.w * .5 + .5, 0., 1.) : 1.;
}`;

/* Now and then a flat face of an icy grain catches the sun. */
const GLINT_VS = COMMON + `
uniform sampler2D uPos, uMore; uniform mat4 uVP; uniform float uSun, uTime, uPt; out vec3 vC;
void main(){
  int i = gl_VertexID * 5; ivec2 c = ivec2(i & ${GRAIN_W - 1}, i / ${GRAIN_W});
  vec4 a = texelFetch(uPos, c, 0), b = texelFetch(uMore, c, 0); vec3 h = hash31(float(i) * .173 + 1.);
  float r = max(length(a.xy), .3), turn = pow(.5 + .5 * sin(uTime * (1.5 + 5. * h.z) + h.x * 40.), 60.);
  gl_Position = uVP * vec4(a.x, thick(r) * (h.y - .1) * 1.5, a.y, 1.);
  gl_PointSize = clamp(uPt * (.8 + 1.2 * h.z * h.z), 1.5, 24.);
  vC = mix(vec3(1., .72, .40) * .12, mix(vec3(.75, 1., 1.), vec3(1., .95, .85), h.x), b.x) * turn * b.w * uSun * (.15 + 1.6 * h.y * h.y * h.y) * 6. * (1. - smoothstep(5.4, 6.2, r));
  if (turn < .02) gl_Position = vec4(2., 2., 2., 1.);
}`;
const GLINT_FS = `in vec3 vC; void main(){ vec2 p = gl_PointCoord * 2. - 1.; float d = dot(p, p); o = vec4(vC * exp(-d * 4.) * (1. - smoothstep(.7, 1., d)), 0.); }`;

/* Flashes and the heads of comets are soft balls of light (hue.w is 0). A blow
 * also sends a ring out through the disc (hue.w is its age, 0 to 1). */
const SPARK_VS = `
uniform mat4 uVP; uniform vec3 uRight, uUp; uniform vec4 uAt[${MAXS}], uHue[${MAXS}]; out vec2 vP; flat out vec4 vHue;
void main(){
  vec4 a = uAt[gl_InstanceID]; vP = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; vHue = uHue[gl_InstanceID];
  vec3 off = vHue.w > 0. ? vec3(vP.x, 0., vP.y) : uRight * vP.x + uUp * vP.y;
  gl_Position = uVP * vec4(a.xyz + off * a.w, 1.);
}`;
const SPARK_FS = `
in vec2 vP; flat in vec4 vHue;
void main(){
  float d = length(vP), k = vHue.w, x = d - k * .85, ring = exp(-x * x * (x > 0. ? 1400. : 90.)) * (1. - k) * (1. - k);
  float ball = .05 / (.02 + d * d * 2.) * exp(-d * 3.);
  o = vec4(vHue.rgb * (k > 0. ? ring : ball) * (1. - smoothstep(.6, 1., d)), 0.);
}`;

/* Comet tails. Even instances are gas, blown straight away from the sun; odd
 * ones are dust, which lags behind and curves. */
const TAIL_VS = `
uniform mat4 uVP; uniform vec3 uEye; uniform vec4 uCom[${MAXC}], uRun[${MAXC}]; out vec2 vP; flat out vec4 vHue;
void main(){
  int k = gl_InstanceID >> 1; bool dust = (gl_InstanceID & 1) == 1;
  float s = float(gl_VertexID >> 1) / ${TAIL}., side = float(gl_VertexID & 1) * 2. - 1.;
  vec3 head = uCom[k].xyz, away = normalize(head + 1e-5), v = uRun[k].xyz; float r = length(head), act = uCom[k].w, len = act * min(2., 1.7 / sqrt(r));
  vec3 lag = -(v - away * dot(v, away)) / max(r, .4);
  vec3 at, dir;
  if (dust){ float q = s * s; at = head + len * .75 * q * (away + lag * s * 1.3); dir = away + lag * s * 1.9; }
  else { at = head + len * 1.2 * s * away; dir = away; }
  vec3 wide = normalize(cross(dir, at - uEye) + 1e-6);
  at += wide * side * (dust ? .020 + .06 * s * len : .012 + .055 * s * len);
  vP = vec2(s, side); vHue = vec4(dust ? vec3(1., .74, .42) * .75 : (OXYGEN + vec3(.22, .30, .32)) * 1.3, uRun[k].w) * vec4(vec3(act), 1.);
  gl_Position = act > .01 ? uVP * vec4(at, 1.) : vec4(2., 2., 2., 1.);
}`;
const TAIL_FS = `
in vec2 vP; flat in vec4 vHue; uniform sampler2D uNoise; uniform float uTime;
void main(){
  // fine rays, a bright root and a long fade
  float x = vP.x, y = vP.y * vP.y, ray = texture(uNoise, vec2(x * .22 - uTime * .4, vP.y * .55 + vHue.w)).x;
  float f = (1. - x) * exp(-2.4 * x) * (1. - y) * exp(-y * 1.5) * (.2 + 5. * ray * ray * ray) + exp(-x * 11. - y * 5.) * .6;
  o = vec4(vHue.rgb * f, 0.);
}`;

/* ---------------------------------------------------- bodies, on the CPU */

/* The pull of the sun and of the planets on a point. The planets come as x, z,
 * mass, x, z, mass... in an array, from place i on. Softened close by. */
const pull = [0, 0, 0];
function pullAt(x, y, z, bodies, i, count, self = -1) {
  const r2 = x * x + y * y + z * z, k0 = 1 / (r2 * Math.sqrt(r2) + 1e-4);
  let ax = -x * k0, ay = -y * k0, az = -z * k0;
  for (let n = 0; n < count; n++, i += 3) {
    if (n === self) continue;
    const dx = x - bodies[i], dz = z - bodies[i + 1], s = dx * dx + y * y + dz * dz + 0.0025, k = bodies[i + 2] / (s * Math.sqrt(s));
    ax -= k * dx; ay -= k * y; az -= k * dz;
  }
  pull[0] = ax; pull[1] = ay; pull[2] = az;
}

/* One step of a comet: drift, kick, drift. */
function flyOn(c, bodies, i, count, dt) {
  const h = dt / 2; c.x += c.vx * h; c.y += c.vy * h; c.z += c.vz * h;
  pullAt(c.x, c.y, c.z, bodies, i, count);
  c.vx += pull[0] * dt; c.vy += pull[1] * dt; c.vz += pull[2] * dt;
  c.x += c.vx * h; c.y += c.vy * h; c.z += c.vz * h;
}

/* One step of all planets and comets. Comets feel the planets but not the other
 * way round. Returns where the planets were half way. */
function advance(planets, comets, dt) {
  const n = planets.length, mid = new Float64Array(n * 3);
  planets.forEach((p, i) => { p.x += p.vx * dt / 2; p.z += p.vz * dt / 2; mid[i * 3] = p.x; mid[i * 3 + 1] = p.z; mid[i * 3 + 2] = p.mu; });
  planets.forEach((p, i) => {
    pullAt(p.x, 0, p.z, mid, 0, n, i);
    // The disc rounds off a planet's orbit. Each planet is also nudged back to
    // its own ring, or the story would lose its third planet.
    const r = Math.hypot(p.x, p.z), v = 1 / Math.sqrt(r), tx = -p.z / r, tz = p.x / r, drag = 0.08 / r;
    const axis = 1 / Math.max(2 / r - p.vx * p.vx - p.vz * p.vz, 0.05), nudge = M.clamp(0.02 * (p.home - axis), -0.01, 0.01);
    p.vx += dt * (pull[0] + drag * (tx * v - p.vx) + nudge * tx); p.vz += dt * (pull[2] + drag * (tz * v - p.vz) + nudge * tz);
  });
  for (const p of planets) { p.x += p.vx * dt / 2; p.z += p.vz * dt / 2; }
  for (const c of comets) if (c.wait === 0) flyOn(c, mid, 0, n, dt); else if (--c.wait === 0) throwFrom(planets[GIANT], c);
  return mid;
}

/* Start a comet beside the giant planet g with its chosen velocity: out from
 * the sun, along the orbit, and up. */
function throwFrom(g, c) {
  const r = Math.hypot(g.x, g.z), ex = g.x / r, ez = g.z / r, [out, along, up] = c.aim;
  c.vx = ex * out - ez * along; c.vz = ez * out + ex * along; c.vy = up;
  c.x = g.x * 0.93; c.y = 0.05; c.z = g.z * 0.93;
}

/* Choose a shower. Work out where the planets will be, throw many trial comets
 * past them, look which ones come closest to the third planet, and correct the
 * aim of a few until they meet it. The rest of the shower is left to chance.
 * A generator, so that the work can be spread over some frames. */
function* planShower(planets, rnd, hits, others) {
  const N = 1100, count = planets.length, ps = planets.map(p => Object.assign({}, p)), mids = new Float64Array(N * count * 3), giant = [], third = [];
  for (let n = 0; n < N; n++) { mids.set(advance(ps, [], FIXED), n * count * 3); giant.push({ x: ps[GIANT].x, z: ps[GIANT].z }); third.push([ps[THIRD].x, 0, ps[THIRD].z]); }
  const fly = (start, aim, end, stride, look) => {
    const c = { aim }; throwFrom(giant[start - 1], c);
    for (let n = start; n + stride <= end; n += stride) { flyOn(c, mids, (n + (stride >> 1)) * count * 3, count, FIXED * stride); if (look) look(n + stride - 1, c); }
    return c;
  };
  const rg = Math.hypot(planets[GIANT].x, planets[GIANT].z), trials = [];
  for (let i = 0; i < 180; i++) {
    const near = rnd.range(0.3, 1.2); // closest approach to the sun
    const t = { start: 70 + (rnd() * 240 | 0), aim: [-rnd.range(0, 0.3), Math.sqrt(2 * near / (rg * (rg + near))), rnd.gauss() * 0.07], miss: 9, at: N - 1 };
    fly(t.start, t.aim, N, 4, (n, c) => { const e = third[n], d = Math.hypot(c.x - e[0], c.y, c.z - e[2]); if (d < t.miss) { t.miss = d; t.at = n; } });
    trials.push(t); if (i % 12 === 11) yield;
  }
  const order = trials.sort((a, b) => a.miss - b.miss + (a.at - b.at) * 6e-5), aimed = [];
  for (const t of order) if (aimed.length < hits && aimed.every(a => Math.abs(a.at - t.at) > 24)) aimed.push(t);
  for (const t of aimed) for (let pass = 0; pass < 3; pass++, yield) {
    // Newton's method: how does the miss change with each part of the aim?
    const missBy = aim => { const c = fly(t.start, aim, t.at + 1, 1); return M.sub([c.x, c.y, c.z], third[t.at]); }, eps = 1e-3;
    const m = missBy(t.aim), [a, b, c] = [0, 1, 2].map(k => M.scale(M.sub(missBy(t.aim.map((v, i) => i === k ? v + eps : v)), m), 1 / eps));
    const det = M.dot(a, M.cross(b, c)); if (Math.abs(det) < 1e-4) break;
    t.aim = M.sub(t.aim, [M.dot(m, M.cross(b, c)), M.dot(a, M.cross(m, c)), M.dot(a, M.cross(b, m))].map(v => M.clamp(v / det, -0.08, 0.08)));
  }
  return [...aimed, ...order.slice(-others)].map(t => ({ wait: t.start, aim: t.aim, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, act: 0, gone: 0, seed: rnd() }));
}

SFS.scene({
  id: 'disc', order: 3, span: 30, bloom: 0.13,
  orbit: { yaw: 0.6, pitch: 0.50, minPitch: 0.2, maxPitch: 1.42, drift: 0.02 },
  seed: 46,

  sun: 1,          // brightness of the sun, 1 = today's
  flare: 0,        // an outburst on top of that, fading
  heat: 1,         // what the disc feels: the two together, a little late
  water: 0.8,      // how much of an ocean the third planet has, and is getting
  ocean: 0.8,
  z: 0, sim: 0, frame: 0, steps: 0, spare: 0, plan: null, follow: 0, nextShower: 7, nextFlare: 24,

  controls: [
    { type: 'slider', id: 'sun', label: 'How bright the young sun is', min: 0.3, max: 3, step: 0.01, value: 1, format: v => v.toFixed(1) + ' × today', on(v) { SFS.byId.disc.sun = v; } },
    { type: 'button', id: 'comets', label: 'Send in comets', on() { SFS.byId.disc.shower(); } },
  ],

  async init(G) {
    this.G = G; this.rnd = M.rng(this.seed + 2); this.comets = []; this.sparks = []; this.scars = []; this.pulse = [0, 0, 1, 0];
    const scr = (n, b, chunks, outputs = 1) => G.screen('disc ' + n, b, { chunks, outputs }), both = ['common', 'hash'];
    this.P = {
      kick: scr('gas kick', GAS_KICK, ['common']), flow: scr('gas flow', GAS_FLOW, ['common']),
      grains: scr('grains', GRAINS, both, 2), carry: scr('carry', CARRY, ['common']),
      count: G.shader('disc count', COUNT_VS, 'flat in vec4 vC; void main(){ o = vC; }', { chunks: both }),
      shade: scr('shade', SHADE, ['common']), surface: scr('surface', SURFACE, ['common'], 2),
      copy: scr('copy', 'uniform sampler2D uT; void main(){ o = texture(uT, uv); }', ['common']),
      cocoon: scr('cocoon', COCOON, both), disc: scr('picture', DISC, ['common', 'hash', 'stars']),
      stroke: G.shader('disc strokes', STROKE_VS, STROKE_FS, { chunks: both }), glint: G.shader('disc glints', GLINT_VS, GLINT_FS, { chunks: both }),
      ball: G.shader('disc planets', BALL_VS, BALL_FS, { chunks: ['common', 'hash', 'noise'] }),
      spark: G.shader('disc sparks', SPARK_VS, SPARK_FS), tail: G.shader('disc tails', TAIL_VS, TAIL_FS),
    };
    await SFS.breathe();
    this.noise = await this.makeNoise(G);
    this.startPlanets();
    this.prof = new Float32Array(NR * 4);
    this.profTex = G.texture(NR, 1, { fmt: 'rgba32f', filter: 'nearest', data: this.prof });
    this.profile(0);
    const gas = new Float32Array(NPHI * NR * 4);
    for (let j = 0; j < NR; j++) for (let i = 0; i < NPHI; i++) { const k = (j * NPHI + i) * 4; gas[k] = this.prof[j * 4]; gas[k + 2] = this.prof[j * 4 + 1]; }
    const around = { fmt: 'rgba32f', filter: 'nearest', wrap: ['repeat', 'clamp'] };
    this.gas = { read: G.target(NPHI, NR, { ...around, data: gas }), write: G.target(NPHI, NR, around) };
    await SFS.breathe();
    await this.makeGrains(G);
    this.dust = G.pair(NPHI, NR, { ...around, fmt: 'rgba16f' });
    this.shade = G.target(256, 96, { fmt: 'rgba16f', wrap: ['repeat', 'clamp'] });
    this.surf = G.target(NPHI, NR, { fmt: 'rgba16f', wrap: ['repeat', 'clamp'], count: 2 });
    // let the wakes of the first planets grow before anyone looks
    for (let k = 0; k < 120; k++) { this.stepGas(0.03); if (k % 10 === 9) await SFS.breathe(); }
    for (let k = 0; k < 8; k++) this.countGrains(0.01, 2);
    this.paintMaps();
  },

  /* Noise that tiles, with its slopes, so that one lookup is enough to light it. */
  async makeNoise(G) {
    const N = 256, rnd = M.rng(this.seed), data = new Float32Array(N * N * 4), oct = [4, 8, 16, 32, 64];
    const lat = [0, 1].map(() => oct.map(n => Float32Array.from({ length: n * n }, () => rnd() * TAU)));
    const f = t => t * t * t * (t * (t * 6 - 15) + 10);
    const val = (set, x, y) => {
      let s = 0, a = 0.5;
      oct.forEach((n, o) => {
        const X = x * n / N, Y = y * n / N, i = X | 0, j = Y | 0, u = X - i, v = Y - j, g = lat[set][o];
        const k = (p, q) => { const w = g[((j + q) % n) * n + (i + p) % n]; return Math.cos(w) * (u - p) + Math.sin(w) * (v - q); };
        const U = f(u), top = M.lerp(k(0, 0), k(1, 0), U), bot = M.lerp(k(0, 1), k(1, 1), U);
        s += a * M.lerp(top, bot, f(v)); a *= 0.56;
      });
      return M.clamp(0.5 + s * 1.15, 0, 1);
    };
    for (let y = 0; y < N; y++) { for (let x = 0; x < N; x++) { const k = (y * N + x) * 4; data[k] = val(0, x, y); data[k + 3] = val(1, x, y); } if (y % 24 === 23) await SFS.breathe(); }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const k = (y * N + x) * 4, at = (a, b) => data[(((y + b + N) % N) * N + (x + a + N) % N) * 4];
      data[k + 1] = (at(1, 0) - at(-1, 0)) * N / 2; data[k + 2] = (at(0, 1) - at(0, -1)) * N / 2;
    }
    return G.texture(N, N, { fmt: 'rgba16f', wrap: 'repeat', mips: true, data });
  },

  async makeGrains(G) {
    const n = GRAIN_W * GRAIN_ROWS[2], rnd = M.rng(this.seed + 1), a = new Float32Array(n * 4), b = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const r = Math.exp(this.prof[((rnd() * NR) | 0) * 4 + 3] + (rnd() - 0.5) * 0.02), ph = rnd() * TAU, v = 1 / Math.sqrt(r), c = Math.cos(ph), s = Math.sin(ph);
      a[i * 4] = r * c; a[i * 4 + 1] = r * s; a[i * 4 + 2] = -v * s; a[i * 4 + 3] = v * c;
      b[i * 4] = r > 1.655 ? 1 : 0; b[i * 4 + 2] = 1;
      if (i % 40000 === 39999) await SFS.breathe();
    }
    const opt = { fmt: 'rgba32f', filter: 'nearest', count: 2 };
    this.grains = { read: G.target(GRAIN_W, GRAIN_ROWS[2], { ...opt, data: [a, b] }), write: G.target(GRAIN_W, GRAIN_ROWS[2], opt) };
  },

  startPlanets() {
    const mk = (home, ph, full, R, kind) => this.makePlanet(home * Math.cos(ph), home * Math.sin(ph), { full, mu: full * 0.8, R, kind, gap: 1, hot: 0 });
    this.planets = [mk(0.53, 1.0, 3e-4, 0.045, 0), mk(0.74, 4.0, 6e-4, 0.066, 0.2), mk(1, 2.3, 1.1e-3, 0.095, 1), mk(2.28, 5.6, 2.6e-3, 0.17, 2), mk(4.25, 3.1, 9e-4, 0.12, 3)];
  },

  makePlanet(x, z, more) {
    const r = Math.hypot(x, z), v = 1 / Math.sqrt(r);
    return Object.assign({ x, z, vx: -z / r * v, vz: x / r * v, home: r, visitor: false }, more);
  },

  /* The slow, average state of the gas, ring by ring: a smooth disc, some rings
   * of higher pressure, and the gaps of the planets, those that have left
   * included until they fill in. */
  profile(dt) {
    const { prof } = this, makers = [...this.planets, ...this.scars], bumps = [[0.62, 0.5, 0.05], [0.87, 0.5, 0.05], [1.24, 0.45, 0.06], [1.62, 0.65, 0.075], [2.95, 0.75, 0.05], [3.34, 0.7, 0.028], [3.72, 0.9, 0.032], [4.75, 1, 0.032], [5.25, 0.9, 0.028]];
    const cdf = []; let sum = 0;
    for (let j = 0; j < NR; j++) {
      const y = L_IN + (j + 0.5) * DY, r = Math.exp(y);
      let s = -0.6 * y - Math.pow(r / 5.9, 7) - 0.8 * Math.pow(0.40 / r, 4), ring = 0;
      for (const [c, a, w] of bumps) ring += a * Math.exp(-(((y - Math.log(c)) / w) ** 2));
      for (const p of makers) { const rh = Math.cbrt(p.mu / 3), x = (r / Math.hypot(p.x, p.z) - 1) / Math.max(2.1 * rh, 0.11); ring -= p.gap * (0.8 + M.smooth(5e-4, 2.5e-3, p.full)) * Math.exp(-(x ** 4)); }
      s = Math.max(s + ring - 0.35, -7);
      prof[j * 4 + 2] = dt ? s - prof[j * 4] : 0; prof[j * 4] = s;
      sum += Math.exp(Math.max(ring, -2) * 2.4) * (r < 0.5 || r > 5.8 ? 0 : 1); cdf.push(sum);
    }
    for (let j = 0, k = 0; j < NR; j++) {
      const a = Math.max(0, j - 1), b = Math.min(NR - 1, j + 1), r = Math.exp(L_IN + (j + 0.5) * DY), cs2 = H0 * H0 / Math.sqrt(r);
      prof[j * 4 + 1] = cs2 * ((prof[b * 4] - prof[a * 4]) / ((b - a) * DY) - 0.5) * Math.sqrt(r) / 2;
      while (k < NR - 1 && cdf[k] < (j + 0.5) / NR * sum) k++;
      const lo = k ? cdf[k - 1] : 0; prof[j * 4 + 3] = L_IN + (k + ((j + 0.5) / NR * sum - lo) / Math.max(cdf[k] - lo, 1e-9)) * DY;
    }
    this.profTex.update(prof);
  },

  /* Bodies for the shaders, moved on by the part of a step not yet taken. */
  planetUniforms() {
    const uPl = new Float32Array(MAXP * 4), uBody = new Float32Array(MAXP * 4), uBite = new Float32Array(MAXP), t = this.spare;
    this.planets.forEach((p, k) => {
      uPl.set([p.x + p.vx * t, p.z + p.vz * t, p.mu, (p.R * 0.8) ** 2], k * 4);
      uBody.set([p.R * (p.visitor ? 0.45 + 0.55 * p.gap : 1), 0, p.kind, p.hot], k * 4); uBite[k] = p.R * 0.9;
    });
    return { uPl, uBody, uBite };
  },

  stepGas(dt) {
    const { G, P, gas } = this, U = this.planetUniforms();
    this.profile(dt);
    G.pass(P.kick, gas.write, { uGas: gas.read, uProf: this.profTex, uDust: this.dust.read, uDt: dt, uPl: U.uPl });
    G.pass(P.flow, gas.read, { uGas: gas.write, uProf: this.profTex, uDt: dt, uPulse: this.pulse });
    this.pulse[3] = 0;
  },

  stepGrains(dt, q) {
    const { G, P, grains } = this, gl = G.gl, U = this.planetUniforms();
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, GRAIN_W, GRAIN_ROWS[q]);
    G.pass(P.grains, grains.write, { uPos: grains.read.texs[0], uMore: grains.read.texs[1], uGas: this.gas.read, uProf: this.profTex, uSurf: this.surf.texs[0], uDt: dt, uSnow: this.snow(), uSeed: this.frame % 4096, ...U });
    gl.disable(gl.SCISSOR_TEST);
    const t = grains.read; grains.read = grains.write; grains.write = t;
  },

  countGrains(dt, q) {
    const { G, P, grains, dust } = this, n = GRAIN_W * GRAIN_ROWS[q], part = n >> 2;
    G.pass(P.carry, dust.write, { uDust: dust.read, uKeep: 0.86, uDt: dt });
    G.drawIds(P.count, dust.write, { uPos: grains.read.texs[0], uMore: grains.read.texs[1], uSeed: this.frame % 97, uSmear: 0.03, uFirst: part * (this.frame & 3) }, { count: part, state: { blend: 'add' } });
    dust.swap(); this.perGrain = NPHI * NR / n * 0.14 * 4;
  },

  paintMaps() {
    const { G, P } = this, U = this.planetUniforms();
    G.pass(P.shade, this.shade, { uGas: this.gas.read, ...U });
    G.pass(P.surface, this.surf, { uGas: this.gas.read, uDust: this.dust.read, uShade: this.shade, uProf: this.profTex, uPer: this.perGrain });
  },

  /* Where water freezes, in drawn units. The real distance goes with the square
   * root of the brightness and the drawing shows the square root of distance. */
  snow() { return Math.sqrt(2.74) * Math.pow(this.heat, 0.25); },

  flash(at, size, hue, seconds, ring = true) {
    this.sparks.push({ at, size: size * 0.6, hue, seconds, age: 0, ring: false });
    if (ring) this.sparks.push({ at, size, hue, seconds: seconds * 1.4, age: 0, ring });
    this.sparks = this.sparks.slice(MAXC - MAXS);
  },

  shower() {
    if (!this.planets || this.plan) return;
    this.plan = planShower(this.planets, this.rnd, 6, 12); this.planned = this.steps;
    const g = this.planets[GIANT];
    this.flash([g.x, 0.05, g.z], 1.3, [0.5, 0.9, 1], 1.6); this.nextShower = this.rnd.range(38, 55);
    SFS.sound('whoosh', { v: 0.6 });
  },

  /* The plan is ready. Some time has passed since it was begun. */
  launch(comets) {
    for (const c of comets) c.wait = Math.max(1, c.wait - (this.steps - this.planned));
    this.comets = this.comets.filter(c => c.wait === 0).slice(-(MAXC - comets.length)).concat(comets); this.plan = null;
  },

  /* The showpiece: the third planet is dry again, and then the comets come. */
  cue() { this.ocean = 0.04; this.shower(); },

  /* Take a planet out. Its gap stays a while and slowly fills in. */
  retire(p) {
    this.planets.splice(this.planets.indexOf(p), 1); this.scars.push(p);
    this.flash([p.x, 0.02, p.z], 0.8, [1, 0.8, 0.6], 1, false);
  },

  /* Drop a new planet into the disc. */
  drop(x, z) {
    const icy = Math.hypot(x, z) > this.snow(), n = this.visits = (this.visits || 0) + 1;
    const p = this.makePlanet(x, z, { mu: 3e-4, full: icy ? 2.6e-3 : 8e-4, R: icy ? 0.13 : 0.07, kind: icy ? (n % 2 ? 2.3 : 3.2) : 0.3, gap: 0, hot: 1, visitor: true });
    if (this.planets.length >= MAXP) this.retire(this.planets.find(q => q.visitor));
    this.planets.push(p);
    this.pulse = [x, z, 0.16, 0.9]; this.flash([x, 0.02, z], 1.5, [1, 0.72, 0.42], 1.8);
    SFS.sound('thump', { v: 0.7 }); SFS.sound('chime', { v: 0.3, pitch: M.clamp(1 - Math.hypot(x, z) / 7) });
  },

  pointer(e) {
    if (e.type !== 'tap' || !this.planets) return false;
    const c = this.camera({ z: this.z, zoom: Math.pow(this.span, this.z), aspect: e.aspect, yaw: this.orbit.yaw, pitch: this.orbit.pitch }), d = M.norm(M.add(c.uFwd, M.add(M.scale(c.uRight, e.x * c.uTan[0]), M.scale(c.uUp, e.y * c.uTan[1]))));
    // Tapping the sun makes it flare.
    const near = -M.dot(c.uEye, d), miss = Math.hypot(...M.add(c.uEye, M.scale(d, near)));
    if (miss < 0.3) { this.flare = 1; this.flash([0, 0, 0], 2.2, [1, 0.7, 0.35], 1.6); SFS.sound('swell', { v: 0.6 }); return true; }
    if (d[1] > -0.03) return false;
    const t = -c.uEye[1] / d[1]; let x = c.uEye[0] + d[0] * t, z = c.uEye[2] + d[2] * t;
    const r = Math.hypot(x, z), k = M.clamp(r, 0.55, 5.3) / r;
    this.drop(x * k, z * k);
    return true;
  },

  /* Two bodies that touch become one, with a flash. */
  collide() {
    const ps = this.planets;
    for (let i = ps.length - 1; i > 0; i--) {
      const a = ps[i]; if (!a.visitor) continue;
      const b = ps.find((q, j) => j < i && Math.hypot(q.x - a.x, q.z - a.z) < 0.6 * (q.R + a.R)); if (!b) continue;
      const m = a.mu + b.mu; b.vx = (b.vx * b.mu + a.vx * a.mu) / m; b.vz = (b.vz * b.mu + a.vz * a.mu) / m; b.mu = Math.min(m, b.full * 1.3); b.hot = 1;
      this.flash([b.x, 0.05, b.z], 1.5, [1, 0.6, 0.3], 2); SFS.sound('thump', { v: 0.8 }); this.retire(a);
      if (b === ps[THIRD]) this.ocean = 0.1; // the blow boils it dry
    }
    const snow = this.snow();
    this.comets = this.comets.filter(c => {
      if (c.wait > 0) return true;
      const r = Math.hypot(c.x, c.y, c.z);
      if (r < 0.17) { this.flash([c.x, c.y, c.z], 0.5, [1, 0.8, 0.5], 0.7, false); return false; }
      const hit = ps.findIndex(p => Math.hypot(c.x - p.x, c.y, c.z - p.z) < p.R * 1.05);
      if (hit >= 0 && c.gone === 0 && c.age > 0.6) {
        const p = ps[hit]; this.flash([c.x, 0.05, c.z], hit === THIRD ? 0.7 : 0.5, [0.7, 0.95, 1], 1.1);
        if (hit === THIRD) { this.ocean = Math.min(1, this.ocean + 0.24); SFS.sound('chime', { v: 0.5, pitch: 0.3 + 0.6 * this.ocean }); }
        return false;
      }
      return r < 7 && c.gone < 1;
    });
    // Ice boils off inside the snow line: that is what makes a tail.
    for (const c of this.comets) c.want = c.wait > 0 ? 0 : 0.12 + 0.88 * (1 - M.smooth(0.85, 1.25, Math.hypot(c.x, c.y, c.z) / snow));
  },

  step(dt, { z, q, calm }) {
    // Time runs slower near the third planet, or it would whirl past.
    const s = dt * RATE * M.lerp(1, 0.4, M.smooth(0.05, 0.5, z)), ease = (rate) => 1 - Math.exp(-dt * rate);
    this.sim += s; this.frame++; this.z = z;
    if ((this.nextShower -= dt) < 0) this.shower();
    if (!calm && (this.nextFlare -= dt) < 0) { this.flare = 0.6; this.nextFlare = this.rnd.range(22, 40); }
    this.flare *= Math.exp(-dt * 0.55);
    this.heat += (this.sun * (1 + 0.6 * this.flare) - this.heat) * ease(1.8);
    this.water += (this.ocean - this.water) * ease(1.1); this.ocean += (0.7 - this.ocean) * ease(0.004);
    for (this.spare += s; this.spare >= FIXED; this.spare -= FIXED, this.steps++) advance(this.planets, this.comets, FIXED);
    for (let k = 0; k < 2 && this.plan; k++) { const { done, value } = this.plan.next(); if (done) this.launch(value); }
    for (const p of this.planets) { p.mu += (p.full - p.mu) * ease(0.22); p.gap += (1 - p.gap) * ease(0.20); p.hot *= Math.exp(-dt * 0.16); }
    for (const p of this.scars) p.gap *= Math.exp(-dt * 0.25);
    this.scars = this.scars.filter(p => p.gap > 0.02);
    this.collide();
    for (const c of this.comets) if (c.wait === 0) { c.age += dt; c.act += (c.want - c.act) * ease(2.2); if (c.age > 22) c.gone = Math.min(1, c.gone + dt); }
    for (const k of this.sparks) k.age += dt / k.seconds;
    this.sparks = this.sparks.filter(k => k.age < 1);
    this.turnWithPlanet(dt, s, z);
    this.stepGas(s); this.stepGrains(s, q); this.countGrains(s, q); this.paintMaps();
  },

  /* Close to the third planet the camera goes round with it, and drifts to where
   * the sun stands at the left and a little behind, so that we see a crescent. */
  turnWithPlanet(dt, s, z) {
    const w = M.smooth(0.05, 0.4, z); if (w <= 0) return;
    const p = this.planets[THIRD], ph = Math.atan2(p.z, p.x), off = 0.12 - ph - this.orbit.yaw - this.follow;
    this.follow -= w * s * (p.x * p.vz - p.z * p.vx) / (p.x * p.x + p.z * p.z);
    if (!this.orbit.held) this.follow += w * Math.atan2(Math.sin(off), Math.cos(off)) * (1 - Math.exp(-dt * 1.1));
  },

  camera(view) {
    const f = M.smooth(0, 0.4, view.z), a = view.aspect, e = this.planets[THIRD], t = this.spare;
    const tall = M.smooth(1.1, 0.5, a), pitch = Math.min(M.lerp(view.pitch + 0.34 * tall, Math.max(view.pitch, 0.3), f), 1.45);
    const dist = 18.6 / Math.min(a, 1.65) * M.lerp(1, 0.75, tall) / view.zoom, fov = 0.7;
    const lift = -0.35 * (1 - f) * M.smooth(-0.5, 0, view.z), at = [(e.x + e.vx * t) * f, lift, (e.z + e.vz * t) * f];
    const yaw = view.yaw + this.follow, cp = Math.cos(pitch), eye = [at[0] + dist * cp * Math.sin(yaw), at[1] + dist * Math.sin(pitch), at[2] + dist * cp * Math.cos(yaw)];
    const roll = -0.12 - 0.12 * tall, side = [Math.cos(yaw), 0, -Math.sin(yaw)];
    const V = M.lookAt(eye, at, [side[0] * Math.sin(roll), Math.cos(roll), side[2] * Math.sin(roll)]), th = Math.tan(fov / 2);
    const VP = M.mul(M.perspective(fov, a, dist * 0.02, dist * 60 + 100), V);
    return { uEye: eye, uRight: [V[0], V[4], V[8]], uUp: [V[1], V[5], V[9]], uFwd: [-V[2], -V[6], -V[10]], uTan: [th * a, th], uVP: VP };
  },

  /* A target of this size: the one we have, or a new one. */
  sized(t, w, h) {
    w = Math.ceil(w); h = Math.ceil(h);
    if (t && t.w === w && t.h === h) return t;
    if (t) t.dispose();
    return this.G.target(w, h);
  },

  render(view) {
    const { G, P } = this, cam = this.camera(view), U = this.planetUniforms(), q = view.q, close = M.smooth(0.2, 0.45, view.z);
    const sun = Math.sqrt(this.heat), snow = this.snow(), [pos, more] = this.grains.read.texs, [surf, mat] = this.surf.texs;
    const add = { blend: 'add', depth: 'test' };
    this.haze = this.sized(this.haze, view.w / [6, 5, 4][q], view.h / [6, 5, 4][q]);
    const all = { ...cam, ...U, uNoise: this.noise, uTime: this.sim, uSun: sun, uPos: pos, uMore: more, uSurf: surf, uMat: mat, uSnow: snow, uFar: 1 - M.smooth(-0.55, 0, view.z) };
    G.pass(P.cocoon, this.haze, { ...all, uSteps: view.z > 0.05 ? 6 : [12, 16, 22][q] });
    const k = [0.5, 0.75, 1][q], canvas = k < 1 ? this.small = this.sized(this.small, view.w * k, view.h * k) : view.target;
    G.pass(P.disc, canvas, { ...all, uHaze: this.haze, uPix: 2 * cam.uTan[1] / canvas.h, uSteps: [9, 11, 14][q], uFine: [3.5, 4.5, 5.5][q], uGlare: M.lerp(3, 1, close) });
    if (canvas !== view.target) G.pass(P.copy, view.target, { uT: canvas });
    G.drawIds(P.ball, view.target, { ...all, uWater: Math.max(this.water, 0.8 * close) }, { mode: 'strip', count: 4, instances: MAXP, state: { blend: 'premul', depth: 'write' } });
    const n = GRAIN_W * GRAIN_ROWS[q];
    G.drawIds(P.stroke, view.target, { ...all, uAmp: [0.072, 0.034, 0.022][q] * sun, uLen: 0.08, uWide: Math.max(1.1, view.h / 700), uRes: [view.w, view.h] }, { mode: 'triangles', count: n * 3, state: add });
    G.drawIds(P.glint, view.target, { ...all, uPt: Math.min(view.w, view.h) / 330 }, { count: Math.floor(n / 5), state: add });
    this.drawComets(view, all, add);
  },

  drawComets(view, all, state) {
    const { G, P } = this, uCom = new Float32Array(MAXC * 4), uRun = new Float32Array(MAXC * 4), uAt = new Float32Array(MAXS * 4), uHue = new Float32Array(MAXS * 4), t = this.spare;
    let k = 0;
    for (const s of this.sparks) {
      const left = 1 - s.age; uAt.set([...s.at, s.size * (s.ring ? 1 : 0.5 + 0.5 * left)], k * 4);
      uHue.set([...s.hue.map(c => c * (s.ring ? 2.2 : 3 * left * left)), s.ring ? Math.max(s.age, 0.002) : 0], k++ * 4);
    }
    this.comets.forEach((c, i) => {
      if (c.wait > 0 || i >= MAXC) return;
      const at = [c.x + c.vx * t, c.y + c.vy * t, c.z + c.vz * t], a = c.act * (1 - c.gone);
      uCom.set([...at, a], i * 4); uRun.set([c.vx, c.vy, c.vz, c.seed], i * 4);
      if (k < MAXS) { uAt.set([...at, 0.17], k * 4); uHue.set([0.75 * a + 0.1, 0.95 * a + 0.12, a + 0.12, 0], k++ * 4); }
    });
    if (this.comets.length) G.drawIds(P.tail, view.target, { ...all, uCom, uRun }, { mode: 'strip', count: (TAIL + 1) * 2, instances: MAXC * 2, state });
    if (k) G.drawIds(P.spark, view.target, { ...all, uAt, uHue }, { mode: 'strip', count: 4, instances: k, state });
  },

  labels(view) {
    if (!this.planets) return [];
    const cam = this.camera(view), a = 1 - M.smooth(0.12, 0.25, Math.abs(view.z)), rs = this.snow();
    const pin = (text, x, y, z) => { const p = M.project(cam.uVP, [x, y, z]); return { x: p.x, y: p.y, text, a }; };
    const e = this.planets[THIRD], g = this.planets[GIANT], far = -rs / Math.hypot(g.x, g.z);
    return [
      pin('snow line', far * g.x, 0, far * g.z), // across from the giant, so that the two never meet
      pin('Earth, one day', e.x, e.R, e.z), pin('a giant planet', g.x, g.R, g.z),
    ];
  },

  readout() { return `Snow line at ${Math.round(149.6 * this.snow() ** 2 / 10) * 10} million km`; },
});
})();
