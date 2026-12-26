/* Scene 1: a spiral galaxy and the ones that pass it.
 *
 * What is computed. The method is the restricted N-body method of Alar and Juri
 * Toomre (1972), who used it to explain the long tails of colliding galaxies.
 * Up to four galaxy centres pull on each other; a couple of hundred thousand
 * stars and gas clouds are test particles that feel every centre but not each
 * other. The centres move on the processor, the particles on the graphics chip
 * (positions and velocities in float textures), all by leapfrog in steps of at
 * most 0.6 million years. One second on screen is 14 million years, slowing
 * down as you dive in.
 *
 *   - Our galaxy's gravity is a bulge, a disc and a dark halo with the masses of
 *     a large spiral: stars go round at 215 to 230 km/s from 1 to 20 kpc out.
 *   - The arms are a density wave: a two-armed spiral ripple in that gravity
 *     (about a tenth of the total), and a weaker four-armed one, each turning
 *     as a fixed pattern. Stars and gas move in and out of it.
 *   - Gas clouds collide. A particle-in-cell step lays their mass and momentum on
 *     a grid; each cloud then takes on some of its neighbours' motion and is
 *     pushed away from crowds by pressure. That is what makes narrow lanes.
 *   - Clusters are born from the densest squeezed gas, blue at first, gold later;
 *     the hot young ones light up the hydrogen around them. Dense gas is used up.
 *   - A visitor's orbit is run backwards from its closest approach to find where
 *     it must enter. Chandrasekhar's formula for dynamical friction slows it, so
 *     that slow ones come back and merge.
 *
 * What is simplified. The disc has no gravity of its own, so the arms are put
 * in and not grown, and the main galaxy keeps its shape. Stars that have lived
 * out their time or been flung away are born again in the disc, which is how it
 * settles after a visit. One birth in thirty is placed in the region that the
 * zoom dives into, and a touch lights a knot of clusters under the finger. The
 * finest dust feathers are noise carried round by the disc's rotation. The dive
 * is not to scale at its end: the cloud and the star in it are drawn far too
 * large, or there would be nothing to see on the way to the next scene.
 */
(() => {
'use strict';

const M = SFS.math;

/* ---------------------------------------------------------------- the model */

/* Lengths in kiloparsecs (1 kpc = 3,262 light-years), time in millions of
 * years. Masses come as G times mass, in kpc^3 / Myr^2. */
const KLY = 3.2616, KMS = 977.8;
const RATE = 14;                                // million years in a second
const BULGE = { gm: 0.054, soft: 0.5 };         // Plummer sphere, 1.2e10 suns
const DISC = { gm: 0.225, a: 3.0, b: 0.35 };    // Miyamoto-Nagai, 5e10 suns
const HALO = { gm: 4.5, a: 30 };                // Hernquist, 1e12 suns
// The spiral wave: radians per million years for its two arms and for the four
// weaker branches, 1 / tan(pitch angle), and the radius where arms meet the bar.
const ARM = { speed: 0.0215, branches: 0.03, cot: 2.9, bar: 2.2 };
const FOCUS_R = 7.6;                            // where the dive goes, in an arm

/* Star texture: 512 wide. Rows 0-47 belong to three visitors, 48-51 to the
 * halo, the rest alternate between young and old disc stars, so that drawing
 * fewer rows keeps the mix. */
const W = 512, VISITOR = 16, HALO0 = 48, DISC0 = 52, ROWS = 384, CLUSTER = 32;
const GAS_W = 256, GAS_ROWS = 256, GRID = 256, GRID_HALF = 24;
const TIER_ROWS = [132, 232, ROWS], TIER_GAS = [96, 160, GAS_ROWS];

/* A number as GLSL wants it: with a decimal point. */
const f = x => { const s = String(x); return /[.e]/.test(s) ? s : s + '.'; };

/* Gravity, and how to set a particle going round in it. */
const FIELD = `
uniform vec4 uMass[3];    // visitors: position, G * mass
uniform float uScale[3];  // size of each visitor's halo
uniform vec3 uFrame;      // how the main galaxy itself is being accelerated
uniform float uPattern, uBranches; // angles of the two-armed and the weaker four-armed wave
float windup(float r){ return ${f(ARM.cot / 2)} * log(1. + r * r / ${f(ARM.bar ** 2)}); }
vec3 smoothField(vec3 p){
  float r2 = dot(p, p), r = sqrt(r2 + 1e-4);
  float k = inversesqrt(r2 + ${f(BULGE.soft ** 2)});
  vec3 a = -${f(BULGE.gm)} * k * k * k * p;
  float z = sqrt(p.y * p.y + ${f(DISC.b ** 2)}), s = ${f(DISC.a)} + z;
  k = inversesqrt(dot(p.xz, p.xz) + s * s);
  a -= ${f(DISC.gm)} * k * k * k * vec3(p.x, p.y * s / z, p.z);
  float h = r + ${f(HALO.a)};
  return a - ${f(HALO.gm)} * p / (r * h * h);
}
// The spiral wave's pull: minus the slope of -amp * cos(arg), and the same again
// with 0.3 of the depth and twice the arms.
vec3 spiralField(vec3 p){
  float R2 = dot(p.xz, p.xz) + 1e-4, R = sqrt(R2);
  if (R > 22.) return vec3(0.);
  float amp = 0.0012 * R2 / (R2 + 5.) * (1. - smoothstep(13., 20., R)) * exp(-abs(p.y));
  float arg = 2. * (atan(p.z, p.x) - uPattern + windup(R));
  float slope = ${f(ARM.cot * 2)} * R / (R2 + ${f(ARM.bar ** 2)});
  float s = sin(arg) + .3 * 2. * smoothstep(3., 6., R) * sin(arg * 2. - 4. * (uBranches - uPattern));
  vec2 er = p.xz / R, et = vec2(-er.y, er.x);
  vec2 a = -amp * s * (slope * er + 2. / R * et);
  return vec3(a.x, 0., a.y);
}
vec3 visitorField(vec3 d, float gm, float scale){
  float r = sqrt(dot(d, d) + .6), h = r + scale;
  return -gm * d * (1. / (r * h * h) + .03 / (r * r * r));
}
vec3 field(vec3 p){
  vec3 a = smoothField(p) + spiralField(p) - uFrame;
  for (int i = 0; i < 3; i++) if (uMass[i].w > 0.) a += visitorField(p - uMass[i].xyz, uMass[i].w, uScale[i]);
  return a;
}
float circular(float r){ return sqrt(max(-smoothField(vec3(r, 0., 0.)).x * r, 0.)); }
vec2 gauss(vec2 u){ float r = sqrt(-2. * log(max(u.x, 1e-6))); return r * vec2(cos(TAU * u.y), sin(TAU * u.y)); }
// A particle on a circular orbit of radius R, at angle a.
void ring(float R, float a, out vec3 p, out vec3 v){
  float c = cos(a), s = sin(a), vc = circular(R);
  p = vec3(R * c, 0., R * s); v = vec3(-vc * s, 0., vc * c);
}
`;

/* One step for the stars. P: position, lifetime. V: velocity, age. */
const STEP_STARS = `
uniform sampler2D uP, uV, uGasP, uGasV;
uniform float uH, uSeed, uRows, uGasRows;
uniform vec3 uLaunch, uAlive; uniform vec4 uSpark, uNursery;
uniform vec3 uVisV[3], uVisX[3], uVisZ[3];

// An old disc star: exponential disc, with random motions that fall off outwards.
void oldStar(vec3 a, vec3 b, vec3 c, out vec4 P, out vec4 V){
  float R = -2.9 * log(max(a.x * a.y, 1e-5));
  R = R > 17. ? 17. * a.z : R;
  vec3 p, v; ring(R + .02, TAU * b.x, p, v);
  vec2 g1 = gauss(vec2(b.y, b.z)), g2 = gauss(vec2(c.x, c.y));
  float sig = .042 * exp(-R / 8.);
  p.y = .24 * g1.x;
  float nu = sqrt(max(-smoothField(vec3(R, .2, 0.)).y / .2, 0.));
  vec2 er = p.xz / (R + .02);
  v.xz += er * sig * g2.x + vec2(-er.y, er.x) * .7 * sig * g2.y;
  v.y = .24 * nu * g1.y;
  P = vec4(p, 500. + 900. * c.z); V = vec4(v, 0.);
}
// Whether this cluster is to be born in one of the two special places below.
float nursery(vec3 cluster, bool due){
  float h = hash13(cluster + vec3(0., 0., 2.));
  return due ? step(h, .035) : uSpark.w * step(h, .022);
}
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(uP, c, 0), V = texelFetch(uV, c, 0);
  vec3 id = vec3(c, uSeed);
  bool fresh = float(c.y) >= uRows, lost = !(dot(P.xyz, P.xyz) < 4900.);
  if (c.y < ${HALO0}){
    int k = c.y / ${VISITOR};
    if (fresh){ P = vec4(200., 0., 0., 0.); V = vec4(0., 0., 0., 1.); }
    else if (uLaunch[k] > .5){
      // The visitor's own little disc of stars, tilted its own way.
      vec3 a = hash33(id + 3.1), b = hash33(id + 9.7);
      float gm = uAlive[k], R = -.8 * sqrt(uScale[k] / 15.) * log(max(a.x * a.y, 1e-5)), t = TAU * a.z;
      R = min(R, 6.) + .05;
      float vc = sqrt(R * length(visitorField(vec3(R, 0., 0.), gm, uScale[k])));
      vec3 e = uVisX[k] * cos(t) + uVisZ[k] * sin(t), w = -uVisX[k] * sin(t) + uVisZ[k] * cos(t);
      vec2 g = gauss(b.xy);
      P = vec4(uMass[k].xyz + e * R + cross(uVisX[k], uVisZ[k]) * g.x * .1, 1e6);
      V = vec4(uVisV[k] + w * vc + (b - .5) * .012, 0.);
    }
    else if (uAlive[k] <= 0.) P.w = min(P.w, V.w + 320.);
  } else if (c.y < ${DISC0}){
    // The halo: stars and globular clusters on orbits in every direction.
    if (fresh || lost){
      vec3 a = hash33(id + 1.3), b = hash33(id + 5.9), d = hash33(id + 8.2);
      float r = 1.5 + 2.6 * (pow(1. - a.x * .985, -.62) - 1.), u = 2. * a.y - 1., t = TAU * a.z;
      vec3 e = vec3(sqrt(1. - u * u) * vec2(cos(t), sin(t)), u);
      float s = circular(r) * .62;
      P = vec4(e * r, 1e6); V = vec4(vec3(gauss(b.xy), gauss(vec2(b.z, d.x)).x) * s, 0.);
    }
  } else if ((c.y - ${DISC0}) % 2 == 1){
    if (fresh || V.w > P.w || lost){
      oldStar(hash33(id + .5), hash33(id + 7.7), hash33(id + 4.4), P, V);
      if (fresh) V.w = P.w * hash13(id + 2.2);
    }
  } else if (fresh){
    // At the start: as if each cluster had been born in an arm and drifted since.
    vec3 gid = vec3(c.x / ${CLUSTER}, c.y, uSeed), a = hash33(gid + .7), b = hash33(gid + 6.1), d = hash33(id + 1.9), e = hash33(id + 3.6);
    float life = 170. + 190. * a.x, age = life * a.y;
    float R0 = 2.6 + 12.2 * pow(a.z, 1.15), spread = .06 + .25 * b.x * b.x;
    vec2 g = gauss(d.xy) * spread, g2 = gauss(e.xy);
    float R = max(R0 + g.x, .5), birth = uPattern - ${f(ARM.speed)} * age - windup(R0) + (b.y > .5 ? PI : 0.) + .13 * (gauss(vec2(b.z, a.x)).x);
    vec3 p, v; ring(R, birth + g.y / R0 + circular(R) / R * age, p, v);
    p.y = .05 * g2.x; v.y = .004 * g2.y;
    P = vec4(p, life); V = vec4(v, age);
  } else if (nursery(vec3(c.x / ${CLUSTER}, c.y, uSeed), V.w > P.w) > 0.){
    // Two special birthplaces: under a finger that has just touched the disc,
    // and the region that the zoom dives into.
    vec3 gid = vec3(c.x / ${CLUSTER}, c.y, uSeed), a = hash33(gid + .4), d = hash33(id + 1.9), e = hash33(id + 3.6);
    vec4 centre = V.w > P.w ? uNursery : uSpark;
    vec2 at = centre.xz + gauss(a.xy) * centre.w + gauss(d.xy) * .08;
    vec3 p, v; ring(max(length(at), .3), atan(at.y, at.x), p, v);
    p.y = (e.x - .5) * .12;
    P = vec4(p, 170. + 190. * a.z); V = vec4(v + (e - .5) * .02, 0.);
  } else if (V.w > P.w || lost){
    // A cluster is born: try four random gas clouds and light up the densest.
    vec3 gid = vec3(c.x / ${CLUSTER}, c.y, uSeed);
    vec4 best = vec4(0., 0., 0., -1.); ivec2 at = ivec2(0);
    for (int i = 0; i < 4; i++){
      vec2 h = hash33(gid + float(i) * 11.3).xy;
      ivec2 q = ivec2(h * vec2(${f(GAS_W)}, uGasRows));
      vec4 g = texelFetch(uGasP, q, 0);
      if (g.w > best.w){ best = g; at = q; }
    }
    vec3 a = hash33(gid + .7), d = hash33(id + 1.9), e = hash33(id + 3.6);
    float spread = .05 + .3 * a.x * a.x;
    vec2 g = gauss(d.xy) * spread, g2 = gauss(e.xy);
    P = vec4(best.xyz + vec3(g.x, g2.x * .04, g.y), 170. + 190. * a.y);
    V = vec4(texelFetch(uGasV, at, 0).xyz + .004 * vec3(g2.y, d.z - .5, e.z - .5), 0.);
  }
  // Leapfrog: half a drift, a kick, half a drift.
  if (P.x < 190.){
    P.xyz += .5 * uH * V.xyz;
    V.xyz += uH * field(P.xyz);
    P.xyz += .5 * uH * V.xyz;
    // Stars thrown out of the disc are recycled sooner than the rest.
    V.w += uH * (c.y >= ${DISC0} && dot(P.xyz, P.xyz) > 700. ? 2.5 : 1.);
  }
  o = P; o1 = V;
}`;

/* One step for the gas. P: position, readiness to form stars. V: velocity, age. */
const STEP_GAS = `
uniform sampler2D uP, uV, uGrid;
uniform float uH, uSeed, uRows;
void main(){
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(uP, c, 0), V = texelFetch(uV, c, 0);
  vec3 id = vec3(c, uSeed);
  bool fresh = float(c.y) >= uRows, lost = !(dot(P.xyz, P.xyz) < 4900.);
  float life = 240. + 300. * hash12(vec2(c) + .37);
  if (fresh || V.w > life || lost){
    vec3 a = hash33(id + 2.7), b = hash33(id + 6.6);
    float R = -4.6 * log(max(a.x * a.y, 1e-5));
    R = R > 15.5 ? 1. + 14.5 * sqrt(a.z) : R + .3;
    float t = TAU * b.x, arm = 2. * (t - uPattern + windup(R));
    // Start near the arms, so that they need not be waited for.
    if (fresh) t -= .3 * sin(arm);
    vec3 p, v; ring(R, t, p, v);
    vec2 g = gauss(b.yz);
    p.y = .05 * g.x; v.y = .003 * g.y;
    P = vec4(p, fresh ? 4. + 4. * cos(2. * (t - uPattern + windup(R))) : 0.); V = vec4(v, fresh ? life * hash13(id + 9.1) : 0.);
  }
  P.xyz += .5 * uH * V.xyz;
  vec3 a = field(P.xyz);
  vec2 q = P.xz / ${f(2 * GRID_HALF)} + .5;
  if (all(lessThan(abs(q - .5), vec2(.48)))){
    const float e = 1. / ${f(GRID)};
    vec4 g = texture(uGrid, q);
    vec3 e1 = texture(uGrid, q + vec2(e, 0.)).xyz, w1 = texture(uGrid, q - vec2(e, 0.)).xyz;
    vec3 n1 = texture(uGrid, q + vec2(0., e)).xyz, s1 = texture(uGrid, q - vec2(0., e)).xyz;
    vec2 slope = vec2(e1.x - w1.x, n1.x - s1.x) / ${f(4 * GRID_HALF / GRID)};
    float squeeze = -(e1.y / (e1.x + .1) - w1.y / (w1.x + .1) + n1.z / (n1.x + .1) - s1.z / (s1.x + .1)) / ${f(4 * GRID_HALF / GRID)};
    // Pressure pushes clouds out of crowds; collisions share their momentum.
    a.xz -= 1.3e-4 * slope / (g.x + .25);
    float share = 1. - exp(-uH * .05 * g.x);
    V.xz += share * (g.yz / max(g.x, 1e-3) - V.xz);
    V.y *= exp(-uH * .03 * min(g.x, 2.));
    // Where stars will form: dense, squeezed, and far enough out that shear
    // does not tear the cloud apart (the critical density falls as 1 / R).
    P.w = mix(P.w, max(g.x - .5, 0.) * (1. + 30. * clamp(squeeze, 0., .2)) * min(length(P.xz), 11.), .2);
    V.w += uH * 1.2 * max(g.x - 1.5, 0.);
  } else P.w = 0.;
  V.xyz += uH * a;
  P.xyz += .5 * uH * V.xyz;
  V.w += uH;
  o = P; o1 = V;
}`;

/* Gas mass and momentum on a grid in the plane of the disc. */
const DEPOSIT_VS = `
uniform sampler2D uP, uV; uniform float uMassEach;
flat out vec4 vM;
void main(){
  ivec2 c = ivec2(gl_VertexID % ${GAS_W}, gl_VertexID / ${GAS_W});
  vec4 P = texelFetch(uP, c, 0), V = texelFetch(uV, c, 0);
  vec2 q = P.xz / ${f(GRID_HALF)};
  gl_Position = vec4(abs(P.y) < 3. ? q : vec2(9.), 0., 1.);
  gl_PointSize = 3.;
  vM = vec4(1., V.xz, 0.) * uMassEach * smoothstep(0., 40., V.w);
}`;
const DEPOSIT_FS = `
flat in vec4 vM;
void main(){ vec2 d = gl_PointCoord * 2. - 1.; vec2 w = max(1. - abs(d), 0.); o = vM * w.x * w.y * .444; }`;

/* The camera's rays, for the passes that fill the screen. */
const RAY = `
uniform vec3 uEye, uRight, uUp, uFwd; uniform float uAspect, uTan;
vec3 ray(vec2 uv){ vec2 q = uv * 2. - 1.; return normalize(uFwd + uRight * q.x * uAspect * uTan + uUp * q.y * uTan); }
// Distance along the ray to the plane of the disc, or very far.
float toPlane(vec3 rd){ float t = abs(rd.y) > 1e-3 ? -uEye.y / rd.y : -1.; return t > 0. ? min(t, 1e5) : 1e5; }
`;

/* What a star looks like: colour times light, and its ultraviolet. */
const STAR_LIGHT = `
uniform sampler2D uP, uV; uniform mat4 uVP; uniform float uFocal, uH900, uLight;
vec4 starLight(ivec2 c, vec4 P, vec4 V, vec3 h){
  float far = 1. - smoothstep(1600., 4600., dot(P.xyz, P.xyz));
  float env = smoothstep(0., 30., V.w) * smoothstep(0., 80., P.w - V.w) * far;
  if (c.y < ${HALO0}) return vec4(mix(vec3(.62, .76, 1.), vec3(1., .74, .46), step(.45, h.y)) * env * .42, 0.);
  if (c.y < ${DISC0}) return vec4(vec3(1., .78, .52) * .45 * env, 0.);
  if ((c.y - ${DISC0}) % 2 == 1){
    // Old stars: golden in the middle, paler outside, where the disc is younger.
    vec3 gold = mix(vec3(1., .66, .34), vec3(.80, .86, 1.), smoothstep(2., 9., length(P.xz)));
    return vec4(gold * env * (.7 + .6 * h.y) * mix(1.1, .5, smoothstep(3., 10., length(P.xz))), 0.);
  }
  // Young stars: brilliant blue at birth, gold by the time the big ones have died.
  float t = V.w, size = .3 + 2.6 * pow(fract(P.w * 7.31), 2.2);
  float l = 4. * exp(-t / 3.5) + 6. * exp(-t / 24.) + 2.4 * exp(-t / 110.);
  vec3 col = mix(vec3(.27, .53, 1.), vec3(.46, .68, 1.), smoothstep(5., 60., t));
  col = mix(col, vec3(1., .84, .62), smoothstep(90., 280., t));
  return vec4(col * l * size, exp(-t / 9.) * size) * smoothstep(0., 90., P.w - t) * far;
}
`;

/* All the starlight, too faint and too crowded to be told apart. */
const GLOW_VS = `
${STAR_LIGHT}
uniform float uMinPx;
out vec4 vC;
void main(){
  ivec2 c = ivec2(gl_VertexID % ${W}, gl_VertexID / ${W});
  vec4 P = texelFetch(uP, c, 0), V = texelFetch(uV, c, 0);
  vec3 h = hash33(vec3(c, 1.7));
  gl_Position = uVP * vec4(P.xyz, 1.);
  float ppk = uFocal / max(gl_Position.w, .05);
  float s = clamp(.34 * ppk, uMinPx, 48.);
  vC = starLight(c, P, V, h) * uLight * min(ppk * ppk / (s * s), 60.) * smoothstep(.05, .6, gl_Position.w);
  gl_PointSize = s;
}`;
const GLOW_FS = `
in vec4 vC;
void main(){ vec2 d = gl_PointCoord * 2. - 1.; float k = max(1. - dot(d, d), 0.); o = vC * k * k * 3.8; }`;

/* The brightest stars one by one, dimmed by whatever dust they are behind. */
const POINT_VS = `
${STAR_LIGHT}
uniform sampler2D uDust; uniform int uFirst, uRowStep, uStride; uniform float uTime, uAbove, uTwinkle;
out vec3 vC;
void main(){
  int perRow = ${W} / uStride;
  ivec2 c = ivec2((gl_VertexID % perRow) * uStride, uFirst + (gl_VertexID / perRow) * uRowStep);
  vec4 P = texelFetch(uP, c, 0), V = texelFetch(uV, c, 0);
  vec3 h = hash33(vec3(c, 4.3));
  gl_Position = uVP * vec4(P.xyz, 1.);
  float ppk = uFocal / max(gl_Position.w, .05);
  vec3 col = starLight(c, P, V, h).rgb;
  // A few giants give most of the light, as in a real cluster.
  float giant = .012 / (.012 + h.x), flux = uLight * giant * ppk * ppk;
  flux *= 1. + uTwinkle * step(.44, giant) * sin(uTime * (2. + 5. * h.y) + 40. * h.z);
  float tau = texture(uDust, gl_Position.xy / gl_Position.w * .5 + .5).r;
  float behind = smoothstep(.12, -.12, P.y * uAbove);
  col *= exp(-tau * behind * vec3(.75, 1., 1.32));
  float m = flux / (1. + flux / 12.);
  float s = clamp((1.5 + 1.3 * log2(1. + m)) * uH900, 1.3, 40.);
  vC = col * m * 3. * uH900 * uH900 / (s * s) * smoothstep(.05, .5, gl_Position.w);
  if (max(vC.r, max(vC.g, vC.b)) < .0015) gl_Position = vec4(9., 9., 9., 1.);
  gl_PointSize = s;
}`;
const POINT_FS = `
in vec3 vC;
void main(){ vec2 d = gl_PointCoord * 2. - 1.; float r2 = dot(d, d); float k = max(1. - r2, 0.); o = vec4(vC * k * k * 2.4, 1.); }`;

/* How much dust lies along each line of sight. */
const DUST_VS = `
uniform sampler2D uP, uV; uniform mat4 uVP; uniform float uFocal, uEach;
out float vC;
void main(){
  ivec2 c = ivec2(gl_VertexID % ${GAS_W}, gl_VertexID / ${GAS_W});
  vec4 P = texelFetch(uP, c, 0), V = texelFetch(uV, c, 0);
  gl_Position = uVP * vec4(P.xyz, 1.);
  float ppk = uFocal / max(gl_Position.w, .05), s = clamp(.26 * ppk, 2., 60.);
  vC = uEach * min(ppk * ppk / (s * s), 40.) * smoothstep(0., 40., V.w) * smoothstep(.05, .6, gl_Position.w);
  gl_PointSize = s;
}`;
const DUST_FS = `
in float vC;
void main(){ vec2 d = gl_PointCoord * 2. - 1.; float k = max(1. - dot(d, d), 0.); o = vec4(vC * k * k * 3.8, 0., 0., 1.); }`;

const BLUR = `
uniform sampler2D uT; uniform vec2 uDir;
void main(){
  vec4 c = texture(uT, uv) * .29;
  c += (texture(uT, uv + uDir * 1.38) + texture(uT, uv - uDir * 1.38)) * .27;
  c += (texture(uT, uv + uDir * 3.23) + texture(uT, uv - uDir * 3.23)) * .085;
  o = c;
}`;

/* Fine structure too small for the particles: noise carried round and sheared
 * by the turning disc, in two fading layers so that it never winds up. Red
 * mottles the starlight, green tears the dust into feathers. */
const STRUCTURE = `
${RAY}
uniform sampler2D uGlow, uDust; uniform sampler3D uNoise; uniform vec4 uFlow; uniform float uDetail;
vec2 turned(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c * p.x + s * p.y, c * p.y - s * p.x); }
void main(){
  o = vec4(.5);
  if (texture(uDust, uv).r + texture(uGlow, uv).b < .003) return;
  vec3 rd = ray(uv);
  vec2 p = (uEye + rd * toPlane(rd)).xz, n = vec2(0.);
  float a = .235 / sqrt(dot(p, p) + 11.); // how fast it turns here
  for (int i = 0; i < 2; i++){
    vec2 fl = i == 0 ? uFlow.xy : uFlow.zw, shift = fl.y * vec2(3.71, 1.93);
    float t = 95. * fl.x;
    vec2 big = texture(uNoise, vec3((turned(p, a * (t + 45.)) + shift) * .21, .13)).rg;
    vec2 mid = texture(uNoise, vec3((turned(p, a * (t + 26.)) + shift) * .70 + big * .34, .61)).rg;
    vec2 k = big * .5 + mid * .4 + .05;
    if (uDetail > 0.) k = mix(k, big * .34 + mid * .33 + .33 * texture(uNoise, vec3((turned(p, a * (t - 10.)) + shift) * 2.3 + mid * .45, .37)).rg, uDetail);
    n += (1. - abs(2. * fl.x - 1.)) * k;
  }
  o = vec4(n, 0., 1.);
}`;

/* Starlight, dust, the bulge, glowing gas and the dark behind them. */
const COMPOSE = `
${RAY}
uniform sampler2D uGlow, uDust, uStructure; uniform sampler3D uNoise;
uniform float uZoomOut, uPattern; uniform vec4 uCore[3];
const vec3 EXT = vec3(.75, 1., 1.32); // interstellar extinction in red, green and blue
// How far the ray passes from a point v away from the eye, squared. (Taking the
// difference of two large squares would be too rough from far out.)
float miss2(vec3 v, vec3 rd){ v -= rd * dot(v, rd); return dot(v, v); }
// Light of a Plummer sphere along the ray, before and behind the disc plane.
vec2 bulge(vec3 e, vec3 d, float a, float tp){
  float l = length(d); d /= l;
  float B2 = a * a + miss2(e, d), s = tp * l + dot(e, d);
  float all = 2. / (3. * B2 * B2), F = s * (2. * s * s + 3. * B2) / (3. * B2 * B2 * (B2 + s * s) * sqrt(B2 + s * s));
  return vec2(all + F, all - F) * a * a * a * a * .75;
}
void main(){
  vec3 rd = ray(uv);
  vec4 glow = texture(uGlow, uv);
  glow.rgb /= 1. + .22 * lum(glow.rgb); // seen edge-on the disc would burn out
  float tau = texture(uDust, uv).r, t = toPlane(rd);
  vec2 n = texture(uStructure, uv).rg;
  tau *= .22 + 2.5 * smoothstep(.46, .70, n.y);
  vec3 T = exp(-tau * EXT);
  // The unresolved stars, half of them behind the dust.
  vec3 col = glow.rgb * (.8 + .5 * n.x) * mix(vec3(1.), T, .85);
  // The bulge, flattened and drawn out into a short bar that turns with the arms.
  float ca = cos(uPattern), sa = sin(uPattern);
  vec3 e = vec3(dot(uEye.xz, vec2(ca, sa)) / 1.5, uEye.y / .66, dot(uEye.xz, vec2(-sa, ca)));
  vec3 d = vec3(dot(rd.xz, vec2(ca, sa)) / 1.5, rd.y / .66, dot(rd.xz, vec2(-sa, ca)));
  vec2 core = bulge(e, d, .3, t), body = bulge(e, d, 1.5, t);
  col += vec3(1., .74, .45) * (core.x * 4.5 + body.x * .8) + T * vec3(1., .74, .45) * (core.y * 4.5 + body.y * .8);
  for (int i = 0; i < 3; i++) if (uCore[i].w > 0.){
    vec3 v = uCore[i].xyz - uEye; float b2 = miss2(v, rd);
    col += vec3(1., .82, .6) * uCore[i].w * (1.6 * pow(1. + b2 * 9., -2.) + .10 * pow(1. + b2 * .8, -2.)) * (dot(v, rd) > t ? T : vec3(1.));
  }
  // Gas near newborn stars glows in the light of hydrogen.
  col += HYDROGEN * glow.a * tau * exp(-1.4 * tau) * .9;
  col += vec3(1., .72, .5) * .012 * pow(1. + miss2(uEye, rd) / 60., -1.5); // the halo
  // The dark behind it all, with a last trace of the cosmic web.
  float haze = texture(uNoise, rd * .55 + .3).r, thread = 0.;
  if (uZoomOut > 0.) thread = texture(uNoise, rd * .8 + haze * .3 + .7).g * .7 + texture(uNoise, rd * 2.9).g * .3;
  col += NIGHT * (.6 + .9 * haze) + HYDROGEN * vec3(1., 1.3, 1.6) * uZoomOut * .055 * pow(smoothstep(.46, .90, thread), 1.5) * (.4 + 1.2 * haze);
  o = vec4(max(col, 0.), 1.);
}`;

/* Around each newborn cluster, a bubble of hydrogen lit up by its hottest stars. */
const BUBBLE_VS = `
uniform sampler2D uP, uV, uDust; uniform mat4 uVP; uniform float uFocal, uAspect, uH, uAbove;
out vec2 vD; flat out vec4 vSeed; flat out vec4 vC;
void main(){
  ivec2 c = ivec2((gl_InstanceID % ${W / CLUSTER}) * ${CLUSTER}, ${DISC0} + 2 * (gl_InstanceID / ${W / CLUSTER}));
  vec4 P = texelFetch(uP, c, 0), V = texelFetch(uV, c, 0);
  float t = V.w, size = pow(fract(P.w * 7.31), 2.2), flash = exp(-t / 2.5);
  vD = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  gl_Position = vec4(9., 9., 9., 1.);
  if (t > 40.) return;
  vec4 q = uVP * vec4(P.xyz, 1.);
  float ppk = uFocal / max(q.w, .05), R = (.07 + .34 * size) * (1.1 - .8 * exp(-t / 6.));
  float px = R * ppk, big = max(px, 1.6);
  float tau = texture(uDust, q.xy / q.w * .5 + .5).r * smoothstep(.12, -.12, P.y * uAbove);
  float near = smoothstep(.1, 1.2, q.w) * (1. - smoothstep(.25, .6, big / uH));
  vC = vec4((HYDROGEN * (.4 + 3.4 * size) * exp(-t / 13.) + vec3(.7, .85, 1.) * 1.6 * flash * size) * exp(-tau * vec3(.6, .8, 1.)) * near * px * px / (big * big), 1.);
  vSeed = vec4(hash31(P.w * 3.7), smoothstep(6., 40., px) );
  q.xy += vD * big / uH * 2. * vec2(1. / uAspect, 1.) * q.w;
  gl_Position = q;
}`;
const BUBBLE_FS = `
uniform sampler3D uNoise;
in vec2 vD; flat in vec4 vSeed; flat in vec4 vC;
void main(){
  float r = length(vD); if (r > 1.) discard;
  vec2 n = texture(uNoise, vec3(vD * .24, 0.) + vSeed.xyz).rg, m = texture(uNoise, vec3(vD * .8 + n * .25, .4) + vSeed.zxy).rg;
  float soft = exp(-r * r * 4.5) - .011, body = smoothstep(.34, 1., n.x * 1.1 + m.y * .75 - r * r * .9 - .16);
  float k = mix(soft, body * m.y * m.y * (.7 + 2.2 * exp(-r * r * 5.)) * smoothstep(1., .3, r), vSeed.w);
  o = vec4(vC.rgb * k * 1.5, 1.);
}`;

/* Far galaxies, each a small tilted smudge of one of five shapes, and among
 * them a few stars of our own that happen to stand in front. */
const FAR_VS = `
uniform mat4 uVP; uniform float uFocal, uAspect, uH;
out vec2 vD; flat out vec4 vA; flat out vec3 vC;
void main(){
  vec3 a = hash31(float(gl_InstanceID) + .5), b = hash31(float(gl_InstanceID) * 1.7 + 200.), c = hash31(float(gl_InstanceID) * 2.3 + 700.);
  float u = 2. * a.x - 1., t = TAU * a.y, dist = 750. + 5200. * pow(a.z, .6);
  // Gathered loosely along two great strands, as the cosmic web left them.
  vec3 d = vec3(sqrt(1. - u * u) * cos(t), u, sqrt(1. - u * u) * sin(t));
  if (c.y < .55) d = normalize(d - .8 * dot(d, c.y < .3 ? vec3(.36, .8, .48) : vec3(-.8, .36, .48)) * (c.y < .3 ? vec3(.36, .8, .48) : vec3(-.8, .36, .48)));
  vec4 q = uVP * vec4(d * dist, 1.);
  vD = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  float px = (9. + 26. * pow(b.x, 3.)) * uFocal / max(q.w, 1.), big = max(px, 1.5);
  vA = vec4(b.y, TAU * b.z, .22 + .78 * c.x, c.z * 40.);
  vC = mix(vec3(1., .74, .5), vec3(.66, .8, 1.), step(b.y, .42) * (.4 + .6 * c.z)) * (.22 + .8 * c.y * c.y) * px * px / (big * big) * smoothstep(60., 300., q.w);
  if (b.y > .95){ big = uH * .006; vC = mix(vec3(1., .7, .45), vec3(.65, .8, 1.), c.z) * (.05 + 1.1 * pow(c.y, 5.)); }
  q.xy += vD * big / uH * 2. * vec2(1. / uAspect, 1.) * q.w;
  gl_Position = q.w > 60. ? q : vec4(9., 9., 9., 1.);
}`;
const FAR_FS = `
uniform sampler2D uDust;
in vec2 vD; flat in vec4 vA; flat in vec3 vC;
void main(){
  vec2 p = rot(vA.y) * vD; float kind = vA.x, squash = kind < .42 ? vA.z : kind < .7 ? .55 + .45 * vA.z : kind < .88 ? .16 : .5 + .4 * vA.z;
  float core = exp(-dot(p / vec2(1., mix(squash, 1., .5)), p / vec2(1., mix(squash, 1., .5))) * 60.);
  p.y /= squash; float r = length(p), k;
  if (kind > .95){ o = vec4(vC * 1.6 * exp(-dot(vD, vD) * 9.) * smoothstep(1., .6, length(vD)), 1.); return; }
  if (kind < .42){ float arms = .5 + .5 * cos(2. * atan(p.y, p.x) + 5. * log(r + .03) + vA.w); k = exp(-r * 4.6) * (.3 + 1.5 * arms * smoothstep(.05, .25, r)) + core; }
  else if (kind < .7) k = 1.1 * pow(1. + r * r * 55., -1.15);
  else if (kind < .88) k = exp(-r * 4.) * (1. - .75 * exp(-p.y * p.y * 30.) * smoothstep(.6, .2, r)) + core;
  else k = .8 * exp(-pow(abs(r - .45) * 7., 2.)) + core;
  o = vec4(vC * max(k - .008, 0.) * smoothstep(1., .75, length(vD)) * exp(-2. * texture(uDust, gl_FragCoord.xy / vec2(textureSize(uDust, 0) * 2)).r), 1.);
}`;

/* The cloud around the star in the middle of the dive: a hollow blown by its
 * wind, lit from inside, with dark pillars pointing away from it. */
const NEBULA = `
${RAY}
uniform sampler3D uNoise; uniform vec3 uAt; uniform float uIn; uniform int uSteps;
// Glowing gas in x, dust in y.
vec2 cloud(vec3 p, bool fine){
  float r = length(p);
  vec2 a = texture(uNoise, p * .33 + .21).rg, b = texture(uNoise, p * 1.13 + a.y * .16).rg, c = fine ? texture(uNoise, p * 3.7 + b.y * .16).rg : vec2(.5);
  float n = a.x * .50 + b.x * .30 + c.x * .20, ridge = a.y * .40 + b.y * .34 + c.y * .26;
  float reach = r + (a.x - .5) * 1.2, edge = 1. - smoothstep(.15, 1., reach), hollow = smoothstep(.05, .26, r + (b.x - .5) * .35);
  float gas = smoothstep(.40, .66, n * .45 + ridge * .55);
  return vec2(gas * gas * edge * hollow, smoothstep(.53, .66, ridge + (n - .5) * .25) * hollow * smoothstep(1.05, .5, reach));
}
void main(){
  vec3 rd = ray(uv), e = (uEye - uAt) / 1.7;
  float b = dot(e, rd), h = b * b - dot(e, e) + 1.2;
  if (h <= 0.) { o = vec4(0.); return; }
  h = sqrt(h);
  float t0 = max(-b - h, .02), t1 = -b + h;
  if (t1 <= t0) { o = vec4(0.); return; }
  float dt = (t1 - t0) / float(uSteps), t = t0 + dt * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  vec3 light = vec3(0.), T = vec3(1.);
  for (int i = 0; i < uSteps && T.r > .02; i++, t += dt){
    vec3 p = e + rd * t;
    vec2 d = cloud(p, true);
    if (d.x + d.y > .004){
      // Starlight that got through the gas nearer the star makes this gas glow:
      // oxygen close in, where the light is hardest, hydrogen everywhere.
      float r2 = dot(p, p);
      vec2 before = cloud(p * .8, false);
      float lit = exp(-2.2 * before.x - 3.2 * before.y) / (.035 + r2);
      vec3 glow = HYDROGEN + (OXYGEN * .8 + .10) * exp(-r2 * 8.);
      light += T * dt * lit * 1.3 * (glow * d.x * (.6 + 2.4 * d.x) + vec3(.30, .5, 1.) * d.y * .06);
      T *= exp(-dt * (d.x * .8 + d.y * 16.) * vec3(.75, 1., 1.32));
    }
  }
  o = vec4(light * uIn, (1. - lum(T)) * uIn);
}`;

/* Laid over the picture through a small filter that removes the marching grain. */
const OVERLAY = `
uniform sampler2D uT;
void main(){
  vec2 d = .667 / vec2(textureSize(uT, 0)); // four soft samples make an even 3 x 3 box
  o = .25 * (texture(uT, uv + d) + texture(uT, uv - d) + texture(uT, uv + vec2(d.x, -d.y)) + texture(uT, uv + vec2(-d.x, d.y)));
}`;

/* More stars around the end of the dive than the simulation could afford:
 * spread evenly over every scale, so that there are always some to pass. */
const LOCAL_VS = `
uniform mat4 uVP; uniform vec3 uAt; uniform float uFocal, uH900, uIn, uAhead; uniform sampler2D uCloud;
out vec3 vC;
void main(){
  float i = float(gl_VertexID);
  vec3 a = hash31(i + .5), b = hash31(i * 1.3 + 900.);
  float r = .08 + 4.2 * pow(a.x, .85), u = 2. * a.y - 1., t = TAU * a.z;
  vec3 p = vec3(sqrt(1. - u * u) * cos(t), u * .6, sqrt(1. - u * u) * sin(t)) * r;
  gl_Position = uVP * vec4(uAt + p, 1.);
  float ppk = uFocal / max(gl_Position.w, .02), giant = .01 / (.01 + b.x);
  float flux = 1.1e-3 * giant * ppk * ppk; flux = flux / (1. + flux / 20.);
  float s = clamp((1.4 + 1.5 * log2(1. + flux)) * uH900, 1.3, 30.);
  vec3 col = blackbody(b.y < .7 ? 7500. + 16000. * b.y : 3000. + 3500. * b.z);
  float veil = gl_Position.w > uAhead ? texture(uCloud, gl_Position.xy / gl_Position.w * .5 + .5).a : 0.;
  vC = col * flux * 3. * uH900 * uH900 / (s * s) * uIn * (1. - .92 * veil) * smoothstep(.03, .4, gl_Position.w);
  gl_PointSize = s;
}`;

/* The star at the very middle, with the cross that a telescope's mirror adds. */
const GIANT_VS = `
uniform mat4 uVP; uniform vec3 uAt; uniform float uAspect, uSize;
out vec2 vD;
void main(){
  vD = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  gl_Position = uVP * vec4(uAt, 1.);
  gl_Position.xy += vD * uSize * vec2(1. / uAspect, 1.) * gl_Position.w;
}`;
const GIANT_FS = `
uniform float uIn, uPx, uShimmer; in vec2 vD;
float spike(vec2 p){ p = abs(p); return exp(-p.y * p.y * uPx * uPx * .55) * pow(max(1. - p.x, 0.), 5.) * (.75 + .25 * cos(p.x * 90. + uShimmer)); }
void main(){
  float r = length(vD), fade = smoothstep(1., .3, r);
  vec3 c = vec3(.72, .86, 1.) * 40. * exp(-r * r * 2600.);
  c += vec3(.34, .60, 1.) * (.0042 / (r * r + .0011)) * fade * fade;
  c += vec3(.62, .80, 1.) * 1.9 * (spike(vD) + spike(vD.yx));
  c += vec3(.62, .80, 1.) * .5 * spike(rot(PI / 4.) * vD * 2.2);
  c += vec3(.55, .7, 1.) * .10 * exp(-pow((r - .13) * 34., 2.));
  o = vec4(c * uIn, 1.);
}`;

/* ----------------------------------------- the same forces, for the centres */

function mainPull(p) {
  const r2 = M.dot(p, p) + 1e-4, r = Math.sqrt(r2), b = BULGE.gm * (r2 + BULGE.soft ** 2) ** -1.5;
  const z = Math.hypot(p[1], DISC.b), s = DISC.a + z, d = DISC.gm * (p[0] ** 2 + p[2] ** 2 + s * s) ** -1.5, h = HALO.gm / (r * (r + HALO.a) ** 2);
  return [-p[0] * (b + d + h), -p[1] * (b + d * s / z + h), -p[2] * (b + d + h)];
}

function visitorPull(d, gm, scale) {
  const r = Math.sqrt(M.dot(d, d) + 0.6);
  return M.scale(d, -gm * (1 / (r * (r + scale) ** 2) + 0.03 / r ** 3));
}

/* How deep the main galaxy's gravity well is at radius r in the plane. */
const depth = r => BULGE.gm / Math.hypot(r, BULGE.soft) + DISC.gm / Math.hypot(r, DISC.a + DISC.b) + HALO.gm / (r + HALO.a);

/* Chandrasekhar's dynamical friction: the wake that a galaxy raises in the
 * other one's dark halo holds it back. Only the inner fifth of the visitor
 * counts, because its outskirts are soon stripped away. */
function friction({ x, v, gm }) {
  const r = Math.hypot(...x) + 1, speed = Math.hypot(...v) + 1e-3;
  const density = HALO.gm * HALO.a / (2 * Math.PI * r * (r + HALO.a) ** 3), X = speed / 0.23;
  const slower = M.clamp(X ** 3 / (1.33 + X ** 3)); // close to erf(X) - 2X exp(-X^2) / sqrt(pi)
  return M.scale(v, -4 * Math.PI * 0.2 * gm * density * 2.5 * slower / speed ** 3);
}

/* ---------------------------------------------------------------- the scene */

SFS.scene({
  id: 'galaxy', order: 1, span: 30, bloom: 0.1,
  orbit: { yaw: 0.5, pitch: 0.78, minPitch: -1.35, maxPitch: 1.35, drift: 0.012 },

  controls: [
    { type: 'button', id: 'visitor', label: 'Send a galaxy past', on() { SFS.byId.galaxy.cue(); } },
    {
      type: 'slider', id: 'mass', label: 'How heavy it is', min: 0.1, max: 1.5, step: 0.05, value: 0.5,
      format: v => Math.round(v * 100) + '% of this galaxy', on(v) { SFS.byId.galaxy.mass = v; },
    },
  ],

  async init(G) {
    this.G = G;
    this.random = M.rng(20261);
    this.mass = 0.5;
    this.myr = 0;
    this.visitors = [null, null, null];
    this.rows = this.gasRows = 0; // rows in use; the first step fills them
    this.view = { yaw: this.orbit.yaw, pitch: this.orbit.pitch, aspect: 1.6 };
    this.flash = { at: [0, 0, 0], left: 0 };
    this.visits = 0;
    this.spark = [0, 0, 0, 0];
    this.nextVisit = 4 * RATE;
    const sim = ['common', 'hash'];
    this.p = {
      stars: G.screen('galaxy stars', FIELD + STEP_STARS, { chunks: sim, outputs: 2 }),
      gas: G.screen('galaxy gas', FIELD + STEP_GAS, { chunks: sim, outputs: 2 }),
      deposit: G.shader('galaxy deposit', DEPOSIT_VS, DEPOSIT_FS),
      glow: G.shader('galaxy glow', GLOW_VS, GLOW_FS, { chunks: sim }),
      point: G.shader('galaxy points', POINT_VS, POINT_FS, { chunks: sim }),
      dust: G.shader('galaxy dust', DUST_VS, DUST_FS),
      bubble: G.shader('galaxy bubbles', BUBBLE_VS, BUBBLE_FS, { chunks: sim }),
      far: G.shader('galaxy far', FAR_VS, FAR_FS, { chunks: sim }),
      nebula: G.screen('galaxy nebula', NEBULA),
      overlay: G.screen('galaxy overlay', OVERLAY),
      local: G.shader('galaxy local', LOCAL_VS, POINT_FS, { chunks: ['common', 'hash', 'blackbody'] }),
      giant: G.shader('galaxy giant', GIANT_VS, GIANT_FS),
      structure: G.screen('galaxy structure', STRUCTURE),
      blur: G.screen('galaxy blur', BLUR),
      compose: G.screen('galaxy compose', COMPOSE, { chunks: ['common', 'hash'] }),
    };
    const state = { fmt: 'rgba32f', filter: 'nearest', count: 2 };
    this.stars = G.pair(W, ROWS, state);
    this.gas = G.pair(GAS_W, GAS_ROWS, state);
    this.grid = G.target(GRID, GRID);
    this.noise = await makeNoise(G);
    // Let the driver finish compiling in the background, so that the first frame does not stall.
    for (const program of Object.values(this.p)) while (!program.done()) await SFS.breathe();
  },

  step(dt, { z, q }) {
    const G = this.G, rows = TIER_ROWS[q], gasRows = TIER_GAS[q];
    const span = dt * RATE * (1 - 0.7 * M.smooth(0.25, 0.6, z)), n = Math.ceil(span / 0.6), h = span / n;
    // Rows that have been asleep at a lower tier start again as part of the disc.
    let from = Math.min(this.rows, rows), gasFrom = Math.min(this.gasRows, gasRows);
    G.clear(this.grid);
    // 700 square kpc of disc; the scale makes the grid read 1 at the mean density.
    if (gasFrom) G.drawIds(this.p.deposit, this.grid, { uP: this.gas.read.texs[0], uV: this.gas.read.texs[1], uMassEach: 700 / (2 * GRID_HALF / GRID) ** 2 / (gasFrom * GAS_W) }, { count: GAS_W * gasFrom, state: { blend: 'add' } });
    for (let i = 0; i < n; i++) {
      this.myr += h;
      this.moveVisitors(h);
      const field = Object.assign({ uH: h, uPattern: this.angle(ARM.speed), uBranches: this.angle(ARM.branches) }, this.visitorUniforms());
      this.advance(this.p.gas, this.gas, gasRows, Object.assign({ uGrid: this.grid, uSeed: this.random() * 97, uRows: gasFrom }, field));
      this.advance(this.p.stars, this.stars, rows, Object.assign({
        uGasP: this.gas.read.texs[0], uGasV: this.gas.read.texs[1], uGasRows: gasRows, uSeed: this.random() * 97, uRows: from,
        uSpark: this.spark, uNursery: [...this.focus(), 0.4],
      }, field));
      this.spark = [0, 0, 0, 0]; from = rows; gasFrom = gasRows;
    }
    this.rows = rows; this.gasRows = gasRows;
    if (this.visitors.some(v => v)) this.nextVisit = this.myr + 26 * RATE;
    else if (this.myr > this.nextVisit) this.sendVisitor(this.visits++ % 2 ? 0.85 : 1);
    this.flash.left = Math.max(0, this.flash.left - dt / 0.9);
  },

  /* How far something turning at `speed` has got by now. */
  angle(speed) { return (this.myr * speed) % (2 * Math.PI); },

  /* One pass over the rows in use. */
  advance(program, pair, rows, uniforms) {
    const gl = this.G.gl;
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, pair.w, rows);
    this.G.pass(program, pair.write, Object.assign({ uP: pair.read.texs[0], uV: pair.read.texs[1] }, uniforms));
    gl.disable(gl.SCISSOR_TEST);
    pair.swap();
  },

  /* ------------------------------------------------ the galaxies passing by */

  /* Work out where a visitor has to come from so that it passes closest to the
   * point `at` (in the disc plane), and set it on its way. */
  launch(at, tilt, slack) {
    let slot = this.visitors.findIndex(v => !v);
    if (slot < 0) slot = this.visitors.findIndex(v => Math.hypot(...v.x) > 40); // give up one that is out of sight
    if (slot < 0) return;
    const r0 = Math.hypot(at[0], at[2]) || 1, r = M.clamp(r0, 4, 24), e = r0 > 0.01 ? [at[0] / r0, 0, at[2] / r0] : [1, 0, 0];
    const mass = this.mass, gm = mass * HALO.gm, scale = 15 * Math.sqrt(mass / 0.5);
    // Along the disc's own rotation, leaning out of its plane by `tilt`.
    const along = [-e[2] * Math.cos(tilt), Math.sin(tilt), e[0] * Math.cos(tilt)];
    const escape = Math.sqrt(2 * (depth(r) + gm / (r + scale)));
    const v = { gm, scale, mass, x: M.scale(e, r), v: M.scale(along, escape * slack), age: 0, light: 1, isNew: true };
    const home = this.camera(Object.assign({}, this.view, { z: 0, zoom: 1 }));
    // Run it backwards from its closest approach to the edge of the picture.
    for (let i = 0; i < 700; i++) {
      this.drift(v, -0.6, []);
      const s = M.project(home.VP, v.x), d = M.dot(v.x, v.x);
      if (d > 2100 || (d > 420 && Math.max(Math.abs(s.x), Math.abs(s.y)) > 0.9)) break;
    }
    const n = M.norm([this.random() - 0.5, 0.9, this.random() - 0.5]);
    v.ex = M.norm(M.cross(n, [0.3, 0.1, 1])); v.ez = M.cross(v.ex, n);
    this.visitors[slot] = v;
    SFS.sound('whoosh', { v: 0.35 });
  },

  /* One leapfrog step of a galaxy's centre, seen from the main galaxy, which
   * is itself pulled along. */
  drift(v, h, others) {
    v.x = M.add(v.x, M.scale(v.v, h / 2));
    let a = M.sub(mainPull(v.x), visitorPull(M.scale(v.x, -1), v.gm, v.scale));
    for (const o of others) if (o && o !== v) a = M.sub(M.add(a, visitorPull(M.sub(v.x, o.x), o.gm, o.scale)), visitorPull(M.scale(o.x, -1), o.gm, o.scale));
    a = M.add(a, friction(v));
    v.v = M.add(v.v, M.scale(a, h));
    v.x = M.add(v.x, M.scale(v.v, h / 2));
  },

  /* Move them all, and notice when one has merged or gone. */
  moveVisitors(h) {
    this.visitors.forEach((v, i) => {
      if (!v) return;
      this.drift(v, h, this.visitors);
      v.age += h;
      const r = Math.hypot(...v.x), out = M.dot(v.x, v.v) > 0;
      if (!v.leaving && (r < 2.5 && Math.hypot(...v.v) < 0.3 || r > 80 && out || v.age > 1100)) {
        v.leaving = true;
        if (r < 5) SFS.sound('thump', { v: 0.6 });
      }
      if (!v.passed && out && r < 40) { v.passed = true; SFS.sound('swell', { v: 0.3 }); }
      // Its stars are part of this galaxy now, or far away: let its own pull fade.
      if (v.leaving) { const k = Math.exp(-h / 45); v.gm *= k; v.light *= k; if (v.light < 0.01) this.visitors[i] = null; }
    });
  },

  visitorUniforms() {
    const three = () => new Float32Array(9);
    const u = { uMass: new Float32Array(12), uScale: [1, 1, 1], uFrame: [0, 0, 0], uLaunch: [0, 0, 0], uAlive: [0, 0, 0], uVisV: three(), uVisX: three(), uVisZ: three() };
    this.visitors.forEach((v, i) => {
      if (!v) return;
      u.uMass.set([...v.x, v.gm], i * 4); u.uScale[i] = v.scale; u.uAlive[i] = v.gm;
      u.uFrame = M.add(u.uFrame, visitorPull(M.scale(v.x, -1), v.gm, v.scale));
      u.uVisV.set(v.v, i * 3); u.uVisX.set(v.ex, i * 3); u.uVisZ.set(v.ez, i * 3);
      if (v.isNew) { u.uLaunch[i] = 1; v.isNew = false; }
    });
    return u;
  },

  /* Where a point on the screen falls on the plane of the disc. */
  planePoint(cam, x, y) {
    const d = M.norm(M.add(cam.fwd, M.add(M.scale(cam.right, x * cam.aspect * cam.tanHalf), M.scale(cam.up, y * cam.tanHalf))));
    const t = -cam.eye[1] / d[1];
    return t > 0 && t < 400 ? M.add(cam.eye, M.scale(d, t)) : null;
  },

  cue() { this.sendVisitor(1); },

  /* A well-aimed visitor, moving the way the disc turns. `slack` is its speed
   * as a share of escape speed: 1 leaves again, 0.85 comes back and merges. */
  sendVisitor(slack) {
    // Closest beyond the far edge of the disc on a wide screen and beside it on
    // a tall one, so that it crosses the longer way.
    const tall = this.view.aspect < 1, cam = this.camera(Object.assign({}, this.view, { z: 0, zoom: 1 }));
    const p = this.planePoint(cam, tall ? 0.6 : 0.2, tall ? 0.1 : 0.5) || [1, 0, 0];
    this.launch(M.scale(M.norm(p), tall ? 11.5 : 13), 0.35, slack);
  },

  pointer(e) {
    if (e.type !== 'tap' || !this.cam) return false;
    const p = this.planePoint(this.cam, e.x, e.y);
    if (!p) return false;
    this.spark = [...p, 0.5];
    this.flash = { at: p, left: 1 };
    SFS.sound('chime', { v: 0.4, x: e.x, pitch: 0.7 });
    this.launch(p, M.lerp(0.2, 0.9, this.random()) * (this.random() < 0.5 ? -1 : 1), Math.hypot(...p) < 10 ? 0.85 : 0.96);
    return true;
  },

  /* The crest of an arm at radius r. The gas piles up a little ahead of the
   * wave's own trough: 0.3 radians, measured from the simulation. */
  inArm(r, side = 0) {
    const a = 0.3 + side + this.myr * ARM.speed - ARM.cot / 2 * Math.log(1 + r * r / ARM.bar ** 2);
    return [r * Math.cos(a), 0, r * Math.sin(a)];
  },

  focus() { return this.inArm(FOCUS_R); },

  camera(view) {
    const { z, aspect } = view, tall = M.smooth(1.3, 0.6, aspect);
    const half = Math.max(14.2, 15.2 / aspect * (1 - 0.12 * tall)) / view.zoom;
    const fov = M.lerp(0.42, 0.95, M.smooth(0, 0.6, z));
    const at = M.scale(this.focus(), M.smooth(0, 0.38, z));
    const cam = M.orbit({ yaw: view.yaw, pitch: view.pitch, dist: half / Math.tan(fov / 2), fov, aspect, at });
    // A telescope has no idea which way is up: lean the picture over.
    const roll = M.lerp(0.3, 0.75, tall), c = Math.cos(roll), s = Math.sin(roll), r = cam.right, u = cam.up;
    cam.right = M.add(M.scale(r, c), M.scale(u, s)); cam.up = M.add(M.scale(r, -s), M.scale(u, c));
    const R = new Float32Array([c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    cam.VP = M.mul(cam.P, M.mul(R, cam.V));
    return cam;
  },

  labels(view) {
    const a = 1 - M.smooth(0.1, 0.25, Math.abs(view.z)), out = [];
    if (a <= 0 || !this.cam) return out;
    const cam = this.camera(view), pin = (p, text, k = 1) => {
      const s = M.project(cam.VP, p);
      if (s.x > -0.95 && s.x < 0.72 && Math.abs(s.y) < 0.92) out.push({ x: s.x, y: s.y, text, a: a * k }); // the words go to the right
    };
    pin(this.focus(), 'new stars');
    const v = this.visitors.find(v => v && !v.leaving);
    if (v) pin(v.x, 'passing galaxy', M.smooth(0, 14, v.age));
    else pin(this.inArm(6.4, Math.PI), 'dust');
    return out;
  },

  readout() {
    const v = this.visitors.find(v => v && !v.leaving);
    if (v) return `Visitor ${Math.round(Math.hypot(...v.x) * KLY)},000 light-years away, ${Math.round(Math.hypot(...v.v) * KMS / 10) * 10} km/s`;
    if (this.myr % 280 > 140) {
      const turn = 2 * Math.PI * Math.sqrt(8 / -mainPull([8, 0, 0])[0]); // as far out as the Sun is in ours
      return `One turn takes ${Math.round(turn / 10) * 10} million years`;
    }
    return `${Math.round(this.myr / 10) * 10} million years later`;
  },

  /* Working pictures: starlight at a quarter of the size, dust at a half, the
   * nebula at a third, fine structure whole or, on lower tiers, at a half. */
  buffers(w, h, q) {
    const fine = q < 2 ? 2 : 1, key = `${w} ${h} ${fine}`, G = this.G;
    if (this.sized === key) return;
    this.sized = key;
    for (const t of [this.glow, this.dust, this.cloud, this.detail]) if (t) t.dispose();
    this.glow = G.pair(Math.ceil(w / 4), Math.ceil(h / 4));
    this.dust = G.target(Math.ceil(w / 2), Math.ceil(h / 2));
    this.cloud = G.target(Math.ceil(w / 3), Math.ceil(h / 3));
    this.detail = G.target(Math.ceil(w / fine), Math.ceil(h / fine));
  },

  render(view) {
    const G = this.G, p = this.p, T = view.target, cam = this.cam = this.camera(view), add = { blend: 'add' };
    this.view = { yaw: view.yaw, pitch: view.pitch, aspect: view.aspect };
    this.buffers(view.w, view.h, view.q);
    if (!this.rows) return;
    const [uP, uV] = this.stars.read.texs, focal = h => h / 2 / cam.tanHalf;
    const young = (this.rows - DISC0) >> 1, share = (ROWS - DISC0) / 2 / young; // fewer stars, each brighter
    const stars = { uP, uV, uVP: cam.VP, uH900: view.h / 900, uTime: view.time };

    G.clear(this.dust);
    G.drawIds(p.dust, this.dust, { uP: this.gas.read.texs[0], uV: this.gas.read.texs[1], uVP: cam.VP, uFocal: focal(this.dust.h), uEach: 560 / (this.gasRows * GAS_W) }, { count: this.gasRows * GAS_W, state: add });

    const soft = M.clamp(Math.sqrt(view.zoom), 0.3, 1);
    G.clear(this.glow.write);
    G.drawIds(p.glow, this.glow.write, Object.assign({}, stars, { uFocal: focal(this.glow.h), uMinPx: 1 + 1.5 * soft, uLight: 4.4e-4 * share }), { count: this.rows * W, state: add });
    this.glow.swap();
    for (const d of [[soft / this.glow.w, 0], [0, soft / this.glow.h]]) { G.pass(p.blur, this.glow.write, { uT: this.glow.read, uDir: d }); this.glow.swap(); }

    const cores = new Float32Array(12);
    this.visitors.forEach((v, i) => { if (v) cores.set([...v.x, v.light * M.smooth(0, 14, v.age) * Math.sqrt(v.mass / 0.5)], i * 4); });
    const flow = i => { const t = this.myr / 95 + i / 2, k = Math.floor(t); return [t - k, (k * 7 + i * 3) % 32]; };
    const ray = { uEye: cam.eye, uRight: cam.right, uUp: cam.up, uFwd: cam.fwd, uAspect: view.aspect, uTan: cam.tanHalf, uNoise: this.noise };
    const layers = { uGlow: this.glow.read, uDust: this.dust };
    G.pass(p.structure, this.detail, Object.assign({ uDetail: M.smooth(1.05, 2.5, view.zoom), uFlow: [...flow(0), ...flow(1)] }, layers, ray));
    G.pass(p.compose, T, Object.assign({ uStructure: this.detail, uPattern: this.angle(ARM.speed), uZoomOut: M.smooth(-0.02, -0.55, view.z), uCore: cores }, layers, ray));

    const screen = { uVP: cam.VP, uFocal: focal(view.h), uAspect: view.aspect, uH: view.h, uDust: this.dust, uAbove: Math.sign(cam.eye[1]) || 1 };
    G.drawIds(p.far, T, screen, { mode: 'strip', count: 4, instances: [1100, 1900, 2800][view.q], state: add });
    G.drawIds(p.bubble, T, Object.assign({ uP, uV, uNoise: this.noise }, screen), { mode: 'strip', count: 4, instances: young * W / CLUSTER, state: add });

    // One by one: `count` stars from every `stride`-th column, going up `step` rows at a time.
    const points = (first, step, stride, light, count) => G.drawIds(p.point, T, Object.assign({}, stars, screen, { uTwinkle: view.calm ? 0 : 0.35, uFirst: first, uRowStep: step, uStride: stride, uLight: light }), { count, state: add });
    points(DISC0, 2, 1, 3.4e-3 * share, young * W);
    points(HALO0, 1, 4, 0.05, 120); // globular clusters
    if (this.visitors.some(v => v)) points(0, 1, 2, 3e-3, HALO0 * W / 2);
    // Close in, the old gold stars can be told apart as well.
    const close = M.smooth(-0.05, 0.3, view.z);
    if (close > 0) points(DISC0 + 1, 2, 1, 1.3e-3 * close * share, young * W);
    this.renderDive(view, cam, screen, ray);
  },

  /* The star-forming region at the end of the dive. */
  renderDive(view, cam, screen, ray) {
    const G = this.G, p = this.p, T = view.target, near = M.smooth(-0.25, 0.25, view.z), at = this.focus(), add = { blend: 'add' };
    const star = (where, size, light) => G.drawIds(p.giant, T, { uVP: cam.VP, uAt: where, uAspect: view.aspect, uSize: size, uPx: size * view.h / 2, uIn: light, uShimmer: view.time * 2 }, { mode: 'strip', count: 4, state: add });
    if (near > 0) {
      G.pass(p.nebula, this.cloud, Object.assign({ uAt: at, uIn: near, uSteps: [14, 20, 30][view.q] }, ray));
      G.pass(p.overlay, T, { uT: this.cloud }, { blend: 'premul' });
      G.drawIds(p.local, T, { uVP: cam.VP, uAt: at, uFocal: screen.uFocal, uH900: view.h / 900, uIn: near, uCloud: this.cloud, uAhead: Math.hypot(...M.sub(cam.eye, at)) }, { count: [2500, 4500, 7000][view.q], state: add });
    }
    star(at, M.lerp(0.05, 0.62, M.smooth(-0.1, 0.62, view.z)), M.smooth(-0.1, 0.5, view.z));
    if (this.flash.left > 0) star(this.flash.at, 0.22, 0.7 * this.flash.left ** 3);
  },
});

/* A 64^3 block of tiling noise: soft clouds in red, thin ridges in green. */
async function makeNoise(G) {
  const N = 64, rnd = M.rng(77), sum = [new Float32Array(N ** 3), new Float32Array(N ** 3)];
  for (let period = 4, weight = 1; period <= 32; period *= 2, weight *= 0.55) {
    const step = N / period, lattice = Float32Array.from({ length: period ** 3 * 2 }, rnd);
    const cell = new Int16Array(N), next = new Int16Array(N), ease = new Float32Array(N);
    for (let i = 0; i < N; i++) { const t = (i % step) / step; cell[i] = i / step; next[i] = (cell[i] + 1) % period; ease[i] = t * t * (3 - 2 * t); }
    for (let c = 0; c < 2; c++) {
      const at = (x, y, z) => lattice[((z * period + y) * period + x) * 2 + c];
      for (let z = 0, i = 0; z < N; z++) {
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
          const X = ease[x], Y = ease[y], a = cell[x], b = next[x], d = cell[y], e = next[y];
          const lo = M.lerp(M.lerp(at(a, d, cell[z]), at(b, d, cell[z]), X), M.lerp(at(a, e, cell[z]), at(b, e, cell[z]), X), Y);
          const hi = M.lerp(M.lerp(at(a, d, next[z]), at(b, d, next[z]), X), M.lerp(at(a, e, next[z]), at(b, e, next[z]), X), Y);
          const v = M.lerp(lo, hi, ease[z]);
          sum[c][i] += weight * (c ? 1 - Math.abs(2 * v - 1) : v);
        }
      }
      await SFS.breathe();
    }
  }
  const data = new Uint8Array(N ** 3 * 4);
  // Both spread the same way about one half, so that thresholds are easy to choose.
  sum.forEach((field, c) => {
    let mean = 0, square = 0;
    for (const v of field) { mean += v / field.length; square += v * v / field.length; }
    const scale = 0.17 / Math.sqrt(square - mean * mean);
    field.forEach((v, i) => { data[i * 4 + c] = 255 * M.clamp(0.5 + (v - mean) * scale); });
  });
  return G.texture3D(N, N, N, { fmt: 'rgba8', wrap: 'repeat', data });
}

})();
