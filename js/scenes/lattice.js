/* The water molecules in the ice.
 *
 * What is computed. Molecular dynamics of 1,000 to 1,400 water molecules, the
 * number in the readout, in a Web Worker (about 450 where no worker may run).
 * The force law is mW, a model of water by Molinero and Moore (2009): every
 * molecule is one ball, balls attract each other, and every ball likes to have
 * its neighbours at the tetrahedral angle. Newton's equations are stepped 10
 * femtoseconds at a time, with a Langevin thermostat that keeps the temperature
 * you ask for. The start is a slab of perfect hexagonal ice (Ih), seen down its
 * six-fold axis, with an unfinished layer on top. It repeats sideways and is
 * open at the top, where molecules of vapour rain in and are built into the
 * crystal, which grows towards the viewer. Which molecules are linked follows
 * from how far apart they are, and the rings of six in the readout are counted
 * from those links, whatever state they are in.
 *
 * What is helped along. Left to itself, this ice would need hundreds of times
 * longer to freeze than anyone would watch. So there are helping hands:
 *  - below 0 C every molecule feels a pull towards a place in the lattice,
 *    weak once it is there, stronger while it is not. After a melt this pull
 *    climbs from the deep ice to the surface, and the rings come back with it;
 *  - a molecule that sits loosely on the surface is given a place at the edge
 *    of a terrace, where it has more neighbours, and is pulled there;
 *  - above 0 C the preference for the tetrahedral angle is weakened, by up to
 *    about a sixth, so that melting takes seconds of your time;
 *  - a finger heats a spot to about 1,200 kelvin for a moment.
 * mW does melt near 0 C all by itself, but because the helping hands change
 * over at 0 C as well, the melting point you see here is partly put in.
 *
 * What is simplified. mW has no hydrogens. The two on every oxygen are placed
 * by the ice rules (two to each oxygen, one on each link) and follow the links
 * as those break and form; they do not act on the motion. Below the simulated
 * layers the ice goes on as molecules that swing on springs, each for itself.
 * The vapour is far denser than real vapour. The balls are drawn far smaller
 * than the reach of real molecules, so that one can see in. One picosecond of
 * their time takes between half a second and one and a half seconds of yours.
 */
(() => {
'use strict';
const { clamp, lerp, smooth, orbit, project } = SFS.math;

/* ----------------------------------------------------------- the physics */

/* Runs in a Web Worker, so it may use nothing from outside itself. Lengths are
 * in angstroms, energies in kcal/mol, masses in g/mol; that makes the unit of
 * time 48.888 femtoseconds. The c axis of the ice points along +z, towards the
 * viewer, and x and y are periodic. */
function icePhysics(port) {
  // The mW water model: a Stillinger-Weber potential, Molinero and Moore 2009.
  const EPS = 6.189, SIGMA = 2.3925, LAMBDA = 23.15, CUT = 1.8 * SIGMA, A = 7.049556277, B = 0.6022245584, GAMMA = 1.2;
  const KB = 0.0019872041, MASS = 18.015, PS = 1000 / 48.8882, DT = 0.010 * PS;
  // Ice Ih with the bond length that mW settles on just below freezing.
  const BOND = 2.708, CELL = BOND * Math.sqrt(8 / 3), RISE = BOND * 4 / 3, PUCKER = BOND / 3;
  const SKIN = 0.9, REACH = CUT + SKIN, LINK_ON = 3.35, LINK_OFF = 3.75;
  const STORE = 0, VAPOUR = 1, ICE = 2, DEEP = 3; // what a molecule is doing
  const LAYERS = 18, FULL = 14;                   // room for bilayers, and how many there are at the start
  const SPRING = 12;                              // holds the deep molecules, gives them the same swing as mW
  // The three helping hands, all described in the header.
  const PULL = 3, FRONT = 3.6;                    // greatest force towards the lattice; how fast it climbs, angstroms per picosecond
  const SOFTEN = 4;                               // how much lambda drops at +60 C
  const SCALD = 1200;                             // kelvin, for a moment, under a finger

  let N, per, LX, LY, X, V, F, kind, site, occ, siteX, siteY, beside;
  let pull, numb, heat, order, fresh, nb, tie, flash, hold, aim, spin;
  let deepTop = 0, depth = 7, front = 1e9, rise = 0, condensed = 0, kelvin = 258, seed = 1, share = 1, ringAt = 0;
  let star = -1; // the molecule that the camera is on its way to: its hydrogens keep still while they can
  let act = new Int32Array(0), nAct = 0, pi, pj, nPair = 0, X0, next, stale = true;
  let nn, nj, nu, ng; // for the three-body term: who is near, in which direction, how strongly

  const rnd = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Langevin noise only needs the right mean and variance: three uniforms will do.
  const noise = () => 2 * (rnd() + rnd() + rnd() - 1.5);
  const wrapX = d => d - LX * Math.round(d / LX), wrapY = d => d - LY * Math.round(d / LY);

  /* Lattice sites. Site s of bilayer k: the first half of the numbers sit at
   * the tops of the rings, the second half at the bottoms, and the two halves
   * take turns to be the lower one. That alternation is what makes the ice
   * hexagonal, with open channels right through it. */
  const isUpper = (k, s) => ((s < per / 2 ? 0 : 1) ^ (k & 1)) === 1;
  const siteZ = (k, s) => k * RISE + (isUpper(k, s) ? PUCKER : 0);
  const taken = (k, s) => k >= 0 && k < LAYERS && occ[k * per + s] >= 0;
  const support = (k, s) => {
    let n = taken(isUpper(k, s) ? k + 1 : k - 1, s) ? 1 : 0;
    for (let q = 0; q < 3; q++) if (taken(k, beside[s * 3 + q])) n++;
    return n;
  };
  const away2 = (i, id) => {
    const s = id % per, k = (id - s) / per, dx = wrapX(X[i * 3] - siteX[s]), dy = wrapY(X[i * 3 + 1] - siteY[s]), dz = X[i * 3 + 2] - siteZ(k, s);
    return dx * dx + dy * dy + dz * dz;
  };
  const settle = (i, id) => { site[i] = id; occ[id] = i; };
  const release = i => { if (site[i] >= 0) occ[site[i]] = -1; site[i] = -1; };

  /* ---- links and hydrogens */

  const slotOf = (i, j) => { for (let a = i * 4; a < i * 4 + 4; a++) if (nb[a] === j) return a; return -1; };
  const freeSlot = i => slotOf(i, -1);
  const unlink = a => { nb[a] = -1; tie[a] = 0; flash[a] = 0; };
  const unlinkBoth = (i, a) => { const b = slotOf(nb[a], i); if (b >= 0) unlink(b); unlink(a); };
  const unlinkAll = i => {
    for (let a = i * 4; a < i * 4 + 4; a++) if (nb[a] >= 0) unlinkBoth(i, a);
    hold[i * 2] = hold[i * 2 + 1] = -1;
  };
  const holds = (i, j) => hold[i * 2] === j ? i * 2 : hold[i * 2 + 1] === j ? i * 2 + 1 : -1;

  function updateLinks(ps) {
    for (let p = 0; p < nPair; p++) {
      const i = pi[p], j = pj[p];
      if (kind[i] === DEEP && kind[j] === DEEP) continue;
      const dx = wrapX(X[j * 3] - X[i * 3]), dy = wrapY(X[j * 3 + 1] - X[i * 3 + 1]), dz = X[j * 3 + 2] - X[i * 3 + 2];
      if (dx * dx + dy * dy + dz * dz > LINK_ON * LINK_ON || slotOf(i, j) >= 0) continue;
      const a = freeSlot(i), b = freeSlot(j);
      if (a < 0 || b < 0) continue;
      nb[a] = j; nb[b] = i; tie[a] = tie[b] = 0.02; flash[a] = flash[b] = 1;
    }
    const grow = 1 - Math.exp(-ps / 0.12), fade = Math.exp(-ps / 0.35);
    for (let i = 0; i < N; i++) for (let a = i * 4; a < i * 4 + 4; a++) {
      const j = nb[a];
      if (j < 0) continue;
      flash[a] *= fade;
      if (kind[i] === DEEP && kind[j] === DEEP) { tie[a] += (1 - tie[a]) * grow; continue; }
      const dx = wrapX(X[j * 3] - X[i * 3]), dy = wrapY(X[j * 3 + 1] - X[i * 3 + 1]), dz = X[j * 3 + 2] - X[i * 3 + 2], r = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const want = r > LINK_OFF ? -0.6 : Math.min(1, (LINK_OFF - r) / 0.55);
      tie[a] += (want - tie[a]) * grow;
      if (tie[a] < 0.01) unlinkBoth(i, a);
    }
  }

  /* The ice rules: two hydrogens on every oxygen, one on every link. A
   * hydrogen whose link has broken looks for a link that has none. Where a
   * link has two hydrogens or none, a neighbour turns round, which hands the
   * mistake on, and so mistakes wander until they meet and cancel. Real ice
   * does this too (Bjerrum defects). */
  function updateHydrogens(ps) {
    const turn = 1 - Math.exp(-ps / 0.10);
    for (let i = 0; i < N; i++) {
      if (kind[i] === STORE) continue;
      const h = i * 2;
      for (let s = h; s < h + 2; s++) if (hold[s] >= 0 && slotOf(i, hold[s]) < 0) hold[s] = -1;
      for (let a = i * 4; a < i * 4 + 4; a++) {
        const j = nb[a];
        if (j < 0) continue;
        const mine = holds(i, j), its = holds(j, i);
        if (mine >= 0 && its >= 0) { if (i !== star && (j === star || rnd() < 0.5)) hold[mine] = -1; else hold[its] = -1; }
        else if (mine < 0 && its < 0) {
          const s = holds(i, -1);
          if (s >= 0) hold[s] = j; else if (i !== star && rnd() < 0.08) hold[h + (rnd() < 0.5 ? 0 : 1)] = j;
        }
      }
      if (kind[i] === VAPOUR) { tumble(i, ps); continue; }
      for (let s = 0; s < 2; s++) {
        const v = i * 6 + s * 3, w = i * 6 + (1 - s) * 3, j = hold[h + s];
        let x, y, z;
        if (j >= 0) { x = wrapX(X[j * 3] - X[i * 3]); y = wrapY(X[j * 3 + 1] - X[i * 3 + 1]); z = X[j * 3 + 2] - X[i * 3 + 2]; }
        else {
          // Nothing to hold: point into the widest gap, away from the links and from the other hydrogen.
          x = -aim[w]; y = -aim[w + 1]; z = -aim[w + 2] + 0.2;
          for (let a = i * 4; a < i * 4 + 4; a++) if (nb[a] >= 0) {
            const k = nb[a] * 3;
            x -= wrapX(X[k] - X[i * 3]) / BOND; y -= wrapY(X[k + 1] - X[i * 3 + 1]) / BOND; z -= (X[k + 2] - X[i * 3 + 2]) / BOND;
          }
        }
        // Keep the two about 105 degrees apart, as in the real molecule.
        const l = 1 / (Math.sqrt(x * x + y * y + z * z) || 1), dot = aim[v] * aim[w] + aim[v + 1] * aim[w + 1] + aim[v + 2] * aim[w + 2], push = 0.8 * (dot + 0.26);
        x = aim[v] + (x * l - aim[v] - push * aim[w]) * turn;
        y = aim[v + 1] + (y * l - aim[v + 1] - push * aim[w + 1]) * turn;
        z = aim[v + 2] + (z * l - aim[v + 2] - push * aim[w + 2]) * turn;
        const m = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
        aim[v] = x * m; aim[v + 1] = y * m; aim[v + 2] = z * m;
      }
    }
  }

  /* A free molecule turns freely about its own axis. */
  function tumble(i, ps) {
    const x = spin[i * 3], y = spin[i * 3 + 1], z = spin[i * 3 + 2], w = Math.sqrt(x * x + y * y + z * z) || 1;
    const ux = x / w, uy = y / w, uz = z / w, c = Math.cos(w * ps), s = Math.sin(w * ps);
    for (let v = i * 6; v < i * 6 + 6; v += 3) {
      const a = aim[v], b = aim[v + 1], d = aim[v + 2], k = (ux * a + uy * b + uz * d) * (1 - c);
      aim[v] = a * c + (uy * d - uz * b) * s + ux * k; aim[v + 1] = b * c + (uz * a - ux * d) * s + uy * k; aim[v + 2] = d * c + (ux * b - uy * a) * s + uz * k;
    }
  }

  /* Rings of six, really counted: how many pairs of neighbours of molecule i
   * are the two ends of a chain j-a-b-c-k that closes a six-ring through i,
   * with no shorter way round. Every molecule inside perfect ice scores 6 of 6
   * and one on a flat face 3 of 3. */
  const mark = [];
  function ringPairs(i) {
    let n = 0;
    for (let p = i * 4; p < i * 4 + 3; p++) {
      const j = nb[p];
      if (j < 0) continue;
      mark.length = 0;
      for (let a = j * 4; a < j * 4 + 4; a++) if (nb[a] >= 0 && nb[a] !== i) mark.push(nb[a]);
      const near = mark.length;
      for (let m = 0; m < near; m++) for (let a = mark[m] * 4; a < mark[m] * 4 + 4; a++) if (nb[a] >= 0 && nb[a] !== j && nb[a] !== i) mark.push(nb[a]);
      for (let q = p + 1; q < i * 4 + 4; q++) {
        const k = nb[q];
        if (k < 0) continue;
        let short = false, six = false;
        for (let a = k * 4; a < k * 4 + 4; a++) {
          const c = nb[a];
          if (c < 0 || c === i) continue;
          const at = mark.indexOf(c);
          if (at >= 0) short = true; // four or five in the ring
          for (let b = c * 4; b < c * 4 + 4 && !six; b++) if (nb[b] >= 0 && nb[b] !== k && mark.indexOf(nb[b], near) >= 0) six = true;
        }
        if (six && !short) n++;
      }
    }
    return n;
  }

  /* ---- forces */

  function findPairs() {
    nAct = 0;
    let lo = 1e9, hi = -1e9;
    for (let i = 0; i < N; i++) {
      if (kind[i] === STORE || (kind[i] === DEEP && site[i] < deepTop * per)) continue;
      act[nAct++] = i;
      X[i * 3] = wrapX(X[i * 3]); X[i * 3 + 1] = wrapY(X[i * 3 + 1]);
      const z = X[i * 3 + 2]; if (z < lo) lo = z; if (z > hi) hi = z;
      X0[i * 3] = X[i * 3]; X0[i * 3 + 1] = X[i * 3 + 1]; X0[i * 3 + 2] = z;
    }
    const cx = Math.max(3, Math.floor(LX / REACH)), cy = Math.max(3, Math.floor(LY / REACH)), cz = Math.max(1, Math.floor((hi - lo) / REACH));
    const sz = cz / (hi - lo + 1e-6);
    const head = new Int32Array(cx * cy * cz).fill(-1);
    const cellOf = (x, n, L) => { const c = Math.floor((x / L + 0.5) * n); return ((c % n) + n) % n; };
    for (let a = 0; a < nAct; a++) {
      const i = act[a], c = (Math.min(cz - 1, Math.floor((X[i * 3 + 2] - lo) * sz)) * cy + cellOf(X[i * 3 + 1], cy, LY)) * cx + cellOf(X[i * 3], cx, LX);
      next[i] = head[c]; head[c] = i;
    }
    nPair = 0;
    const R2 = REACH * REACH;
    for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) {
      const c = (z * cy + y) * cx + x;
      for (let q = 0; q < 14; q++) {
        // Half of the 26 neighbouring cells, and the cell itself.
        const n = 13 + q, ox = n % 3 - 1, oy = Math.floor(n / 3) % 3 - 1, oz = Math.floor(n / 9) - 1;
        if (z + oz >= cz) continue;
        const d = ((z + oz) * cy + (y + oy + cy) % cy) * cx + (x + ox + cx) % cx;
        for (let i = head[c]; i >= 0; i = next[i]) for (let j = q === 0 ? next[i] : head[d]; j >= 0; j = next[j]) {
          const dx = wrapX(X[j * 3] - X[i * 3]), dy = wrapY(X[j * 3 + 1] - X[i * 3 + 1]), dz = X[j * 3 + 2] - X[i * 3 + 2];
          if (dx * dx + dy * dy + dz * dz < R2 && nPair < pi.length) { pi[nPair] = i; pj[nPair++] = j; }
        }
      }
    }
    stale = false;
  }

  const NEAR = 24; // the most neighbours that the three-body sum looks at
  function forces() {
    for (let a = 0; a < nAct; a++) { const i = act[a]; F[i * 3] = F[i * 3 + 1] = F[i * 3 + 2] = 0; nn[i] = 0; }
    const C2 = CUT * CUT;
    for (let p = 0; p < nPair; p++) {
      const i = pi[p], j = pj[p];
      let dx = X[j * 3] - X[i * 3], dy = X[j * 3 + 1] - X[i * 3 + 1]; const dz = X[j * 3 + 2] - X[i * 3 + 2];
      if (dx > LX * 0.5) dx -= LX; else if (dx < -LX * 0.5) dx += LX;
      if (dy > LY * 0.5) dy -= LY; else if (dy < -LY * 0.5) dy += LY;
      const r2 = dx * dx + dy * dy + dz * dz;
      if (r2 >= C2) continue;
      // Two very hot molecules can get closer than the potential was made for: hold it finite there.
      const r = Math.max(Math.sqrt(r2), 1.7), ir = 1 / r, w = 1 / (r - CUT - 1e-9), sw = SIGMA * w;
      if (sw < -30) continue;
      const e2 = Math.exp(sw), e3 = Math.exp(GAMMA * sw), s2 = SIGMA * SIGMA * ir * ir, s4 = B * s2 * s2;
      const f = A * EPS * e2 * (-4 * s4 * ir - (s4 - 1) * sw * w) * ir, ux = dx * ir, uy = dy * ir, uz = dz * ir;
      F[i * 3] += f * dx; F[i * 3 + 1] += f * dy; F[i * 3 + 2] += f * dz;
      F[j * 3] -= f * dx; F[j * 3 + 1] -= f * dy; F[j * 3 + 2] -= f * dz;
      const dg = -GAMMA * sw * w * e3;
      if (nn[i] < NEAR) { const a = i * NEAR + nn[i]++, b = a * 3; nj[a] = j; nu[b] = ux; nu[b + 1] = uy; nu[b + 2] = uz; ng[b] = e3; ng[b + 1] = dg; ng[b + 2] = ir; }
      if (nn[j] < NEAR) { const a = j * NEAR + nn[j]++, b = a * 3; nj[a] = i; nu[b] = -ux; nu[b + 1] = -uy; nu[b + 2] = -uz; ng[b] = e3; ng[b + 1] = dg; ng[b + 2] = ir; }
    }
    // The three-body term: every pair of neighbours wants the tetrahedral angle.
    const LE = (LAMBDA - SOFTEN * Math.min(1, Math.max(0, (kelvin - 273) / 60))) * EPS;
    for (let q = 0; q < nAct; q++) {
      const i = act[q], a0 = i * NEAR, a1 = a0 + nn[i];
      let fx = 0, fy = 0, fz = 0;
      for (let a = a0; a < a1; a++) {
        const b = a * 3, ax = nu[b], ay = nu[b + 1], az = nu[b + 2], ga = ng[b], da = ng[b + 1], ia = ng[b + 2], j = nj[a] * 3;
        let gx = 0, gy = 0, gz = 0;
        for (let c = a + 1; c < a1; c++) {
          const d = c * 3, gc = ng[d], gg = ga * gc;
          if (gg < 1e-7) continue;
          const cx = nu[d], cy = nu[d + 1], cz = nu[d + 2], cos = ax * cx + ay * cy + az * cz, t = cos + 1 / 3;
          const s = 2 * LE * t * gg, u = LE * t * t, pa = s * ia, ra = u * da * gc - pa * cos, pc = s * ng[d + 2], rc = u * ng[d + 1] * ga - pc * cos;
          gx -= pa * cx + ra * ax; gy -= pa * cy + ra * ay; gz -= pa * cz + ra * az;
          const hx = pc * ax + rc * cx, hy = pc * ay + rc * cy, hz = pc * az + rc * cz, k = nj[c] * 3;
          F[k] -= hx; F[k + 1] -= hy; F[k + 2] -= hz;
          fx += hx; fy += hy; fz += hz;
        }
        F[j] += gx; F[j + 1] += gy; F[j + 2] += gz;
        fx -= gx; fy -= gy; fz -= gz;
      }
      F[i * 3] += fx; F[i * 3 + 1] += fy; F[i * 3 + 2] += fz;
    }
  }

  /* ---- one time step: a Langevin integrator (BAOAB splitting) */

  function step() {
    const half = DT / 2, im = half / MASS, floor = (deepTop + 1) * RISE - 1.2;
    const cIce = Math.exp(-DT / (0.35 * PS)), cHot = Math.exp(-DT / (0.12 * PS)), cGas = Math.exp(-DT / (40 * PS)), vt = Math.sqrt(KB * kelvin / MASS);
    const sIce = vt * Math.sqrt(1 - cIce * cIce), sHot = Math.sqrt(KB * SCALD / MASS * (1 - cHot * cHot)), sGas = vt * Math.sqrt(1 - cGas * cGas);
    let far = 0;
    for (let i = 0; i < N; i++) {
      const k = kind[i];
      if (k === STORE) continue;
      const c = k === VAPOUR ? cGas : numb[i] > 0 ? cHot : cIce, s = k === VAPOUR ? sGas : numb[i] > 0 ? sHot : sIce;
      for (let a = i * 3; a < i * 3 + 3; a++) {
        V[a] += im * F[a];
        X[a] += half * V[a];
        V[a] = V[a] * c + s * noise();
        X[a] += half * V[a];
      }
      if (k !== DEEP) { const dx = X[i * 3] - X0[i * 3], dy = X[i * 3 + 1] - X0[i * 3 + 1], dz = X[i * 3 + 2] - X0[i * 3 + 2]; far = Math.max(far, dx * dx + dy * dy + dz * dz); }
    }
    if (stale || far > SKIN * SKIN * 0.25) findPairs();
    forces();
    for (let i = 0; i < N; i++) {
      const k = kind[i], a = i * 3;
      if (k === STORE) continue;
      if (k !== VAPOUR) {
        const s = site[i] % per, dx = wrapX(siteX[s] - X[a]), dy = wrapY(siteY[s] - X[a + 1]), dz = siteZ((site[i] - s) / per, s) - X[a + 2];
        if (k === DEEP) {
          // The topmost deep layer also feels the live ice above it, so that no energy is made at the border.
          const g = site[i] >= deepTop * per ? 1 : 0;
          F[a] = g * F[a] + SPRING * dx; F[a + 1] = g * F[a + 1] + SPRING * dy; F[a + 2] = g * F[a + 2] + SPRING * dz;
        } else {
          // The helping hand: see the header. Never more than PULL, however far there is to go.
          const h = pull[i] * PULL / Math.sqrt(dx * dx + dy * dy + dz * dz + 0.7);
          F[a] += h * dx; F[a + 1] += h * dy; F[a + 2] += h * dz;
          if (X[a + 2] < floor) F[a + 2] += 6 * (floor - X[a + 2]);
        }
      }
      V[a] += im * F[a]; V[a + 1] += im * F[a + 1]; V[a + 2] += im * F[a + 2];
    }
  }

  /* ---- growing, evaporating, and who belongs where */

  /* The best empty place for a molecule at (x, y, z): near by, and above all
   * with as many neighbours as possible. That is how a real face grows, along
   * the edges of its terraces. */
  function findSite(i, range) {
    let best = -1, cost = range;
    const k0 = Math.max(deepTop + 1, Math.floor(X[i * 3 + 2] / RISE) - 2);
    for (let k = k0; k < Math.min(LAYERS, k0 + 5); k++) for (let s = 0; s < per; s++) {
      const id = k * per + s;
      if (occ[id] >= 0) continue;
      const n = support(k, s);
      if (!n || (n < 2 && isUpper(k, s))) continue;
      const c = Math.sqrt(away2(i, id)) - 7 * (n - 1);
      if (c < cost) { cost = c; best = id; }
    }
    return best;
  }

  function exchange(ps, landed) {
    const surface = condensed / per * RISE, cold = Math.min(1, Math.max(0, (273 - kelvin) / 5));
    let flying = 0, store = -1;
    condensed = 0;
    for (let i = 0; i < N; i++) {
      if (kind[i] === STORE) { store = i; continue; }
      if (kind[i] === DEEP) { condensed++; continue; }
      const a = i * 3;
      let near = 0;
      for (let q = i * NEAR; q < i * NEAR + nn[i]; q++) if (ng[q * 3 + 2] > 1 / 3.7 && kind[nj[q]] !== VAPOUR) near++;
      if (kind[i] === VAPOUR) {
        flying++;
        const s = near ? findSite(i, 40) : -1;
        if (s >= 0) { kind[i] = ICE; settle(i, s); pull[i] = 0.3; numb[i] = 0; fresh[i] = 1; condensed++; }
        else if (X[a + 2] > surface + 36 || X[a + 2] < surface - 14) { kind[i] = STORE; unlinkAll(i); stale = true; }
        continue;
      }
      condensed++;
      if (!near && X[a + 2] > surface - 3) { kind[i] = VAPOUR; release(i); unlinkAll(i); continue; }
      // The pull waits for the cold, for the freezing front to come by, and for a kicked molecule to have had its fling.
      numb[i] = Math.max(0, numb[i] - ps);
      const d2 = away2(i, site[i]), goal = numb[i] > 0 || X[a + 2] > front ? 0 : cold * (d2 > 0.6 ? 1 : 0.12);
      pull[i] += (goal - pull[i]) * (1 - Math.exp(-ps / (goal > pull[i] ? 0.5 : 0.15)));
      if (fresh[i] && d2 < 0.5 && tieSum(i) > 1.4) {
        // It has found its place: its new links flash and the page may play a tick.
        fresh[i] = 0; landed.push(X[a], X[a + 1], X[a + 2]);
        for (let q = i * 4; q < i * 4 + 4; q++) if (nb[q] >= 0) { flash[q] = 1; const b = slotOf(nb[q], i); if (b >= 0) flash[b] = 1; }
      }
      // A molecule that sits loosely on the surface slides about on it until it finds the edge of a terrace.
      if (cold > 0 && X[a + 2] > surface - 6 && rnd() < ps * 2 && loose(i)) { const s = site[i]; release(i); const better = findSite(i, 40); settle(i, better < 0 ? s : better); }
    }
    // Fresh vapour, from beyond the edge of the picture.
    if (store >= 0 && flying < (kelvin < 273 ? 32 : condensed < (FULL + 1) * per ? 6 : 0) && rnd() < ps * 8) launch(store, surface + 26 + 6 * rnd());
    // Neighbours that sit nearer to each other's places than to their own trade places on paper.
    for (let p = 0; p < nPair; p++) {
      const i = pi[p], j = pj[p];
      if (kind[i] !== ICE || kind[j] !== ICE) continue;
      const a = site[i], b = site[j];
      if (away2(i, b) + away2(j, a) < away2(i, a) + away2(j, b) - 0.05) { site[i] = b; site[j] = a; occ[b] = i; occ[a] = j; }
    }
    // While it is cold the front climbs from the deep ice to the surface; heat sends it back down.
    if (kelvin < 273) front = Math.min(front + ps * FRONT * cold, surface + 40); else front = (deepTop + 1) * RISE;
  }
  const loose = i => { const s = site[i] % per; return support((site[i] - s) / per, s) < 3; };
  const tieSum = i => tie[i * 4] + tie[i * 4 + 1] + tie[i * 4 + 2] + tie[i * 4 + 3];

  /* The highest layer that is as good as complete, with everything below it. */
  function wholeLayers() {
    const n = new Int32Array(LAYERS);
    for (let i = 0; i < N; i++) if (site[i] >= 0) n[Math.floor(site[i] / per)]++;
    let k = deepTop; while (k + 1 < LAYERS && n[k + 1] > per * 0.97) k++;
    return k;
  }

  function launch(i, z) {
    const vt = Math.sqrt(KB * 258 / MASS), a = i * 3;
    kind[i] = VAPOUR; site[i] = -1; pull[i] = 0; heat[i] = 0; order[i] = 0; numb[i] = 0;
    X[a] = (rnd() - 0.5) * LX; X[a + 1] = (rnd() - 0.5) * LY; X[a + 2] = z;
    V[a] = vt * noise() * 0.6; V[a + 1] = vt * noise() * 0.6; V[a + 2] = -vt * (0.8 + 0.9 * rnd());
    F[a] = F[a + 1] = F[a + 2] = 0;
    for (let q = 0; q < 3; q++) spin[a + q] = noise() * 2.2;
    stale = true;
  }

  /* Deep down the molecules only swing about their places, and as the crystal
   * grows the border between that and the full simulation rises with it. When
   * two whole layers have grown, one full period of the ice, the lowest two go
   * back to being vapour and everything moves down by exactly that much. */
  function moveBorder() {
    const want = Math.max(1, Math.floor(condensed / per) - 1 - depth);
    if (want !== deepTop && (want < deepTop || share > 0.8)) { deepTop = want; stale = true; }
    for (let i = 0; i < N; i++) {
      if (kind[i] === ICE && site[i] < (deepTop + 1) * per && away2(i, site[i]) < 0.8) { kind[i] = DEEP; stale = true; }
      else if (kind[i] === DEEP && site[i] >= (deepTop + 1) * per) { kind[i] = ICE; pull[i] = 0.12; stale = true; }
    }
    if (condensed < (FULL + 2) * per) return;
    for (let i = 0; i < N; i++) {
      if (kind[i] === STORE) continue;
      X[i * 3 + 2] -= 2 * RISE;
      if (site[i] >= 0) occ[site[i]] = -1;
      if (kind[i] !== VAPOUR && site[i] < 2 * per) { kind[i] = STORE; site[i] = -1; unlinkAll(i); condensed--; }
    }
    for (let i = 0; i < N; i++) if (site[i] >= 0) settle(i, site[i] - 2 * per);
    deepTop -= 2; rise += 2 * RISE; front -= 2 * RISE; stale = true;
  }

  function kick(k) {
    for (let i = 0; i < N; i++) {
      if (kind[i] !== ICE) continue;
      const dx = wrapX(X[i * 3] - k.x), dy = wrapY(X[i * 3 + 1] - k.y), dz = X[i * 3 + 2] - k.z, r = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (r > k.r) continue;
      numb[i] = 0.8 + 0.9 * (1 - r / k.r); pull[i] = 0;
    }
  }

  /* ---- setting up */

  function build(m) {
    seed = m.seed; depth = m.depth;
    LX = m.nx * CELL; LY = m.ny * CELL * Math.sqrt(3); per = 4 * m.nx * m.ny;
    N = Math.ceil(((FULL + 2) * per + 64) / 128) * 128; // whole rows of the texture on the other side
    const R = CELL / Math.sqrt(3);
    siteX = new Float64Array(per); siteY = new Float64Array(per); beside = new Int32Array(per * 3);
    for (let q = 0, s = 0; q < m.ny; q++) for (let p = 0; p < m.nx; p++) for (let c = 0; c < 2; c++, s++) {
      // (x, y) is the middle of a ring, seen down the axis; its top corner is one site, its bottom corner another.
      const x = (p + c / 2) * CELL, y = (q + c / 2) * CELL * Math.sqrt(3);
      siteX[s] = siteX[s + per / 2] = wrapX(x); siteY[s] = wrapY(y + R); siteY[s + per / 2] = wrapY(y - R);
    }
    // The three sites next to each one all belong to the other half.
    for (let s = 0; s < per; s++) for (let t = s < per / 2 ? per / 2 : 0, n = 0, e = t + per / 2; t < e; t++) {
      if (Math.hypot(wrapX(siteX[s] - siteX[t]), wrapY(siteY[s] - siteY[t])) < R * 1.1) beside[s * 3 + n++] = t;
    }
    X = new Float64Array(N * 3); V = new Float64Array(N * 3); F = new Float64Array(N * 3); X0 = new Float64Array(N * 3);
    kind = new Uint8Array(N); fresh = new Uint8Array(N); site = new Int32Array(N).fill(-1); occ = new Int32Array(per * LAYERS).fill(-1);
    pull = new Float32Array(N); numb = new Float32Array(N); heat = new Float32Array(N); order = new Float32Array(N);
    nb = new Int32Array(N * 4).fill(-1); tie = new Float32Array(N * 4); flash = new Float32Array(N * 4);
    hold = new Int32Array(N * 2).fill(-1); aim = new Float32Array(N * 6); spin = new Float32Array(N * 3);
    act = new Int32Array(N); next = new Int32Array(N); pi = new Int32Array(N * 24); pj = new Int32Array(N * 24);
    nn = new Int32Array(N); nj = new Int32Array(N * NEAR); nu = new Float64Array(N * NEAR * 3); ng = new Float64Array(N * NEAR * 3);
    deepTop = Math.max(1, FULL - 1 - depth); kelvin = m.kelvin;
    const vt = Math.sqrt(KB * kelvin / MASS);
    // The whole layers, then a terrace on top of them, one island that has begun to spread.
    let i = 0;
    const put = id => {
      const s = id % per, k = (id - s) / per;
      [siteX[s], siteY[s], siteZ(k, s)].forEach((x, a) => { X[i * 3 + a] = x + 0.12 * noise(); V[i * 3 + a] = vt * noise(); });
      kind[i] = k <= deepTop ? DEEP : ICE; pull[i] = 0.12; order[i] = 1;
      settle(i++, id);
    };
    for (let id = 0; id < FULL * per; id++) put(id);
    const top = []; for (let s = 0; s < per; s++) top.push(s);
    const from = s => Math.hypot(wrapX(siteX[s] - LX * 0.36), wrapY(siteY[s] + LY * 0.12));
    top.sort((a, b) => from(a) - from(b)).slice(0, Math.round(per * 0.42)).forEach(s => put(FULL * per + s));
    condensed = i;
    for (let q = 0; q < 32; q++) launch(i + q, condensed / per * RISE + 5 + q);
    // Links between neighbouring sites.
    for (let id = 0; id < FULL * per + per; id++) {
      const me = occ[id], s = id % per, k = (id - s) / per;
      if (me < 0) continue;
      const join = o => { const a = freeSlot(me), b = freeSlot(o); nb[a] = o; nb[b] = me; tie[a] = tie[b] = 1; };
      if (s < per / 2) for (let q = 0; q < 3; q++) { const o = occ[k * per + beside[s * 3 + q]]; if (o >= 0) join(o); }
      if (isUpper(k, s) && k + 1 < LAYERS && occ[id + per] >= 0) join(occ[id + per]);
    }
    orientHydrogens(i);
    for (let q = 0; q < 60; q++) updateHydrogens(0.05);
    findPairs(); forces();
  }

  /* Give every link one hydrogen and every oxygen two. Walk along links that
   * have not been used yet until stuck, and point each link the way of the
   * walk: every molecule is then left as often as it is entered. The order is
   * random, as it is in real ice. */
  function orientHydrogens(n) {
    const used = new Uint8Array(N * 4);
    const walk = start => {
      for (let i = start; ;) {
        const open = [];
        for (let a = i * 4; a < i * 4 + 4; a++) if (nb[a] >= 0 && !used[a]) open.push(a);
        if (!open.length) return;
        const a = open[Math.floor(rnd() * open.length)], j = nb[a], s = holds(i, -1);
        used[a] = used[slotOf(j, i)] = 1;
        if (s >= 0) hold[s] = j;
        i = j;
      }
    };
    // Molecules with a loose end first, so that the walks begin and end at the faces.
    for (let i = 0; i < n; i++) if (freeSlot(i) >= 0) walk(i);
    for (let i = 0; i < n; i++) walk(i);
    for (let i = 0; i < N; i++) for (let q = 0; q < 2; q++) {
      const v = i * 6 + q * 3, x = noise(), y = noise(), z = noise(), l = 1 / (Math.hypot(x, y, z) || 1);
      aim[v] = x * l; aim[v + 1] = y * l; aim[v + 2] = z * l;
    }
  }

  /* ---- talking to the page */

  /* Five groups of four numbers for every molecule: position and warmth, the
   * two directions of the hydrogens, with orderliness and kind, the four
   * partners (number + strength of the link) and how new each link is. */
  function pack() {
    const out = new Float32Array(N * 20);
    for (let i = 0; i < N; i++) {
      const o = i * 20;
      for (let a = 0; a < 3; a++) { out[o + a] = X[i * 3 + a]; out[o + 4 + a] = aim[i * 6 + a]; out[o + 8 + a] = aim[i * 6 + 3 + a]; }
      out[o + 3] = Math.min(2, Math.max(0, (heat[i] - 2 * kelvin) / 500)); // only what is far hotter than its surroundings
      out[o + 7] = order[i]; out[o + 11] = kind[i];
      for (let a = 0; a < 4; a++) { const n = nb[i * 4 + a]; out[o + 12 + a] = n < 0 ? -1 : n + 0.9 * Math.max(0, Math.min(1, tie[i * 4 + a])); out[o + 16 + a] = flash[i * 4 + a]; }
    }
    return out;
  }

  /* Count rings for a sixth of the molecules at a time; it is only a readout and a tint. */
  function measure() {
    ringAt = (ringAt + 1) % 6;
    let n = 0, good = 0;
    for (let i = ringAt; i < N; i += 6) {
      if (kind[i] === STORE || kind[i] === VAPOUR) { order[i] = 0; continue; }
      const ok = kind[i] === DEEP || ringPairs(i) >= 3 ? 1 : 0;
      order[i] += (ok - order[i]) * 0.35;
      if (kind[i] === ICE) { n++; good += ok; }
    }
    if (n) share += (good / n - share) * 0.12;
  }

  function run(m) {
    const ps = m.steps * DT / PS, landed = [];
    kelvin = m.kelvin; depth = m.depth; star = m.star;
    m.kicks.forEach(kick);
    for (let n = 0; n < m.steps; n++) step();
    const warm = 1 - Math.exp(-ps / 0.15);
    let live = 0;
    for (let i = 0; i < N; i++) {
      if (kind[i] === ICE) live++;
      const a = i * 3, ke = MASS * (V[a] * V[a] + V[a + 1] * V[a + 1] + V[a + 2] * V[a + 2]) / (3 * KB);
      heat[i] += ((kind[i] === ICE ? ke : 0) - heat[i]) * warm;
    }
    exchange(ps, landed); moveBorder(); updateLinks(ps); updateHydrogens(ps); measure();
    const data = pack();
    port.postMessage({ data, steps: m.steps, rise, level: condensed / per * RISE, crest: (wholeLayers() + 1) * RISE, share, live, landed }, [data.buffer]);
  }

  port.onmessage = e => {
    const m = e.data;
    if (m.nx) { build(m); m.steps = 1; m.kicks = []; m.star = -1; }
    run(m);
  };
}

/* ------------------------------------------------------------- the shaders */

const RO = 0.66, RH = 0.33, OH = 0.66; // drawn sizes, in angstroms: oxygen, hydrogen, and how far apart they sit
const ROW = 128;                       // molecules in one row of the state texture

/* Where a molecule is now: between the last two frames from the worker, and the
 * short way round where it has crossed the periodic edge. */
const FETCH = `
uniform sampler2D uA, uB;
uniform vec4 uBox;     // width, height, how far between the two frames, how much the older one has to come down
uniform vec4 uStar;    // the molecule that the camera is going to: its number, how still it is held, which hydrogen
uniform vec3 uStarO, uStarH;
uniform vec3 uEye;
uniform mat4 uVP;
uniform vec4 uLens;    // focus distance, aperture, size of a pixel at distance 1, depth below which all is fog
uniform float uLevel;
vec4 T(sampler2D t, int id, int k){ return texelFetch(t, ivec2((id % ${ROW}) * 5 + k, id / ${ROW}), 0); }
vec3 between(vec3 d){ d.xy -= uBox.xy * round(d.xy / uBox.xy); return d; }
vec3 place(int id){
  vec3 b = T(uB, id, 0).xyz, a = T(uA, id, 0).xyz; a.z -= uBox.w;
  vec3 p = b + between(a - b) * (1. - uBox.z);
  if (id == int(uStar.x)) p += between(uStarO - p) * uStar.y;
  return p;
}
vec3 hydrogen(int id, int k){
  vec3 h = normalize(mix(T(uA, id, k).xyz, T(uB, id, k).xyz, uBox.z) + 1e-5);
  if (id == int(uStar.x) && k == int(uStar.z)) h = normalize(mix(h, uStarH, uStar.y));
  return h;
}
float blur(float d){ return uLens.y * abs(d - uLens.x) + uLens.z * d * .75; }
// The lamp catches the face of the crystal the way it would catch a window: bright on one side, falling away to the other.
float sheen(vec3 p){ vec3 r = normalize(p - uEye); r.z = -r.z; float s = max(dot(r, vec3(-.35, .42, .837)), 0.); return .16 + 1.25 * pow(s, 9.); }
// Fog hides the deep layers. Far from the axis the walls of the tunnels do so much sooner. Seen at a slant, distance hides the rest.
float fogAt(vec3 p){
  float away = distance(uEye, p), depth = max(uLevel - 4. - p.z, 0.), d = depth / uLens.w, off = 1. - (uEye.z - p.z) / away;
  return 1. - exp(-d * d * 1.6 - d * .5) * (1. - smoothstep(6., 12., depth) * smoothstep(.030, .058, off)) * smoothstep(3.4, 1.4, away / uLens.x);
}
`;

/* What is behind everything: the end of the tunnels. Only a line of sight that
 * runs along the axis of the crystal gets that far, so the light is a patch
 * round the vanishing point. */
const GROUND = `
uniform vec3 uGlow; // strength, tightness, warmth from the hydrogen
vec3 ground(vec3 rd){
  float c = 1. - sat(-rd.z);
  float a = exp(-c * uGlow.y * 6.), b = exp(-c * uGlow.y);
  vec3 far = mix(vec3(.10, .72, .80), vec3(.55, .94, 1.), uGlow.x) * a * a * a * 1.1 + vec3(.02, .40, .48) * a * .45 + vec3(.002, .034, .050) * b;
  return NIGHT * 1.2 + far * uGlow.x + vec3(.09, .011, .012) * uGlow.z * exp(-c * 9.);
}
`;

const SKY = `
uniform vec3 uRight, uUp, uFwd; uniform vec2 uTan;
void main(){
  vec2 p = uv * 2. - 1.;
  o = vec4(ground(normalize(uFwd + uRight * p.x * uTan.x + uUp * p.y * uTan.y)), 1.);
}`;

/* One shader draws both the molecules and the links between them, so that both
 * can go in a single list and be painted from far to near. That way their soft
 * edges cover what is behind them and nothing else, and no depth is needed. */
const DRAW_VS = `
layout(location=0) in vec4 aInst; // number of the molecule; -1, or which of its four links; which periodic copy
uniform vec4 uTaps[3];            // where a finger touched, and how long ago
uniform vec2 uCrest;              // height of the first unfinished layer, how much of what is up there to show
uniform float uDetail;
out vec3 vP;
flat out vec4 vO;                 // centre of the oxygen, softness of the edge
flat out vec3 vH1, vH2;           // the hydrogens, from there
#ifdef DETAIL
flat out vec4 vN[4];              // the four partners: direction, how much of them there is
#endif
flat out vec4 vInfo;              // warmth, orderliness, fog, how much lamplight gets here
flat out vec3 vShow;              // opacity, cloudiness of the first and second hydrogen
out vec4 vFar;                    // what the fog looks like in this direction, how much light comes up from there
out vec2 vQ;                      // along a link and across it
flat out vec4 vEnds;              // a link: is there a hydrogen at this end, at that end, its length (0 for a molecule), half its width

void molecule(int id){
  vec4 b1 = T(uB, id, 1), b2 = T(uB, id, 2), nb = T(uB, id, 3);
  vec3 c = place(id) + vec3(aInst.zw, 0.);
  vH1 = hydrogen(id, 1) * ${OH}; vH2 = hydrogen(id, 2) * ${OH};
  float d = distance(c, uEye), w = blur(d);
  vec3 z = (uEye - c) / d, h = vH1 + vH2, x = normalize(h - z * dot(h, z) + vec3(1e-4, 2e-4, 0.)), y = cross(z, x);
  // The tightest box round the three circles, blur included, as they look from the eye: what is nearer looks larger.
  float ro = ${RO.toFixed(2)} + w, rh = (${RH.toFixed(2)} + w) * 1.1, s1 = d / max(d - dot(vH1, z), .3 * d), s2 = d / max(d - dot(vH2, z), .3 * d);
  vec2 p1 = vec2(dot(vH1, x), dot(vH1, y)), p2 = vec2(dot(vH2, x), dot(vH2, y));
  ro *= d / sqrt(max(d * d - ro * ro, .2 * d * d));
  vec2 lo = min(vec2(-ro), min((p1 - rh) * s1, (p2 - rh) * s2)), hi = max(vec2(ro), max((p1 + rh) * s1, (p2 + rh) * s2));
  vec2 k = mix(lo, hi, vec2(gl_VertexID & 1, gl_VertexID >> 1));
  vP = c + x * k.x + y * k.y;
  vO = vec4(c, w);
#ifdef DETAIL
  for (int i = 0; i < 4; i++) {
    vN[i] = vec4(0.);
    if (nb[i] >= 0.) { vec3 e = between(place(int(nb[i])) - c); vN[i] = vec4(normalize(e), fract(nb[i]) / .9 * uDetail); }
  }
#endif
  // A touch sends a ring of warmth through the ice, and lights up only where the finger was.
  float warm = 0., wave = 0.;
  for (int i = 0; i < 3; i++) {
    float r = distance(c, uTaps[i].xyz), t = uTaps[i].w, e = r - t * 16.;
    warm = max(warm, smoothstep(13., 5., r));
    wave += exp(-e * e * .22) * exp(-t * 1.7) * step(t, 4.);
  }
  float loose = 1. - step(1.5, b2.w), edge = mix(1., smoothstep(34., 24., c.z - uLevel), loose);
  vInfo = vec4(T(uB, id, 0).w * warm + wave * .5, b1.w, fogAt(c), exp(-max(uLevel - 5. - c.z, 0.) / 3.4) * mix(sheen(c), .85, loose));
  edge *= mix(1., uCrest.y, smoothstep(uCrest.x - 1.7, uCrest.x - .9, c.z));
  // Whatever comes very close to the eye melts away.
  vShow = vec3(smoothstep(max(uLens.x * .22, 1.2), max(uLens.x * .48, 1.9), d) * edge, 0., 0.);
  if (id == int(uStar.x)) { if (uStar.z < 1.5) vShow.y = uStar.w; else vShow.z = uStar.w; }
  vec3 rd = normalize(vP - uEye); float down = exp(-(1. - sat(-rd.z)) * 22.);
  vFar = vec4(ground(rd) * mix(1., .6, down), down * uGlow.x);
  gl_Position = uVP * vec4(vP, 1.);
}

// A link: a thread of light from a hydrogen to the next oxygen.
void thread(int id, int s){
  vec4 nb = T(uB, id, 3); int j = int(nb[s]);
  vec3 a = place(id), d = between(place(j) - a), u = normalize(d + 1e-5); a += vec3(aInst.zw, 0.);
  // The side that brings the hydrogen starts further out.
  float mine = max(dot(hydrogen(id, 1), u), dot(hydrogen(id, 2), u)), its = max(dot(hydrogen(j, 1), -u), dot(hydrogen(j, 2), -u));
  float gives = smoothstep(.75, .95, mine), takes = smoothstep(.75, .95, its);
  vec3 p = a + u * mix(${(RO * 0.93).toFixed(2)}, ${(OH + RH * 0.9).toFixed(2)}, gives), q = a + d - u * mix(${(RO * 0.93).toFixed(2)}, ${(OH + RH * 0.9).toFixed(2)}, takes);
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec3 c = (p + q) * .5, side = normalize(cross(u, uEye - c) + 1e-5); float w = blur(distance(c, uEye));
  float wide = .30 + w * 1.8, over = (k.x * 2. - 1.) * wide;
  gl_Position = uVP * vec4(mix(p, q, k.x) + u * over + side * wide * (k.y * 2. - 1.), 1.);
  float len = distance(p, q); vQ = vec2(k.x * len + over, (k.y * 2. - 1.) * wide);
  // It fades in the fog, close to the eye, deep down where little lamplight gets, and with the unfinished layers.
  float shown = (1. - fogAt(c)) * smoothstep(.2, .5, min(distance(p, uEye), distance(q, uEye)) / uLens.x);
  shown *= exp(-max(uLevel - 5. - c.z, 0.) / 3.6) * (.35 + .65 * sheen(c));
  shown *= mix(1., uCrest.y, smoothstep(uCrest.x - 1.7, uCrest.x - .9, max(a.z, a.z + d.z)));
  vInfo = vec4(fract(nb[s]) / .9, T(uB, id, 4)[s], shown, w);
  vEnds = vec4(gives, takes, len, wide);
}

void main(){
  vEnds = vec4(0.); vQ = vec2(0.);
  int id = int(aInst.x);
  if (aInst.y < 0.) molecule(id); else thread(id, int(aInst.y));
}`;

const DRAW_FS = `
in vec3 vP;
flat in vec4 vO; flat in vec3 vH1, vH2; flat in vec4 vInfo; flat in vec3 vShow; in vec4 vFar; in vec2 vQ; flat in vec4 vEnds;
#ifdef DETAIL
flat in vec4 vN[4];
#endif
uniform vec3 uEye, uLamp; uniform float uGrain;

// How much of the pixel a ball covers, and what is needed to find where the ray meets it: the distance along the ray, half a chord.
vec3 ball(vec3 oc, vec3 rd, float r, float w){
  float b = dot(oc, rd), d2 = max(dot(oc, oc) - b * b, 0.);
  return vec3(smoothstep(r + w, r - w, sqrt(d2)), -b, sqrt(max(r * r - d2, 0.)));
}

vec4 thread(){
  float w = vInfo.w, a = .045 + w * .8, b = .13 + w;
  float past = max(max(-vQ.x, vQ.x - vEnds.z), 0.), x2 = vQ.y * vQ.y + past * past, core = exp(-x2 / (a * a)) * .045 / a, halo = exp(-x2 / (b * b)) * .13 / b;
  float strength = vInfo.x * vInfo.x, fresh = vInfo.y;
  vec3 teal = vec3(.03, .62, .70), pink = vec3(1., .12, .20);
  float at = vQ.x / vEnds.z;
  vec3 c = mix(teal, pink, max(vEnds.x * smoothstep(.55, -.05, at), vEnds.y * smoothstep(.45, 1.05, at)));
  c = c * halo * .42 + (c * .7 + vec3(.10, .22, .25)) * core * 1.15;
  c = c * strength * (1. + 2. * fresh) + vec3(.75, 1., 1.) * fresh * (core * 1.2 + halo * .5);
  float rim = max(1. - x2 / (vEnds.w * vEnds.w), 0.);
  return vec4(c * vInfo.z * rim * rim, 0.); // light only, it hides nothing
}

void main(){
  if (vEnds.z > 0.) { o = thread(); return; }
  vec3 rd = normalize(vP - uEye), oc = uEye - vO.xyz, o1 = oc - vH1, o2 = oc - vH2; float w = vO.w;
  vec3 B = ball(oc, rd, ${RO.toFixed(2)}, w), B1 = ball(o1, rd, ${RH.toFixed(2)}, w), B2 = ball(o2, rd, ${RH.toFixed(2)}, w);
  B1.x *= 1. - vShow.y; B2.x *= 1. - vShow.z;
  float alpha = (1. - (1. - B.x) * (1. - B1.x) * (1. - B2.x)) * vShow.x;
  if (alpha < .004) discard;

  // Melt the two small balls into the large one, with a soft crease where they meet.
  float cover = B.x, t = B.y - B.z, rose = 0., crease = 0., k, s;
  vec3 n = normalize(oc + rd * t);
  if (B1.x > 0.) {
    s = B1.y - B1.z; k = B1.x * mix(1., smoothstep(-.08, .08, t - s), cover); crease += k * (1. - k);
    k = max(k, B1.x * (1. - cover) / max(B1.x + cover * (1. - B1.x), 1e-3));
    n = normalize(mix(n, normalize(o1 + rd * s), k) + 1e-5); t = mix(t, s, k); rose = k; cover += (1. - cover) * B1.x;
  }
  if (B2.x > 0.) {
    s = B2.y - B2.z; k = B2.x * mix(1., smoothstep(-.08, .08, t - s), cover); crease += k * (1. - k);
    k = max(k, B2.x * (1. - cover) / max(B2.x + cover * (1. - B2.x), 1e-3));
    n = normalize(mix(n, normalize(o2 + rd * s), k) + 1e-5); t = mix(t, s, k); rose = mix(rose, 1., k);
  }

  vec3 p = oc + rd * t, v = -rd;
#ifdef DETAIL
  if (uGrain * vShow.x > .02 && w < .05) {
    // Frosted, like glass that the sea has rolled about. Only shows close up.
    float g = noise(p * 13.), gx = noise(p * 13. + vec3(.35, 0., 0.)), gy = noise(p * 13. + vec3(0., .35, 0.));
    n = normalize(n + vec3(g - gx, g - gy, 0.) * .13 * uGrain * (1. - w * 20.));
  }
#endif
  float soft = sat(w * 3.), nv = max(sat(dot(n, v)), soft * .55);
  vec3 L = normalize(vec3(-.52, .66, .54));

  // Neighbours take away some of the open sky, and shade each other from the lamp.
  float ao = 1., lamp = 1.; vec3 socket = vec3(0.);
#ifdef DETAIL
  for (int i = 0; i < 4; i++) {
    float c = dot(n, vN[i].xyz), e = vN[i].w;
    ao *= 1. - e * .42 * smoothstep(.15, 1., c);
    lamp *= 1. - e * .75 * smoothstep(.90, .985, dot(normalize(vN[i].xyz * 2.75 - p), L));
    socket += e * smoothstep(.90, 1., c) * mix(vec3(.30, .95, 1.), vec3(1., .45, .5), rose);
  }
#endif
  ao *= 1. - crease * 1.6;

  vec3 body = mix(OXYGEN, vec3(1.25, .17, .27), rose), lit = vec3(.93, .97, 1.) * 1.9 * vInfo.w;
  body = mix(body * vec3(.75, .62, .78), body, vInfo.y);

  // Sea glass. The ray bends on its way in, is tinted by the length of its path, bends again on its way out ...
  vec3 r = refract(rd, n, .69), leave = 2. * dot(r, rd) * r - rd;
  vec3 tint = mix(mix(vec3(.18, .75, .73), vec3(.90, .28, .39), rose), mix(vec3(.005, .54, .50), vec3(.83, .022, .060), rose), abs(dot(r, n)));
  // The far side from the lamp is where the light gathers.
  float caught = sat(dot(n, vec3(-L.xy, .30) * 1.12)), back = sat(dot(leave, L) * .5 + .5), below = sat(-leave.z);
  float glint = smoothstep(.90, 1., caught); caught *= caught; caught *= .15 + .85 * caught; back *= back; below *= below * below;
  vec3 c = (tint + .10) * tint * lit * (caught * 1.75 + back * back * .30) * mix(1., lamp, .5) * ao;
  c += tint * vec3(.40, .88, 1.) * below * (.012 + .42 * vFar.w);
  // ... while the frosted skin scatters some light of its own.
  float dif = sat(dot(n, L) * .75 + .25); dif *= dif * lamp;
  c += body * (dif * lit * .15 + .004) * ao;
  // Light that bounces off: a large soft lamp, its small second image from the back of the ball, and the glow round the rim.
  float RL = sat(dot(reflect(rd, n), L)), edge = 1. - nv, edge2 = edge * edge, fres = .04 + .96 * edge2 * edge2 * edge, broad = RL * RL; broad *= broad * broad;
  c += uLamp * vInfo.w * vShow.x * lamp * (smoothstep(.945 - soft * .3, .975, RL) * .9 * (1. - soft * .92) + broad * broad * .08) * mix(1., .75, rose);
  c += (tint + .25) * lit * lamp * glint * .30 * (1. - soft);
  c += vec3(.12, .66, .78) * fres * ao * (.03 + .42 * vInfo.w + .9 * vFar.w);
  c += socket * .05 * vInfo.w;
  // Heat, from amber to white. The teal gives way early, or the two would mix to grey.
  float hot = vInfo.x;
  c = mix(c, c * vec3(1.5, .50, .22), sat(hot * 2.5)) + vec3(1., .40, .09) * hot * (.10 + caught * .9 + .9 * edge2) + vec3(1., .72, .40) * hot * hot * (.10 + caught * .5);

  c = mix(c, vFar.rgb, vInfo.z);
  o = vec4(max(c, 0.) * alpha, alpha);
}`;

/* The hydrogen that the camera goes to: a cloud, thickest in the middle, the
 * same shape as the lowest state of a hydrogen atom. */
const CLOUD_VS = `
uniform mat4 uVP; uniform vec3 uAt, uRight, uUp; uniform float uSize; out vec2 vQ;
void main(){ vQ = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; gl_Position = uVP * vec4(uAt + (uRight * vQ.x + uUp * vQ.y) * uSize, 1.); }`;
const CLOUD_FS = `
in vec2 vQ; uniform float uAmount, uTime, uSize;
void main(){
  float r = length(vQ); if (r > 1.) discard;
  vec3 p = vec3(vQ * uSize * 3.2, uTime * .05);
  float wisp = fbm(p + fbm(p * 1.7 + uTime * .07, 2), 4);
  float d = exp(-r * uSize * 3.8) * (1. - r * r) * (.55 + .9 * wisp), heart = exp(-r * r * uSize * uSize * 90.);
  o = vec4((HYDROGEN * d * 2.2 + vec3(1., .42, .46) * d * d * 1.6 + vec3(1., .85, .82) * heart * 2.6) * uAmount, 0.);
}`;

/* --------------------------------------------------------------- the scene */

const CELL = 2.708 * Math.sqrt(8 / 3); // angstroms from the middle of one ring to the next, as in the worker
const RISE = 2.708 * 4 / 3; // and from one double layer to the next
const VIEW = 17;        // angstroms from the eye to the crystal at z = 0
const FOV = 0.85;
const REST = -15;       // degrees Celsius
const HOLD = 0.7;       // picoseconds of simulation in a second while the ice is at rest
const RUSH = 2.0;       // and while it is melting or freezing
const LAMPS = [[1.75, 1.85, 1.9], [3.0, 1.7, 0.75]]; // the lamp as the glass mirrors it, in the cold and in the warm
const MOST = 26000;     // molecules drawn at once, copies included
const ALL = MOST * 3;   // and those with their links
const STEP = 0.01;      // picoseconds, one time step of the worker

const S = SFS.scene({
  id: 'lattice', order: 7, span: 30, bloom: 0.12, vignette: 1,
  orbit: { yaw: 0, pitch: 0, minPitch: -0.75, maxPitch: 0.75, drift: 0 },
  controls: [{
    type: 'slider', id: 'heat', label: 'Temperature', min: -100, max: 60, step: 1, value: REST,
    format: v => v.toFixed(0) + ' °C',
    on(v) { S.goal = v; S.show = null; S.idle = 0; },
  }],

  async init(G) {
    this.G = G;
    const big = ['common', 'hash', 'noise'];
    this.sky = G.screen('ice sky', GROUND + SKY);
    // From far away, and on slow machines always, a plainer version does: no frost, and no shade from the neighbours.
    this.plain = G.shader('molecules, plain', FETCH + GROUND + DRAW_VS, DRAW_FS, { chunks: big });
    this.fine = G.shader('molecules, fine', '#define DETAIL\n' + FETCH + GROUND + DRAW_VS, '#define DETAIL\n' + DRAW_FS, { chunks: big });
    this.cloud = G.shader('cloud', CLOUD_VS, CLOUD_FS, { chunks: big });
    // What to draw, from far to near: the number of a molecule, -1 or one of its links, and the periodic copy.
    const data = new Float32Array(ALL * 4), aInst = { data, size: 4, divisor: 1, dynamic: true };
    this.list = { data, n: 0, mesh: G.mesh({ attribs: { aInst }, mode: 'strip', count: 4 }) };
    this.pick = {
      id: new Int32Array(ALL), link: new Int8Array(ALL), x: new Float32Array(ALL), y: new Float32Array(ALL), d: new Float32Array(ALL),
      order: new Int32Array(ALL), bins: new Int32Array(1025),
    };
    this.goal = REST; this.warmth = REST; this.show = null; this.idle = 0; this.speed = HOLD; this.pace = 1;
    this.queue = []; this.waiting = false; this.kicks = []; this.taps = []; this.waiters = [];
    // part: 0 the oxygen, 1 or 2 a hydrogen, -1 the middle of a ring; want: about where on the screen.
    this.pins = [['oxygen', 0, [-0.5, 0.35]], ['hydrogen', 1, [0.4, 0.45]], ['a ring of six', -1, [-0.3, -0.15]]]
      .map(([text, part, want]) => ({ text, part, want, a: 0 }));
    this.clock = 0; this.melted = false; this.patience = 12; this.labelled = -10; this.z = 0; this.sway = 0; this.lastTick = 0;

    await SFS.breathe();
    // The physics. Where no worker may run, the same function does its work here, on a smaller piece of ice.
    const port = SFS.worker(icePhysics);
    if (!port || !await this.begin(port, 9, 5, 7)) {
      const here = { postMessage: m => local.onmessage({ data: m }) }, local = { postMessage: m => here.onmessage({ data: m }) };
      icePhysics(local);
      await this.begin(here, 6, 4, 4);
    }
    this.old = this.new = this.queue.shift();
    this.clock = this.new.time;
    const n = this.new.data.length / 20;
    this.count = n;
    const tex = () => G.texture(ROW * 5, n / ROW, { fmt: 'rgba32f', filter: 'nearest', data: this.new.data });
    this.texA = tex(); this.texB = tex();
    this.top = this.new.level; this.crest = this.new.crest; this.shown = this.new.live;
    this.chooseStar();
    // Draw once with every shader, out of sight: some drivers only finish their work then, and that must not be in mid-zoom.
    const target = G.target(8, 8);
    for (const z of [-0.6, 0.4]) {
      await SFS.breathe();
      this.render({ z, zoom: Math.pow(this.span, z), q: 1, h: 8, aspect: 1, yaw: 0, pitch: 0, time: 0, target });
    }
    target.dispose();
  },

  /* ---- the worker's side of the conversation */

  /* Build a piece of ice of nx by ny cells with so many whole layers in motion. Says no if the worker will not run. */
  begin(port, nx, ny, depth) {
    this.port = port; this.depth = depth; this.waiting = true;
    this.width = nx * CELL; this.height = ny * CELL * Math.sqrt(3);
    return new Promise(done => {
      port.onmessage = e => { this.receive(e.data); done(true); };
      port.onerror = () => done(false);
      port.postMessage({ nx, ny, seed: 7, depth, kelvin: REST + 273.15 });
    });
  },
  receive(m) {
    m.time = this.queue.length ? this.queue[this.queue.length - 1].time : this.new ? this.new.time : 0;
    m.time += (m.steps || 1) * STEP;
    this.queue.push(m); this.waiting = false;
    this.waiters.splice(0).forEach(f => f());
  },
  settle() { return this.waiting ? new Promise(done => this.waiters.push(done)) : null; },

  /* Keep the simulation a little ahead of what is on the screen. */
  advance(dt, q) {
    const busy = this.warmth > 0 || this.new.share < 0.88;
    this.speed += ((busy ? RUSH : HOLD) * (q ? 1 : 0.8) - this.speed) * (1 - Math.exp(-dt * 2.5));
    this.clock += dt * this.speed * this.pace;
    while (this.queue.length && this.clock >= this.new.time) {
      this.old = this.new; this.new = this.queue.shift();
      const t = this.texA; this.texA = this.texB; this.texB = t; t.update(this.new.data);
      this.hear(this.new);
    }
    const last = this.queue.length ? this.queue[this.queue.length - 1] : this.new;
    // A worker that is late slows time down a little, which looks far better than stopping and starting.
    if (this.clock > last.time) { this.clock = last.time; this.pace = Math.max(0.15, this.pace * 0.96); }
    else this.pace = Math.min(1, this.pace + dt * 0.1);
    const steps = Math.round((this.clock + this.speed * this.pace * (dt + 0.03) - last.time) / STEP);
    if (!this.waiting && steps > 0) {
      this.waiting = true;
      this.port.postMessage({ steps: Math.min(steps, 10), kelvin: this.warmth + 273.15, depth: q ? this.depth : Math.min(this.depth, 5), kicks: this.kicks.splice(0), star: this.star });
    }
  },

  /* Sounds and flashes for things that really happened. */
  hear(m) {
    for (let i = 0; i < m.landed.length; i += 3) {
      if (!this.eye || Math.abs(this.z) > 0.4 || this.age - this.lastTick < 0.3) break;
      const e = m.landed[i] - this.eye[0], x = (e - this.width * Math.round(e / this.width)) / 14;
      if (Math.abs(x) < 1) { this.lastTick = this.age; SFS.sound('tick', { v: 0.10, x, pitch: 0.6 }); }
    }
    if (m.share < 0.45) this.melted = true;
    if (this.melted && m.share > 0.85) { this.melted = false; SFS.sound('chime', { v: 0.45, x: 0, pitch: 0.7 }); }
  },

  step(dt, { z, q, calm }) {
    this.z = z;
    // Do not let the view turn so far that it looks along the face or from behind.
    const o = this.orbit;
    o.yaw = clamp(o.yaw, -0.75, 0.75);
    if (!calm) this.sway += dt;
    this.runShow(dt);
    this.warmth += (this.goal - this.warmth) * (1 - Math.exp(-dt * 4));
    this.advance(dt, q);
    this.top += (this.new.level + this.new.rise - this.top) * (1 - Math.exp(-dt * 0.5));
    this.crest += (this.new.crest + this.new.rise - this.crest) * (1 - Math.exp(-dt * 0.6));
    this.shown += (this.new.live - this.shown) * (1 - Math.exp(-dt * 0.4));
    for (const t of this.taps) t.age += dt;
    this.follow(dt);
  },

  cue() { this.show = { t: 0, from: this.goal }; this.idle = 0; },

  /* The showpiece: warm until it melts, cool until the rings are back. Runs
   * when it is asked for, and now and then when nobody is touching anything. */
  runShow(dt) {
    const heat = this.controls[0];
    if (Math.abs(this.z) < 0.4) this.idle += dt;
    if (!this.show && this.idle > this.patience) this.cue();
    if (this.show) {
      const s = this.show, keys = [[0, s.from], [2.6, 60], [6, 60], [8, -30], [13, -30], [14.5, REST]];
      s.t += dt; this.idle = 0; this.patience = 75;
      let i = 0; while (i < keys.length - 2 && s.t > keys[i + 1][0]) i++;
      this.goal = lerp(keys[i][1], keys[i + 1][1], smooth(keys[i][0], keys[i + 1][0], s.t));
      if (s.t >= 14.5) this.show = null;
    }
    heat.value = Math.round(this.goal);
  },

  /* ---- the molecule in the middle */

  /* A molecule near the top and near the middle, with a hydrogen that points
   * sideways, so that the link it makes can be seen as well. */
  chooseStar() {
    const d = this.new.data; let best = 0, cost = 1e9;
    for (let i = 0; i < this.count; i++) {
      const o = i * 20, down = this.new.level - d[o + 2];
      if (d[o + 11] !== 2 || d[o + 7] < 0.7 || down < 0.8 || down > 6) continue;
      for (let k = 1; k < 3; k++) {
        const h = o + k * 4, c = Math.hypot(d[o] + d[h], d[o + 1] + d[h + 1]) + Math.abs(d[h + 2] - 0.2) * 4 + Math.abs(down - 3) * 0.3;
        if (c < cost) { cost = c; best = i; this.starH = k; }
      }
    }
    this.star = best;
    const at = [0, 1, 2].map(k => d[best * 20 + k]), h = best * 20 + this.starH * 4;
    // The view must not jump if it was already on its way in, so then the old place is only let go of slowly.
    if (!this.starAt || this.z < 0.02) { this.starAt = at; this.starAim = [d[h], d[h + 1], d[h + 2]]; this.starRise = this.new.rise; }
  },

  /* Follow it gently, so that its trembling does not shake the picture. */
  follow(dt) {
    const a = this.old.data, b = this.new.data, i = this.star * 20, h = i + this.starH * 4, mix = this.mix(), near = 1 - Math.exp(-dt * 2.2);
    const lost = b[i + 11] < 2, deep = this.new.level - b[i + 2] > 9;
    // While it is not in the picture, change it for a better one: when it has got buried, or its hydrogen has turned away.
    const turned = b[h + 2] < -0.3 || b[h + 2] > 0.7;
    if (lost || (this.z < 0.02 && !this.melted && (deep || turned))) { this.chooseStar(); return; }
    const at = [0, 1, 2].map(k => b[i + k]), aim = [0, 1, 2].map(k => lerp(a[h + k], b[h + k], mix));
    this.starAt[2] -= this.new.rise - this.starRise; this.starRise = this.new.rise;
    const size = [this.width, this.height, 1e9];
    for (let k = 0; k < 3; k++) {
      let e = at[k] - this.starAt[k]; e -= size[k] * Math.round(e / size[k]);
      this.starAt[k] += e * near; this.starAim[k] += (aim[k] - this.starAim[k]) * near;
    }
  },
  mix() { return clamp((this.clock - this.old.time) / Math.max(this.new.time - this.old.time, 1e-6)); },

  /* ---- the camera */

  camera(view) {
    const { z, aspect } = view, tilt = smooth(-0.30, 0.02, z), k = smooth(0.03, 0.38, z), t = this.sway;
    const h = SFS.math.norm(this.starAim), goal = [0, 1, 2].map(i => this.starAt[i] + h[i] * OH);
    const dist = VIEW * (aspect < 1 ? 1 + (1 / aspect - 1) * 0.5 : 1) / view.zoom;
    const yaw = tilt * Math.min(1, aspect) * (0.13 + 0.05 * Math.sin(t * 0.21)), pitch = tilt * (-0.10 + 0.04 * Math.sin(t * 0.163 + 0.6));
    // However it is tilted, the eye itself stays over an open tunnel and looks right down it, drifting a little from wall to wall.
    const rest = [tilt * 0.7 * Math.sin(t * 0.13) - dist * Math.cos(pitch) * Math.sin(yaw), tilt * 0.6 * Math.sin(t * 0.11 + 1) - dist * Math.sin(pitch), this.top - this.new.rise - 2.5];
    const at = rest.map((x, i) => lerp(x, goal[i], k));
    const cam = orbit({ yaw: view.yaw + yaw, pitch: view.pitch + pitch, dist, aspect, fov: FOV, at, near: dist * 0.04, far: dist + 300 });
    cam.dist = dist; cam.dive = k;
    return cam;
  },

  /* ---- which molecules to draw, and in what order */

  gather(cam, level, deepest) {
    const { eye, fwd, right, up } = cam, th = cam.tanHalf, tw = th * cam.aspect, p = this.pick;
    const d = this.new.data, was = this.old.data;
    const W = this.width, H = this.height, reach = cam.dist * 3.4;
    // Where the four corners of the view cross each level of the crystal tells which copies can be seen.
    const rays = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => [0, 1, 2].map(i => fwd[i] + right[i] * a * tw + up[i] * b * th));
    const SLAB = 2, low = level - deepest - SLAB, slabs = [];
    for (let z = low; z < level + 40; z += SLAB) {
      const box = [1e9, -1e9, 1e9, -1e9];
      for (const r of rays) for (const zz of [z, z + SLAB]) {
        let t = (zz - eye[2]) / r[2]; if (!(t > 0 && t < reach)) t = reach;
        const x = eye[0] + r[0] * t, y = eye[1] + r[1] * t;
        box[0] = Math.min(box[0], x); box[1] = Math.max(box[1], x); box[2] = Math.min(box[2], y); box[3] = Math.max(box[3], y);
      }
      slabs.push(box);
    }
    let n = 0, far = 0;
    for (let i = 0; i < this.count; i++) {
      const o = i * 20, x = d[o], y = d[o + 1], z = d[o + 2];
      if (d[o + 11] < 1 || was[o + 11] < 1 || z < low + SLAB || z > level + 38) continue;
      const box = slabs[Math.floor((z - low) / SLAB)];
      if (!box) continue;
      const x0 = Math.ceil((box[0] - 1.5 - x) / W), x1 = Math.floor((box[1] + 1.5 - x) / W);
      const y0 = Math.ceil((box[2] - 1.5 - y) / H), y1 = Math.floor((box[3] + 1.5 - y) / H);
      for (let v = y0; v <= y1; v++) for (let u = x0; u <= x1 && n < MOST; u++) {
        const ex = x + u * W - eye[0], ey = y + v * H - eye[1], ez = z - eye[2], away = ex * fwd[0] + ey * fwd[1] + ez * fwd[2];
        if (level - 4 - z > 12 && 1 + ez / Math.hypot(ex, ey, ez) > 0.058) continue; // all fog, see fogAt
        if (away < 0.15 || away > reach) continue;
        if (Math.abs(ex * right[0] + ey * right[1] + ez * right[2]) > away * tw + 1.6) continue;
        if (Math.abs(ex * up[0] + ey * up[1] + ez * up[2]) > away * th + 1.6) continue;
        p.id[n] = i; p.link[n] = -1; p.x[n] = u * W; p.y[n] = v * H; p.d[n] = away; if (away > far) far = away; n++;
      }
    }
    // Their links, each once, at the distance of its middle.
    let m = n;
    for (let i = 0; i < n; i++) {
      const o = p.id[i] * 20;
      if (level - d[o + 2] < Math.max(deepest * 0.75, 7)) for (let s = 0; s < 4; s++) {
        const j = Math.floor(d[o + 12 + s]) * 20;
        if (j < o || m === ALL) continue;
        let ex = d[j] - d[o], ey = d[j + 1] - d[o + 1]; ex -= W * Math.round(ex / W); ey -= H * Math.round(ey / H);
        p.id[m] = p.id[i]; p.link[m] = s; p.x[m] = p.x[i]; p.y[m] = p.y[i];
        p.d[m++] = p.d[i] + (ex * fwd[0] + ey * fwd[1] + (d[j + 2] - d[o + 2]) * fwd[2]) / 2;
      }
    }
    // Sort by distance, with a counting sort because there may be many thousands.
    const bins = p.bins.fill(0), scale = 1023 / (far + 1e-6), bin = i => clamp(Math.floor(p.d[i] * scale), 0, 1023);
    for (let i = 0; i < m; i++) bins[bin(i) + 1]++;
    for (let b = 1; b < 1025; b++) bins[b] += bins[b - 1];
    for (let i = 0; i < m; i++) p.order[bins[bin(i)]++] = i;
    const a = this.list.data;
    for (let q = 0; q < m; q++) { const i = p.order[m - 1 - q]; a[q * 4] = p.id[i]; a[q * 4 + 1] = p.link[i]; a[q * 4 + 2] = p.x[i]; a[q * 4 + 3] = p.y[i]; }
    this.list.n = m; this.list.mesh.update('aInst', a.subarray(0, m * 4));
  },

  render(view) {
    const G = this.G, { z, q, target } = view, cam = this.camera(view), dive = cam.dive;
    this.eye = cam.eye; this.lens = cam;
    const fog = lerp(lerp(7, 28, smooth(-0.62, 0.0, z)), 8, dive) * [0.7, 0.88, 1][q];
    // From far away the unfinished layers on top are left out, or the copies of one patch would show as a pattern.
    // Once it has melted there are no layers: then everything shows, and further down as well, because the surface is uneven.
    const crest = this.crest - this.new.rise, near = smooth(-0.5, -0.2, z), open = smooth(-0.6, -0.1, z);
    const melt = 1 - smooth(0.2, 0.6, this.new.share), face = lerp(crest + 1.5 - 6 * melt, this.top - this.new.rise, near);
    this.gather(cam, face, fog * 1.25);
    const common = {
      uA: this.texA, uB: this.texB, uEye: cam.eye, uVP: cam.VP,
      uBox: [this.width, this.height, this.mix(), this.new.rise - this.old.rise],
      uStar: [this.star, smooth(0.10, 0.38, z), this.starH, smooth(0.40, 0.62, z)],
      uStarO: this.starAt, uStarH: SFS.math.norm(this.starAim),
      uLamp: LAMPS[0].map((x, i) => lerp(x, LAMPS[1][i], smooth(-15, 60, this.warmth))),
      uLevel: lerp(face, this.starAt[2] + 1, dive),
      uLens: [cam.dist, lerp([0.006, 0.009, 0.012][q], 0.07, dive), 2 * cam.tanHalf / view.h, fog],
      uGlow: [lerp(lerp(0.3, 1, open), 0.25, dive), lerp(lerp(12, 26, open), 12, dive), smooth(0.34, 0.62, z)],
      uTaps: [0, 1, 2].flatMap(i => { const t = this.taps[i]; return t ? [t.x, t.y, t.z + t.rise - this.new.rise, t.age] : [0, 0, 1e4, 99]; }),
      uCrest: [crest, Math.max(near, melt)], uDetail: smooth(-0.35, -0.1, z), uGrain: smooth(0.1, 0.4, z),
    }, draw = q && z > -0.35 ? this.fine : this.plain;
    G.pass(this.sky, target, { ...common, uRight: cam.right, uUp: cam.up, uFwd: cam.fwd, uTan: [cam.tanHalf * view.aspect, cam.tanHalf] });
    this.list.mesh.draw(draw, target, common, { instances: this.list.n, state: { blend: 'premul' } });
    if (z > 0.3) {
      const h = SFS.math.norm(this.starAim);
      G.drawIds(this.cloud, target, {
        uVP: cam.VP, uAt: SFS.math.add(this.starAt, SFS.math.scale(h, OH)), uRight: cam.right, uUp: cam.up,
        uSize: 1.5, uAmount: smooth(0.34, 0.6, z), uTime: view.time,
      }, { mode: 'strip', count: 4, state: { blend: 'add' } });
    }
  },

  /* ---- touch, words */

  /* A tap warms the first molecule under the finger, and those around it. */
  pointer(e) {
    if (e.type !== 'tap' || !this.lens) return false;
    const c = this.lens, th = c.tanHalf, ray = SFS.math.norm([0, 1, 2].map(i => c.fwd[i] + c.right[i] * e.x * th * c.aspect + c.up[i] * e.y * th));
    const d = this.new.data, level = this.top - this.new.rise;
    // If it slips down a tunnel, it warms what lies a little way in.
    let far = clamp((level - 4 - c.eye[2]) / Math.min(ray[2], -0.05), 0, 400);
    for (let i = 0; i < this.count; i++) {
      const o = i * 20;
      if (d[o + 11] !== 2) continue;
      const guess = (d[o + 2] - c.eye[2]) / Math.min(ray[2], -0.05);
      let x = d[o] - c.eye[0] - ray[0] * guess, y = d[o + 1] - c.eye[1] - ray[1] * guess;
      x -= this.width * Math.round(x / this.width); y -= this.height * Math.round(y / this.height);
      const along = guess + x * ray[0] + y * ray[1];
      if (x * x + y * y < 1.2 && along > c.dist * 0.3 && along < far) far = along;
    }
    const p = [0, 1, 2].map(i => c.eye[i] + ray[i] * far);
    this.kicks.push({ x: p[0], y: p[1], z: p[2] - 1, r: 7 });
    this.taps.unshift({ x: p[0], y: p[1], z: p[2] - 1, rise: this.new.rise, age: 0 }); this.taps.length = Math.min(this.taps.length, 3);
    this.idle = 0;
    SFS.sound('whoosh', { v: 0.18, x: e.x });
    return true;
  },

  /* Three words, pinned to the molecules that happen to be in a good place. */
  labels(view) {
    const a = 1 - smooth(0.12, 0.25, Math.abs(view.z)), gap = Math.max(view.time - this.labelled, 0);
    if (a <= 0 || !this.lens) return [];
    this.labelled = view.time;
    const d = this.new.data, level = this.top - this.new.rise, c = this.lens, face = this.new.crest - RISE, out = [], near = 1 - Math.exp(-gap * 6);
    this.margin = c.aspect < 1 ? 0.5 : 0.8; // to the right of this the word would run off the screen
    for (const pin of this.pins) {
      let at = this.pinned(pin, d), s = at && project(c.VP, at);
      const good = s && Math.hypot(s.x - pin.want[0], s.y - pin.want[1]) < 0.45 && s.x < this.margin && this.new.share > 0.6;
      pin.a = clamp(pin.a + gap * (good ? 1.5 : -3));
      if (pin.a === 0) {
        // Look for a new place. When the words have only just come on screen there is no need to fade them in as well.
        this.choosePin(pin, d, level, face); at = this.pinned(pin, d); s = at && project(c.VP, at); pin.s = null;
        if (gap > 0.5 && this.new.share > 0.6) pin.a = 1;
      }
      if (s) { pin.s = pin.s ? [lerp(pin.s[0], s.x, near), lerp(pin.s[1], s.y, near)] : [s.x, s.y]; out.push({ x: pin.s[0], y: pin.s[1], text: pin.text, a: a * pin.a }); }
    }
    return out;
  },
  /* Where a pin is stuck: in the middle of a ring, on an oxygen, or on one of its hydrogens. */
  pinned(pin, d) {
    if (pin.ring) return [pin.ring[0], pin.ring[1], pin.ring[2] - this.new.rise];
    if (pin.id === undefined || d[pin.id * 20 + 11] < 1) return null;
    const o = pin.id * 20, h = o + pin.part * 4, k = pin.part ? OH : 0;
    return [d[o] + d[h] * k + pin.tile[0], d[o + 1] + d[h + 1] * k + pin.tile[1], d[o + 2] + d[h + 2] * k];
  },
  /* The best place for a pin: near to where it is wanted, and in plain sight. */
  choosePin(pin, d, level, face) {
    const c = this.lens; let best = 0.4; // no further than this from where it is wanted
    pin.id = pin.ring = undefined;
    if (pin.part < 0) {
      for (let v = -8; v <= 8; v++) for (let u = -8; u <= 8; u++) {
        const p = [(u + (v & 1) / 2) * CELL, v * CELL * Math.sqrt(3) / 2, face], s = project(c.VP, p), e = Math.hypot(s.x - pin.want[0], s.y - pin.want[1]);
        if (s.w > 0 && e < best) { best = e; pin.ring = [p[0], p[1], p[2] + this.new.rise]; }
      }
      return;
    }
    // From near to far, so that it is known what stands in front of each one.
    const list = this.list.data, front = [];
    for (let q = this.list.n - 1; q >= 0; q--) {
      if (list[q * 4 + 1] >= 0) continue;
      const id = list[q * 4], o = id * 20, tile = [list[q * 4 + 2], list[q * 4 + 3]];
      const s = project(c.VP, this.pinned({ id, tile, part: pin.part }, d)), e = Math.hypot(s.x - pin.want[0], s.y - pin.want[1]);
      const fits = d[o + 11] === 2 && level - d[o + 2] < 6.5 && s.x < this.margin - 0.1 && (!pin.part || d[o + pin.part * 4 + 2] > 0.2);
      if (fits && e < best && !front.some(f => Math.hypot((s.x - f.x) * c.aspect, s.y - f.y) < RO / (f.w * c.tanHalf))) { best = e; pin.id = id; pin.tile = tile; }
      front.push(project(c.VP, this.pinned({ id, tile, part: 0 }, d)));
    }
  },

  readout() {
    return this.new ? `${Math.round(this.shown).toLocaleString('en-US')} molecules, ${Math.round(this.new.share * 100)}% in rings of six` : '';
  },
});

})();
