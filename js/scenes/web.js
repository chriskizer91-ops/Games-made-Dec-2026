/* Scene 0: the cosmic web, in a picture about 500 million light-years across.
 *
 * WHAT IS COMPUTED
 *   Matter falling together under its own gravity while space expands: the
 *   standard "particle-mesh" method, running live in a Web Worker.
 *   - 64 x 64 x 64 = 262,144 particles in a box 500 million light-years wide
 *     whose opposite faces are joined. Each stands for all the matter, dark and
 *     ordinary, of a piece of space about 8 million light-years across.
 *   - They start as a Gaussian random field with the ripples that cold dark
 *     matter should have (Bardeen and others 1986; 31 % matter, 69 % dark
 *     energy), 140 million years after the start, moved by Zel'dovich's rule.
 *   - Every step adds the particles up on a mesh (128 cells along an edge, or 64
 *     on slow devices), solves Poisson's equation there by Fourier transform, and
 *     pushes them by leapfrog in expanding coordinates. Checked against the
 *     exact law for gentle ripples: the longest ones (250 to 500 million
 *     light-years) had by today grown as much as they should to within 6 % in
 *     each of nine runs, three on the fine mesh and six on the coarse one.
 *   - A tapped clump is an extra mass in that same equation. The gravity slider
 *     multiplies the pull. Neither changes how fast space expands.
 *
 * WHAT IS SIMPLIFIED
 *   - Only gravity acts. Gas pressure, stars and explosions are left out, so the
 *     glow is a picture of all matter, coloured by its density, not of hydrogen
 *     alone. The galaxies are lights placed on some of the points where matter
 *     is dense. They are not computed one by one.
 *   - Gravity is softened below about 5 million light-years. A knot is therefore
 *     a smooth crowd, and nothing smaller inside it is computed.
 *   - The central knot is arranged: the random field is bent to have a high peak
 *     there (4.5 times the usual height). The rest is left to chance, but the
 *     seeds were picked by eye.
 *   - What is drawn is finer than the particles. Many more points are placed
 *     between them, and each is moved and stretched as its neighbours were.
 *   - The first ripples are faint (about 11 % denser or thinner than average
 *     from one particle's space to the next), so their contrast is turned up,
 *     and small copies of the field stand in for ripples finer than the mesh.
 *     Their twinkling is decoration.
 *   - Show time is not even: "today" comes after 28 seconds, then time creeps on
 *     into the future.
 */
(() => {
'use strict';

/* The physics, as one self-contained function: SFS.worker turns it into a Web
 * Worker, and where workers are missing it runs in slices on the page itself.
 * Units: the box is 1 wide, the mean density is 1 and the Hubble constant is 1. */
function universe(scope) {
  const MATTER = 0.31, LAMBDA = 0.69;   // today's share of matter and of dark energy
  const H = 0.677;                      // Hubble constant, 100 km/s per megaparsec
  const HUBBLE_TIME = 9.778 / H;        // 1 / Hubble constant, in billions of years
  const BOX = 153.3 * H;                // 500 million light-years, in Mpc/h
  const SIGMA8 = 0.81, TILT = 0.965;    // strength and slope of the first ripples
  const A0 = 0.04, SHOW = 28;           // first scale factor; seconds of show until today

  let run = 0, N = 0, M = 0;            // particles and mesh cells along an edge
  let pos, mom;                         // particle positions and momenta, x y z x y z ...
  let field, scratch, green;            // the gravity mesh, room to work in, Poisson's equation
  let rho, soft, temp, haze;            // the picture mesh: density, smoothed, spare, as sent
  let tau = 0, kicked = 0;              // show time of the positions and of the momenta
  let centre, hollow;                   // where the central knot is, and a deep void

  /* ------------------------------------------------ the expanding universe */

  const hubble = a => Math.sqrt(MATTER / (a * a * a) + LAMBDA);
  const age = a => HUBBLE_TIME * 2 / (3 * Math.sqrt(LAMBDA)) * Math.asinh(Math.sqrt(LAMBDA / MATTER) * a ** 1.5);

  /* Show time to scale factor: quickly through the smooth early ages, "today"
   * after SHOW seconds, then a slow drift into the future. */
  const scale = t => {
    const f = x => (x + 0.8) ** 0.62, k = (1 - A0) / (f(SHOW) - f(0)), slow = 0.008;
    if (t < SHOW) return A0 + k * (f(t) - f(0));
    const fast = k * 0.62 * (SHOW + 0.8) ** -0.38;
    return 1 + slow * (t - SHOW) + (fast - slow) * 6 * (1 - Math.exp((SHOW - t) / 6));
  };

  /* Integral of dt / a^n between two show times: n = 1 for kicks, 2 for drifts. */
  const elapsed = (t0, t1, n) => {
    const a0 = scale(t0), da = (scale(t1) - a0) / 16;
    let s = 0;
    for (let i = 0; i < 16; i++) { const a = a0 + (i + 0.5) * da; s += da / (a ** (n + 1) * hubble(a)); }
    return s;
  };

  /* How far gentle ripples have grown by scale factor a, in arbitrary units. */
  const growth = a => {
    let s = 0;
    for (let i = 0; i < 400; i++) { const x = (i + 0.5) / 400 * a; s += (a / 400) / (x * hubble(x)) ** 3; }
    return hubble(a) * s;
  };

  /* Cold dark matter power spectrum (Bardeen and others 1986), k in h/Mpc. */
  const power = k => {
    const q = k / (MATTER * H), t = Math.log(1 + 2.34 * q) / (2.34 * q) * (1 + 3.89 * q + (16.1 * q) ** 2 + (5.46 * q) ** 3 + (6.71 * q) ** 4) ** -0.25;
    return k ** TILT * t * t;
  };

  /* ----------------------------------------------------- Fourier transform */

  /* Transform n rows of `width` complex numbers down the columns, all columns
   * together, which keeps the memory access in order. Rows are `stride` floats
   * apart. Two radix-2 stages are done at a time. */
  function lines(d, at, stride, n, width, sign) {
    const w = 2 * width;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) for (let p = at + i * stride, q = at + j * stride, e = p + w; p < e; p++, q++) { const t = d[p]; d[p] = d[q]; d[q] = t; }
    }
    let m = 1;
    if (Math.log2(n) & 1) {
      for (let i = 0; i < n; i += 2) for (let p = at + i * stride, q = p + stride, e = p + w; p < e; p++, q++) { const t = d[q]; d[q] = d[p] - t; d[p] += t; }
      m = 2;
    }
    for (; m < n; m *= 4) for (let j = 0; j < m; j++) {
      const t = sign * Math.PI * j / m, c1 = Math.cos(t), s1 = Math.sin(t), c2 = Math.cos(t / 2), s2 = Math.sin(t / 2);
      for (let i = j; i < n; i += 4 * m) {
        let p0 = at + i * stride, p1 = p0 + m * stride, p2 = p1 + m * stride, p3 = p2 + m * stride;
        for (const end = p0 + w; p0 < end; p0 += 2, p1 += 2, p2 += 2, p3 += 2) {
          const r1 = d[p1] * c1 - d[p1 + 1] * s1, i1 = d[p1] * s1 + d[p1 + 1] * c1;
          const r3 = d[p3] * c1 - d[p3 + 1] * s1, i3 = d[p3] * s1 + d[p3 + 1] * c1;
          const ar = d[p0] + r1, ai = d[p0 + 1] + i1, br = d[p0] - r1, bi = d[p0 + 1] - i1;
          const cr = d[p2] + r3, ci = d[p2 + 1] + i3, er = d[p2] - r3, ei = d[p2 + 1] - i3;
          const ur = cr * c2 - ci * s2, ui = cr * s2 + ci * c2;
          const vr = -sign * (er * s2 + ei * c2), vi = sign * (er * c2 - ei * s2);
          d[p0] = ar + ur; d[p0 + 1] = ai + ui; d[p2] = ar - ur; d[p2 + 1] = ai - ui;
          d[p1] = br + vr; d[p1 + 1] = bi + vi; d[p3] = br - vr; d[p3 + 1] = bi - vi;
        }
      }
    }
  }

  /* Real n x n x n mesh <-> half spectrum, in place, rows padded to n + 2.
   * Pairs of real numbers are packed as one complex number. Not normalised. */
  function* transform(d, n, sign) {
    const R = n + 2, half = n / 2, S = scratch;
    if (sign > 0) for (let y = 0; y < n; y++) { lines(d, y * R, n * R, n, half + 1, 1); yield; }
    for (let z = 0; z < n; z++) {
      const base = z * n * R;
      if (sign < 0) {
        for (let y = 0, p = base; y < n; y++, p += 2) for (let m = 0, t = 2 * y; m < half; m++, t += 2 * n) { S[t] = d[p++]; S[t + 1] = d[p++]; }
        lines(S, 0, 2 * n, half, n, -1);
      } else lines(d, base, R, n, half + 1, 1);
      for (let k = 0; k <= half / 2; k++) {
        const c = Math.cos(2 * Math.PI * k / n), s = Math.sin(2 * Math.PI * k / n);
        for (let y = 0; y < n; y++) {
          const row = base + y * R, p = row + 2 * k, q = row + n - 2 * k;
          if (sign < 0) {
            const u = 2 * (k * n + y), v = 2 * ((half - k) % half * n + y);
            const er = (S[u] + S[v]) / 2, ei = (S[u + 1] - S[v + 1]) / 2, or = (S[u + 1] + S[v + 1]) / 2, oi = (S[v] - S[u]) / 2;
            const tr = or * c + oi * s, ti = oi * c - or * s;
            d[p] = er + tr; d[p + 1] = ei + ti; d[q] = er - tr; d[q + 1] = ti - ei;
          } else {
            const er = d[p] + d[q], ei = d[p + 1] - d[q + 1], fr = d[p] - d[q], fi = d[p + 1] + d[q + 1];
            const or = fr * c - fi * s, oi = fr * s + fi * c, u = 2 * (k * n + y), v = 2 * ((half - k) % half * n + y);
            S[u] = er - oi; S[u + 1] = ei + or;
            if (k) { S[v] = er + oi; S[v + 1] = or - ei; }
          }
        }
      }
      if (sign < 0) lines(d, base, R, n, half + 1, -1);
      else {
        lines(S, 0, 2 * n, half, n, 1);
        for (let y = 0, p = base; y < n; y++, p += 2) for (let m = 0, t = 2 * y; m < half; m++, t += 2 * n) { d[p++] = S[t]; d[p++] = S[t + 1]; }
      }
      yield;
    }
    if (sign < 0) for (let y = 0; y < n; y++) { lines(d, y * R, n * R, n, half + 1, -1); yield; }
  }

  /* Visit every stored wave: f(index, kx, ky, kz) with whole-number wave numbers. */
  const waves = (n, f) => {
    for (let z = 0, p = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x <= n / 2; x++, p += 2) f(p, x, y > n / 2 ? y - n : y, z > n / 2 ? z - n : z);
  };

  /* ------------------------------------------------------ the first ripples */

  /* A Gaussian random field with the cold dark matter spectrum, bent as little
   * as possible (Hoffman and Ribak 1991) so that there is a high peak at the
   * origin and the pull there is zero: that peak becomes the central knot. */
  function* ripples(seed, peak) {
    const n = N, R = n + 2, size = R * n * n, V = BOX ** 3, tilt = new Float64Array(3);
    let a = seed >>> 0;
    const random = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    let s8 = 0;
    for (let i = 0; i < 2000; i++) {
      const k = 10 ** (-4 + 6 * (i + 0.5) / 2000), x = 8 * k, w = 3 * (Math.sin(x) - x * Math.cos(x)) / x ** 3;
      s8 += k ** 3 * power(k) * w * w / (2 * Math.PI ** 2) * (6 * Math.LN10 / 2000);
    }
    const norm = SIGMA8 ** 2 / s8;

    const delta = new Float32Array(size);
    for (let i = 0; i < size; i += 2) { const r = Math.sqrt(-2 * Math.log(1 - random())), t = 2 * Math.PI * random(); delta[i] = r * Math.cos(t); delta[i + 1] = r * Math.sin(t); }
    yield* transform(delta, n, -1);

    /* Colour the noise and measure the smoothed peak height and pull at the origin. */
    const kf = 2 * Math.PI / BOX, spectrum = new Float32Array(size / 2), SMOOTH = 5;
    let height = 0, spread = 0, spreadPull = 0;
    waves(n, (p, x, y, z) => {
      const k2 = x * x + y * y + z * z, twice = x > 0 && x < n / 2 ? 2 : 1;
      const P = k2 ? norm * power(kf * Math.sqrt(k2)) * n ** 3 / V : 0, w = Math.exp(-k2 * (kf * SMOOTH) ** 2 / 2), s = Math.sqrt(P);
      spectrum[p / 2] = P;
      delta[p] *= s; delta[p + 1] *= s;
      if (!k2) return;
      height += twice * w * delta[p]; spread += twice * w * w * P;
      tilt[0] -= twice * w * x / k2 * delta[p + 1]; tilt[1] -= twice * w * y / k2 * delta[p + 1]; tilt[2] -= twice * w * z / k2 * delta[p + 1];
      spreadPull += twice * (w / k2) ** 2 * k2 / 3 * P;
    });
    const lift = (peak * Math.sqrt(spread * n ** 3) - height) / spread;
    waves(n, (p, x, y, z) => {
      const k2 = x * x + y * y + z * z; if (!k2) return;
      const w = spectrum[p / 2] * Math.exp(-k2 * (kf * SMOOTH) ** 2 / 2);
      delta[p] += w * lift; delta[p + 1] += w * (tilt[0] * x + tilt[1] * y + tilt[2] * z) / k2 / spreadPull;
    });
    yield;

    /* Zel'dovich: move each particle along the pull of the ripples, once. */
    const D = growth(A0) / growth(1), speed = A0 ** 2 * hubble(A0) * (MATTER / (A0 ** 3 * hubble(A0) ** 2)) ** 0.55;
    for (let axis = 0; axis < 3; axis++) {
      const d = field;
      waves(n, (p, x, y, z) => {
        const k2 = x * x + y * y + z * z, k = axis === 0 ? x : axis === 1 ? y : z;
        const g = k2 && Math.abs(k) < n / 2 ? k / k2 / (2 * Math.PI) : 0;
        d[p] = -delta[p + 1] * g; d[p + 1] = delta[p] * g;
      });
      yield* transform(d, n, 1);
      for (let z = 0, i = axis; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, i += 3) {
        const shift = D * d[(z * n + y) * R + x] / n ** 3;
        pos[i] = ((axis === 0 ? x : axis === 1 ? y : z) + 0.5) / n + shift;
        mom[i] = speed * shift;
      }
      yield;
    }
  }

  /* ---------------------------------------------------------------- gravity */

  function setMesh(m) {
    if (m === M) return;
    M = m;
    field = new Float32Array((m + 2) * m * m); scratch = new Float32Array(m * m);
    green = new Float32Array((m / 2 + 1) * m * m);
    /* Poisson's equation, wave by wave. The two divisions by `cic` undo the
     * blur of putting mass on the mesh and reading the force back. The Gaussian
     * softens the pull at short range: by 1.3 cells on the fine mesh, which has
     * more cells than particles, and hardly at all on the coarse one, which is
     * soft enough by itself. */
    const soften = m > N ? 0.8 : 0.05;
    waves(m, (p, x, y, z) => {
      const k2 = x * x + y * y + z * z; if (!k2) return;
      const sinc = k => k ? Math.sin(Math.PI * k / m) / (Math.PI * k / m) : 1, cic = (sinc(x) * sinc(y) * sinc(z)) ** 2;
      const k = 2 * Math.PI / m * Math.sqrt(k2);
      green[p / 2] = -1.5 * MATTER / (4 * Math.PI ** 2 * k2) * Math.exp(-k * k * soften) / (cic * cic) / m ** 3;
    });
  }

  /* Share each particle's mass among the eight nearest points of mesh d, which
   * has m points along an edge in rows of R. */
  function* deposit(d, m, R) {
    const w = m - 1, mass = (m / N) ** 3;
    d.fill(0);
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i] * m, y = pos[i + 1] * m, z = pos[i + 2] * m, ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
      const fx = x - ix, fy = y - iy, fz = (z - iz) * mass, gz = mass - fz, x0 = ix & w, x1 = (ix + 1) & w;
      const y0 = (iy & w) * R, y1 = ((iy + 1) & w) * R, z0 = (iz & w) * m * R, z1 = ((iz + 1) & w) * m * R;
      const a = gz * (1 - fy), b = gz * fy, c = fz * (1 - fy), e = fz * fy, gx = 1 - fx;
      d[z0 + y0 + x0] += a * gx; d[z0 + y0 + x1] += a * fx; d[z0 + y1 + x0] += b * gx; d[z0 + y1 + x1] += b * fx;
      d[z1 + y0 + x0] += c * gx; d[z1 + y0 + x1] += c * fx; d[z1 + y1 + x0] += e * gx; d[z1 + y1 + x1] += e * fx;
      if (!(i % 98304)) yield;
    }
  }

  /* A visitor's clump: a soft ball of extra matter, `mass` times all that is in
   * the box and `size` wide. It pulls, but is not itself pulled. */
  function addClump(c) {
    const m = M, R = m + 2, s = Math.max(1.2, c.size * m), r = Math.ceil(3 * s), top = c.mass * m ** 3 / (2 * Math.PI * s * s) ** 1.5;
    const [cx, cy, cz] = [c.x * m, c.y * m, c.z * m].map(Math.round);
    for (let z = -r; z <= r; z++) for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      field[(((cz + z) & (m - 1)) * m + ((cy + y) & (m - 1))) * R + ((cx + x) & (m - 1))] += top * Math.exp(-(x * x + y * y + z * z) / (2 * s * s));
    }
  }

  /* Mesh density -> potential -> push on every particle, up to show time `to`. */
  function* kick(to, strength) {
    const m = M, R = m + 2, w = m - 1, d = field;
    yield* transform(d, m, -1);
    for (let i = 0; i < green.length; i++) { d[2 * i] *= green[i]; d[2 * i + 1] *= green[i]; }
    yield* transform(d, m, 1);
    const push = -strength * elapsed(kicked, to, 1) * m / 2;
    kicked = to;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i] * m, y = pos[i + 1] * m, z = pos[i + 2] * m, ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
      const fx = x - ix, fy = y - iy, fz = z - iz;
      const x0 = ix & w, xa = (ix - 1) & w, x1 = (ix + 1) & w, xb = (ix + 2) & w;
      let gx = 0, gy = 0, gz = 0;
      for (let c = 0; c < 4; c++) {
        const oy = c & 1, oz = c >> 1, k = (oy ? fy : 1 - fy) * (oz ? fz : 1 - fz), y0 = iy + oy, z0 = iz + oz;
        const row = ((z0 & w) * m + (y0 & w)) * R;
        gx += k * ((d[row + x1] - d[row + xa]) * (1 - fx) + (d[row + xb] - d[row + x0]) * fx);
        const up = ((z0 & w) * m + ((y0 + 1) & w)) * R, down = ((z0 & w) * m + ((y0 - 1) & w)) * R;
        gy += k * ((d[up + x0] - d[down + x0]) * (1 - fx) + (d[up + x1] - d[down + x1]) * fx);
        const far = (((z0 + 1) & w) * m + (y0 & w)) * R, near = (((z0 - 1) & w) * m + (y0 & w)) * R;
        gz += k * ((d[far + x0] - d[near + x0]) * (1 - fx) + (d[far + x1] - d[near + x1]) * fx);
      }
      mom[i] += push * gx; mom[i + 1] += push * gy; mom[i + 2] += push * gz;
      if (!(i % 49152)) yield;
    }
  }

  /* --------------------------------------------------- pictures to send out */

  /* Follow the middle of the central knot with a shrinking ball. */
  function track(blend) {
    const c = centre.slice(), reach = Math.round(N * 0.2);
    for (let r = 0.07; r > 0.012; r *= 0.72) {
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (let z = -reach; z < reach; z++) for (let y = -reach; y < reach; y++) for (let x = -reach; x < reach; x++) {
        const i = 3 * (((z & (N - 1)) * N + (y & (N - 1))) * N + (x & (N - 1)));
        let dx = pos[i] - c[0], dy = pos[i + 1] - c[1], dz = pos[i + 2] - c[2];
        dx -= Math.round(dx); dy -= Math.round(dy); dz -= Math.round(dz);
        if (dx * dx + dy * dy + dz * dz < r * r) { sx += dx; sy += dy; sz += dz; n++; }
      }
      if (n < 12) break;
      c[0] += sx / n; c[1] += sy / n; c[2] += sz / n;
    }
    for (let k = 0; k < 3; k++) centre[k] += (c[k] - centre[k]) * blend;
  }

  /* The emptiest place at a middling distance from the knot. */
  function findHollow() {
    let least = 1e9;
    const b = N / 8;
    for (let z = 0; z < 16; z++) for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const p = [x, y, z].map(v => (v + 0.5) / 16 - 0.5), r = Math.hypot(...p);
      if (r < 0.2 || r > 0.36) continue;
      let s = 0;
      const at = p.map(v => Math.round(v * N));
      for (let k = -b; k <= b; k += 2) for (let j = -b; j <= b; j += 2) for (let i = -b; i <= b; i += 2) s += soft[(((at[2] + k) & (N - 1)) * N + ((at[1] + j) & (N - 1))) * N + ((at[0] + i) & (N - 1))];
      if (s < least) { least = s; hollow = p; }
    }
  }

  const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
  const half = v => { f32[0] = v; const b = u32[0] + 0x1000, e = ((b >>> 23) & 255) - 112; return e <= 0 ? 0 : ((b >>> 16) & 0x8000) | (e << 10) | ((b >>> 13) & 0x3ff); };

  /* Smooth the picture mesh by 1-2-1 along one axis. */
  function blur(from, to, step) {
    const wrap = step * N;
    for (let i = 0; i < from.length; i++) {
      const k = Math.floor(i / step) & (N - 1);
      to[i] = 0.5 * from[i] + 0.25 * (from[k ? i - step : i - step + wrap] + from[k < N - 1 ? i + step : i + step - wrap]);
    }
  }

  /* What the page needs to draw this moment: how far every particle has moved
   * from its birthplace, the logarithm of the density around it, and the
   * density on a coarse mesh (this moment and the one before) for the haze. */
  function* snapshot() {
    const n = N, w = n - 1, cells = n ** 3;
    yield* deposit(rho, n, n);
    blur(rho, soft, 1); yield;
    blur(soft, temp, n); yield;
    blur(temp, soft, n * n); yield;
    let sum = 0, square = 0;
    for (let i = 0; i < cells; i++) { const l = Math.log(soft[i] + 0.02); sum += l; square += l * l; }
    /* While the ripples are faint, turn up the contrast so that they show. */
    const gain = Math.max(1, 0.9 / Math.sqrt(square / cells - (sum / cells) ** 2));

    const cloud = new Uint8Array(2 * cells);
    for (let i = 0; i < cells; i++) {
      const v = Math.max(0, Math.min(255, Math.round((Math.log(soft[i] + 0.02) * gain + 3) / 9 * 255)));
      cloud[2 * i] = tau ? haze[i] : v; cloud[2 * i + 1] = haze[i] = v;
    }
    yield;
    const moved = new Uint16Array(4 * cells);
    for (let z = 0, i = 0, o = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, i += 3, o += 4) {
      const px = pos[i] * n, py = pos[i + 1] * n, pz = pos[i + 2] * n, ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
      const fx = px - ix, fy = py - iy, fz = pz - iz, x0 = ix & w, x1 = (ix + 1) & w, y0 = (iy & w) * n, y1 = ((iy + 1) & w) * n, z0 = (iz & w) * n * n, z1 = ((iz + 1) & w) * n * n;
      const near = (rho[z0 + y0 + x0] * (1 - fx) + rho[z0 + y0 + x1] * fx) * (1 - fy) + (rho[z0 + y1 + x0] * (1 - fx) + rho[z0 + y1 + x1] * fx) * fy;
      const far = (rho[z1 + y0 + x0] * (1 - fx) + rho[z1 + y0 + x1] * fx) * (1 - fy) + (rho[z1 + y1 + x0] * (1 - fx) + rho[z1 + y1 + x1] * fx) * fy;
      moved[o] = half(pos[i] - (x + 0.5) / n); moved[o + 1] = half(pos[i + 1] - (y + 0.5) / n); moved[o + 2] = half(pos[i + 2] - (z + 0.5) / n);
      moved[o + 3] = half(Math.log(near * (1 - fz) + far * fz + 0.02) * gain);
    }
    const a = scale(tau);
    scope.postMessage({ run, tau, a, age: age(a), n, centre: centre.slice(), hollow, moved, cloud }, [moved.buffer, cloud.buffer]);
  }

  /* ------------------------------------------------------------------- jobs */

  /* { type: 'new', run, seed, peak, n, mesh } starts a universe; { type: 'step',
   * run, dt, gravity, mesh, clumps } moves it on. Each answers with a snapshot. */
  function* work(job) {
    if (job.type === 'new') {
      run = job.run;
      if (N !== job.n) {
        N = job.n; M = 0;
        pos = new Float32Array(3 * N ** 3); mom = new Float32Array(3 * N ** 3);
        rho = new Float32Array(N ** 3); soft = new Float32Array(N ** 3); temp = new Float32Array(N ** 3); haze = new Uint8Array(N ** 3);
      }
      setMesh(job.mesh);
      tau = kicked = 0; centre = [0, 0, 0]; hollow = null;
      yield* ripples(job.seed, job.peak);
    } else {
      if (job.run !== run) return;
      setMesh(job.mesh);
      /* Leapfrog. No single step may stretch space by more than a quarter,
       * and a visitor's clump pulls hard enough to need finer steps. */
      const steps = Math.max(Math.ceil(Math.log(scale(tau + job.dt) / scale(tau)) / 0.25), job.clumps.length ? 2 : 1), dt = job.dt / steps;
      for (let s = 0; s < steps; s++) {
        yield* deposit(field, M, M + 2);
        job.clumps.forEach(addClump);
        yield* kick(tau + dt / 2, job.gravity);
        const drift = elapsed(tau, tau + dt, 2);
        for (let i = 0; i < pos.length; i++) pos[i] += mom[i] * drift;
        tau += dt;
      }
      track(1 - Math.exp(-job.dt / 0.8));
      if (!hollow && scale(tau) > 0.5) findHollow();
    }
    yield* snapshot();
  }

  /* As a worker, finish each job at once. On the page, scope.slice(ms) is
   * called every frame instead and does a little at a time. */
  const jobs = [];
  let current = null;
  scope.onmessage = e => {
    if (scope.sliced) jobs.push(e.data);
    else for (const _ of work(e.data));
  };
  scope.slice = ms => {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      if (!current) { if (!jobs.length) return false; current = work(jobs.shift()); }
      if (current.next().done) current = null;
    }
    return true;
  };
}

/* ---------------------------------------------------------------- shaders */

/* Colour and light of matter at log density u (0 = the average of the
 * universe). Thin gas is a dark teal, threads are hydrogen rose, knots glow
 * warm white with the light of their galaxies. */
const TINT = `
vec3 tint(float u){
  vec3 c = mix(vec3(.02, .34, .46), vec3(.62, .07, .13), smoothstep(-1.0, .3, u));
  c = mix(c, HYDROGEN, smoothstep(.1, 1.2, u));
  c = mix(c, vec3(1., .17, .10), smoothstep(1.4, 2.8, u));
  c = mix(c, vec3(1., .28, .13), smoothstep(2.6, 3.8, u));
  return mix(c, vec3(1., .46, .23), smoothstep(3.6, 5.0, u));
}
// Light per unit of mass. It climbs with density in the threads and eases off
// in the knots, so that both can be seen in one picture.
float light(float u){ return .085 * exp(1.35 * clamp(u, -2.5, 1.7) - .34 * max(u - 1.7, 0.)); }
`;

/* Where tracer number id was born: an even, never-repeating scatter in a ball
 * (Roberts' R3 sequence in whole-number arithmetic, a little shaken). */
const BIRTH = `
vec3 birth(int id, float ball){
  vec3 h = vec3(uint(id) * uvec3(3518319155u, 2882110345u, 2360945575u)) * 2.3283064365386963e-10;
  h = fract(h + (hash31(float(id & 65535) + .5) - .5) * vec3(.02, .02, .02));
  float c = 2. * h.y - 1., s = sqrt(max(0., 1. - c * c)), a = TAU * h.z;
  return ball * pow(h.x, 1. / 3.) * vec3(s * cos(a), c, s * sin(a));
}
`;

/* How much of the light at x, a depth d in front of the camera, is seen. The
 * picture dissolves away from the focus, thin gas first, so the box never
 * shows; distance dims; the lens sees nothing right in front of it; and while
 * the ripples are young only a slice (uSlice deep) is lit, or they would
 * average out. */
const SEEN = `
uniform vec3 uFocus; uniform float uDist, uFog, uSlice;
float seen(vec3 x, float d, float u){
  vec3 r = x - uFocus; float r2 = dot(r, r), s = (d - uDist) / uSlice;
  return exp(-(4. - .9 * clamp(u, -1., 2.5)) * r2 - s * s - max(d - uDist, -.4) * uFog) * (1. - smoothstep(.7, 1.3, sqrt(r2))) * smoothstep(.2, .65, d / uDist);
}
`;

/* For every tracer: its present displacement and log density, and the shape
 * into which its little piece of space has been squeezed and drawn out: the
 * symmetric matrix J J^T, J being how final positions vary with birthplaces. */
const PLACE = `
uniform sampler3D uMoved; uniform float uBall, uReach; uniform int uWide;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 q = birth(p.y * uWide + p.x, uBall);
  vec2 e = vec2(uReach, 0.);
  vec3 a = vec3(1, 0, 0) + (texture(uMoved, q + e.xyy).xyz - texture(uMoved, q - e.xyy).xyz) / (2. * uReach);
  vec3 b = vec3(0, 1, 0) + (texture(uMoved, q + e.yxy).xyz - texture(uMoved, q - e.yxy).xyz) / (2. * uReach);
  vec3 c = vec3(0, 0, 1) + (texture(uMoved, q + e.yyx).xyz - texture(uMoved, q - e.yyx).xyz) / (2. * uReach);
  o = texture(uMoved, q);
  o1 = vec4(a.x * a.x + b.x * b.x + c.x * c.x, a.y * a.y + b.y * b.y + c.y * c.y, a.z * a.z + b.z * b.z + c.z * c.z, 1.);
  o2 = vec4(a.x * a.y + b.x * b.y + c.x * c.y, a.x * a.z + b.x * b.z + c.x * c.z, a.y * a.z + b.y * b.z + c.y * c.z, 1.);
}`;

/* What the tracers and the galaxies share: look a tracer up, blended between
 * the last two snapshots. */
const TRACER = `
uniform sampler2D uA0, uA1, uA2, uB0, uB1, uB2;
uniform mat4 uVP; uniform vec3 uRight, uUp;
uniform float uMix, uForm, uTone, uBall, uInner, uInnerOn, uOn, uMass, uSpace, uPx;
uniform float uLeast, uWidest, uGrains, uGain, uTime; uniform vec2 uRes; uniform int uWide, uCount;
struct Tracer { vec3 q, x; float u, weight; };
Tracer tracer(int id, ivec2 t){
  Tracer s;
  vec4 m = mix(texelFetch(uA0, t, 0), texelFetch(uB0, t, 0), uMix);
  s.q = birth(id, uBall); s.x = s.q + m.xyz * uForm; s.u = m.w * uTone;
  // Nested balls of ever finer tracers: each hands over to the next inside.
  float r = length(s.q);
  s.weight = uOn * (1. - smoothstep(.45 * uBall, uBall, r)) * (1. - uInnerOn * (1. - smoothstep(.45 * uInner, uInner, r)));
  return s;
}
`;

/* Once a frame: where each tracer is on the screen, its colour, and the
 * ellipse that its stretched piece of space makes from here. */
const AIM = `
void main(){
  ivec2 t = ivec2(gl_FragCoord.xy);
  int id = t.y * uWide + t.x;
  o = vec4(9., 9., 0., 0.); o1 = vec4(0.);
  if (id >= uCount) return;
  Tracer s = tracer(id, t);
  vec4 clip = uVP * vec4(s.x, 1.);
  float d = clip.w;
  if (d < .05 * uDist || abs(clip.x) > 1.05 * d || abs(clip.y) > 1.05 * d) return;
  float w = uMass * uGain * s.weight * (light(s.u) + .022 * uGrains) * seen(s.x, d, s.u);
  if (w < uLeast) return;
  vec4 g = mix(texelFetch(uA1, t, 0), texelFetch(uB1, t, 0), uMix), h = mix(texelFetch(uA2, t, 0), texelFetch(uB2, t, 0), uMix);
  mat3 C = mat3(g.x, h.x, h.y, h.x, g.y, h.z, h.y, h.z, g.z) * uForm + mat3(1. - uForm);
  // Inside a knot nothing is finer than the mesh that made it, so blur it by as much.
  float k = uPx / d, z = uSpace * k, blur = .0022 * k * smoothstep(1.8, 3.8, s.u); z *= z; blur = .3 + blur * blur;
  vec3 a = C * uRight, b = C * uUp;
  float xx = dot(uRight, a) * z + blur, yy = dot(uUp, b) * z + blur, xy = dot(uUp, a) * z;
  float mid = .5 * (xx + yy), dif = sqrt(max(.25 * (xx - yy) * (xx - yy) + xy * xy, 1e-6));
  float l1 = sqrt(mid + dif), l2 = sqrt(max(mid - dif, .25));
  vec2 axis = abs(xy) > 1e-5 ? normalize(vec2(mid + dif - yy, xy)) : (xx > yy ? vec2(1., 0.) : vec2(0., 1.));
  // Pieces too large to draw whole are drawn smaller and fainter; the haze fills in for them.
  float s2 = min(l2, uWidest), s1 = min(min(l1, 4.5 * uWidest), s2 * l1 / l2), whole = mix(min(1., 1.25 * s1 / l1), 1., uGrains);
  o = vec4(clip.xy / d, axis * s1);
  // Young matter shows as fine grains instead: the same light on a smaller spot, twinkling.
  vec2 grain = hash21(float(id));
  float area = l1 * l2 * pow(s1 * s2 / (l1 * l2), uGrains);
  float twinkle = mix(1., (.05 + 2.6 * pow(grain.x, 14.)) * (1. + .5 * sin(uTime * 2.4 + grain.y * TAU)), smoothstep(.4, 1., uGrains));
  vec3 c = tint(mix(s.u, min(s.u, 1.9), uGrains)) * w * whole * twinkle * k * k / (TAU * area);
  o1 = vec4(c / (1. + max(c.r, c.g) * .3), s2);
}`;

const SPLAT_VS = `
uniform sampler2D uSpot, uLook; uniform vec2 uRes; uniform int uWide;
out vec3 vCol; out vec2 vP;
void main(){
  ivec2 t = ivec2(gl_InstanceID % uWide, gl_InstanceID / uWide);
  vec4 spot = texelFetch(uSpot, t, 0), look = texelFetch(uLook, t, 0);
  vP = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2. - 1.;
  vec2 across = vec2(-spot.w, spot.z) / max(length(spot.zw), 1e-4) * look.w;
  gl_Position = vec4(spot.xy + (spot.zw * vP.x + across * vP.y) * 3.8 / uRes, 0., 1.);
  vCol = look.rgb;
}`;
const SPLAT_FS = `
in vec3 vCol; in vec2 vP;
void main(){ o = vec4(vCol * max(exp(-1.8 * dot(vP, vP)) - .165, 0.) * 1.15, 1.); }`;

/* Galaxies: some of the tracers light up once enough matter is around them. */
const GALAXY_VS = `
uniform float uSize, uLit;
out vec3 vCol; flat out vec4 vShape;
void main(){
  int id = gl_VertexID;
  ivec2 t = ivec2(id % uWide, id / uWide);
  Tracer s = tracer(id, t);
  vec3 h = hash31(float(id) * 1.37 + 3.1);
  vec4 clip = uVP * vec4(s.x, 1.);
  float d = clip.w, born = smoothstep(1.2, 2.6, s.u + h.y - .5) * uLit;
  float mag = .07 * pow(h.x + .006, -.72);            // few bright ones, many faint
  float w = s.weight * born * mag * seen(s.x, d, s.u);
  float size = uSize * (.45 + .85 * sqrt(mag)) * uPx / d;
  float px = clamp(size, 1.7 * uRes.y / 600., 40.);
  gl_Position = w > .003 ? vec4(clip.xy / d, 0., 1.) : vec4(2., 2., 2., 1.);
  gl_PointSize = px;
  vCol = w * min(1., size * size / (px * px) + .15) * mix(vec3(.95, .90, .92), vec3(1., .66, .34), smoothstep(1., 3.6, s.u + h.z));
  float a = h.z * TAU;
  vShape = vec4(cos(a), sin(a), mix(1.3, 3.8, h.y), smoothstep(2.5, 7., px));
}`;
const GALAXY_FS = `
in vec3 vCol; flat in vec4 vShape;
void main(){
  vec2 p = gl_PointCoord * 2. - 1.;
  float r = dot(p, p); if (r > 1.) discard;
  vec2 e = vec2(dot(p, vShape.xy), dot(p, vec2(-vShape.y, vShape.x)) * vShape.z);
  float l = length(e);
  float disc = exp(-6.5 * l) * 1.1 + exp(-l * l * 220.) * 3.;
  o = vec4(vCol * mix(exp(-r * 4.) * 1.6, disc, vShape.w) * (1. - r), 1.);
}`;

/* The haze: walk along each line of sight through the smoothed density. */
const HAZE_FS = `
uniform sampler3D uCloud; uniform vec3 uEye, uRight, uUp, uFwd;
uniform vec2 uTan; uniform float uMix, uTone, uCell, uYoung, uAmount; uniform int uSteps;
float cloud(vec3 x){ vec2 c = texture(uCloud, x + uCell).rg; return mix(c.r, c.g, uMix) * 9. - 3.; }
void main(){
  vec2 p = uv * 2. - 1.;
  vec3 ray = uFwd + uRight * p.x * uTan.x + uUp * p.y * uTan.y;
  // Even steps in depth d; the ray is 1 long in depth, so a step covers more off axis.
  float reach = min(1.3, 2.2 * uSlice), d0 = max(uDist - reach, .2 * uDist), dd = (uDist + reach - d0) / float(uSteps);
  float d = d0 + dd * hash12(gl_FragCoord.xy), dl = dd * length(ray);
  vec3 sum = vec3(0.);
  for (int i = 0; i < uSteps; i++, d += dd) {
    vec3 x = uEye + ray * d;
    float u = cloud(x);
    if (uYoung > 0.) u = mix(u, .6 * u + .65 * cloud(x * 3. + .37) + .5 * cloud(x * 9. + .11), uYoung);
    u *= uTone;
    vec3 c = tint(min(u, 1.2 + .25 * u)) * (.012 + uAmount * light(u) * exp(min(u, 3.)));
    sum += c * dl * seen(x, d, u);
  }
  o = vec4(sum, 1.);
}`;

/* The ground: the haze through a soft 3 x 3 filter and, over it, the first
 * ripples as one thin, sharp slice through the density. Ripples were nearly
 * alike on every scale, finer than this mesh can hold, so smaller copies of
 * the same field stand in for the fine ones. */
const GROUND_FS = `
uniform sampler2D uHaze; uniform vec2 uPix;
uniform sampler3D uCloud; uniform vec3 uEye, uRight, uUp, uFwd;
uniform vec2 uTan; uniform float uMix, uTone, uMesh, uRipple, uDeep;
// Smooth (tricubic) reading of the density mesh from eight samples.
float smoothCloud(vec3 x){
  x = x * uMesh; vec3 i = floor(x), f = x - i, g = 1. - f;
  vec3 w0 = g * g * g / 6., w1 = 2. / 3. - f * f * (2. - f) * .5, w3 = f * f * f / 6., a = w0 + w1, b = 1. - a;
  vec3 lo = (i + w1 / a - .5) / uMesh, hi = (i + w3 / b + 1.5) / uMesh;
  vec2 s = mix(mix(mix(texture(uCloud, hi).rg, texture(uCloud, vec3(lo.x, hi.yz)).rg, a.x), mix(texture(uCloud, vec3(hi.x, lo.y, hi.z)).rg, texture(uCloud, vec3(lo.xy, hi.z)).rg, a.x), a.y),
               mix(mix(texture(uCloud, vec3(hi.xy, lo.z)).rg, texture(uCloud, vec3(lo.x, hi.y, lo.z)).rg, a.x), mix(texture(uCloud, vec3(hi.x, lo.yz)).rg, texture(uCloud, lo).rg, a.x), a.y), a.z);
  return mix(s.x, s.y, uMix) * 9. - 3.;
}
float cloud(vec3 x){ vec2 c = texture(uCloud, x).rg; return mix(c.r, c.g, uMix) * 9. - 3.; }
void main(){
  vec3 c = texture(uHaze, uv).rgb * 4.;
  c += (texture(uHaze, uv + uPix * vec2(1, 0)).rgb + texture(uHaze, uv - uPix * vec2(1, 0)).rgb + texture(uHaze, uv + uPix * vec2(0, 1)).rgb + texture(uHaze, uv - uPix * vec2(0, 1)).rgb) * 2.;
  c += texture(uHaze, uv + uPix).rgb + texture(uHaze, uv - uPix).rgb + texture(uHaze, uv + uPix * vec2(1, -1)).rgb + texture(uHaze, uv + uPix * vec2(-1, 1)).rgb;
  c = NIGHT * .8 + c / 16.;
  if (uRipple > .002) {
    vec2 p = uv * 2. - 1.;
    vec3 x = uEye + (uFwd + uRight * p.x * uTan.x + uUp * p.y * uTan.y) * uDist;
    float u = (.75 * smoothCloud(x) + .55 * smoothCloud(x * 2.7 + .37) + .45 * cloud(x * 7.3 + .11) + uDeep * .4 * cloud(x * 19.7 + .23)) * uTone;
    c += uRipple * seen(x, uDist, u) * tint(min(u, 1.2 + .15 * u)) * (.03 + .11 * exp(1.1 * u / (1. + .22 * max(u, 0.))));
  }
  o = vec4(c, 1.);
}`;

/* Soft lights drawn as one square: the spark in the middle of the knot
 * (uKind 0) and the mark where a finger dropped a clump (uKind 1). */
const LIGHT_VS = `
uniform vec2 uAtPx, uHalf; out vec2 vP;
void main(){ vP = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2. - 1.; gl_Position = vec4(uAtPx + vP * uHalf, 0., 1.); }`;
const LIGHT_FS = `
uniform float uKind, uAge, uGlow; in vec2 vP;
void main(){
  float r = length(vP); if (r > 1.) discard;
  float edge = 1. - smoothstep(.6, 1., r);
  vec3 c;
  if (uKind < .5) {
    vec2 e = rot(.5) * vP; e.y *= 2.1;
    float l = length(e);
    c = vec3(1., .58, .30) * exp(-l * 11.) * 1.1 + vec3(1., .80, .58) * exp(-l * l * 700.) * 9. + vec3(1., .36, .20) * exp(-r * 6.) * .12;
  } else {
    // A quick bright shell falls inwards, then fainter ones.
    float shells = 0.;
    for (int i = 0; i < 3; i++) { float f = fract(uAge * .42 + float(i) / 3.); shells += exp(-pow((r - .95 * (1. - f * f)) * 9., 2.)) * f * (1. - f) * 4.; }
    float first = exp(-pow((r - .85 * exp(-uAge * 3.5)) * 15., 2.)) * exp(-uAge * 2.2);
    c = (HYDROGEN + vec3(0., .05, .02)) * (shells * .05 + first * .5 + exp(-r * 5.5) * .30) + vec3(1., .55, .30) * (exp(-r * r * 420.) * 3. + exp(-r * 13.) * .6);
  }
  o = vec4(c * uGlow * edge, 1.);
}`;

/* --------------------------------------------------------------- the scene */

const M = SFS.math;
const BASE = 0.75;                       // camera distance at z = 0, in boxes
const FOV = 0.8;
const LIFE = 210;                        // seconds before a universe starts over
const CLUMP_LIFE = 8;
const NOTHING = { a: 0, age: 0, centre: [0, 0, 0] };   // before the first snapshot
/* Good beginnings: seeds whose central knot has handsome threads. */
const SEEDS = [8, 5, 7, 4, 3, 9];

/* Nested balls of tracers (radius in boxes) and, per quality tier, how wide
 * and tall their data textures are and how fine the haze is. */
const BALLS = [1.30, 0.56, 0.29, 0.13];
const TIERS = [
  { size: [[192, 128], [192, 96], [192, 80], [128, 64]], scale: 0.45, haze: 0.18, steps: 22 },
  { size: [[256, 208], [256, 160], [256, 128], [192, 80]], scale: 0.5, haze: 0.22, steps: 28 },
  { size: [[512, 192], [512, 160], [512, 120], [256, 128]], scale: 0.62, haze: 0.3, steps: 40 },
];
const GALAXIES = [0.08, 0.10, 0.10];     // share of the tracers in each ball that carry one

SFS.scene({
  id: 'web', order: 0, span: 14, bloom: 0.12, vignette: 0.9,
  orbit: { yaw: 0.5, pitch: 0.32, minPitch: -1.3, maxPitch: 1.3, drift: 0.022 },

  controls: [
    { type: 'slider', id: 'gravity', label: 'Strength of gravity', min: 0, max: 2, step: 0.01, value: 1, format: v => v < 0.005 ? 'off' : v.toFixed(2) + ' x ours', on(v) { SFS.byId.web.gravity = v; } },
    { type: 'button', id: 'again', label: 'Start again', on() { SFS.byId.web.restart(); } },
  ],

  async init(G) {
    const mine = ['common', 'hash'];
    SFS.glsl.webTint = TINT; SFS.glsl.webBirth = BIRTH; SFS.glsl.webSeen = SEEN; SFS.glsl.webTracer = TRACER;
    this.place = G.screen('web place', PLACE, { chunks: [...mine, 'webBirth'], outputs: 3 });
    this.aim = G.screen('web aim', AIM, { chunks: [...mine, 'webTint', 'webBirth', 'webSeen', 'webTracer'], outputs: 2 });
    this.splat = G.shader('web splat', SPLAT_VS, SPLAT_FS);
    this.galaxy = G.shader('web galaxy', GALAXY_VS, GALAXY_FS, { chunks: [...mine, 'webBirth', 'webSeen', 'webTracer'] });
    this.hazeP = G.screen('web haze', HAZE_FS, { chunks: [...mine, 'webTint', 'webSeen'] });
    this.ground = G.screen('web ground', GROUND_FS, { chunks: [...mine, 'webTint', 'webSeen'] });
    this.lay = G.screen('web lay', `
      uniform sampler2D uThreads; uniform float uCalm;
      void main(){ o = vec4(texture(uThreads, uv).rgb * (1. - uCalm * smoothstep(.3, .0, uv.y)), 1.); }`);
    this.light = G.shader('web light', LIGHT_VS, LIGHT_FS);

    this.G = G; this.gravity = 1; this.run = 0; this.clumps = []; this.waiting = [];
    this.tier = -1; this.aims = null; this.stretch = 1; this.starved = 0;
    this.clock = 0; this.form = this.tone = 0; this.phase = 'rewind'; this.turned = 1;
    this.shots = []; this.z = 0;
    this.connect();
    this.begin();
  },

  /* ------------------------------------------------- talking to the physics */

  connect() {
    this.n = 64;
    this.port = SFS.worker(universe);
    if (!this.port) return this.onPage();
    this.port.onmessage = e => this.receive(e.data);
    this.port.onerror = () => { if (!this.scope) { this.onPage(); this.begin(); } };
  },

  /* No workers here: run a smaller universe on the page itself, in thin slices. */
  onPage() {
    this.n = 32;
    this.scope = { sliced: true, postMessage: shot => this.receive(shot) };
    universe(this.scope);
    this.port = { postMessage: data => this.scope.onmessage({ data }) };
  },

  /* Order a new universe. Its first two snapshots collect in `fresh` until the
   * old one has been wound back. */
  begin() {
    this.run++; this.pending = 0; this.fresh = []; this.clumps = []; this.touched = false;
    this.ask({ type: 'new', seed: SEEDS[(this.run - 1) % SEEDS.length], peak: 4.5 });
    this.advance(0.2);
  },

  advance(dt) {
    /* A clump has to outweigh the whole box to move things within seconds. It
     * comes at once and lets go slowly, so that what it gathered does not fly
     * apart. Close up it is smaller and lighter, to leave the knot whole. */
    const clumps = this.clumps.map(c => ({ x: c.at[0], y: c.at[1], z: c.at[2], size: 0.036 * c.part, mass: 3.5 * c.part ** 2 * M.smooth(CLUMP_LIFE, 2, c.age) }));
    this.ask({ type: 'step', dt, gravity: this.gravity, clumps });
  },

  ask(job) {
    const fine = this.n === 64 && this.tier > 0 && !this.coarse;
    this.pending++;
    this.port.postMessage(Object.assign(job, { run: this.run, n: this.n, mesh: fine ? 128 : 64 }));
  },

  receive(shot) {
    if (shot.run !== this.run) return;
    this.pending--;
    (this.fresh || this.shots).push(shot);
    if (!this.pending) this.waiting.splice(0).forEach(f => f());
  },

  settle() { return this.pending && !this.scope ? new Promise(f => this.waiting.push(f)) : null; },

  /* ---------------------------------------------------------- graphics memory */

  /* Allocate for a quality tier. `sides` holds the two snapshots on screen. */
  fit(tier) {
    const G = this.G, n = this.n;
    this.tier = tier;
    if (!this.sides || this.sides[0].moved.w !== n) {
      this.cloud = G.texture3D(n, n, n, { fmt: 'rg8', wrap: 'repeat', data: new Uint8Array(2 * n ** 3) });
      this.sides = [0, 1].map(() => ({ moved: G.texture3D(n, n, n, { fmt: 'rgba16f', wrap: 'repeat', data: new Uint16Array(4 * n ** 3) }), balls: [] }));
    }
    if (this.aims) this.aims.forEach(t => t.dispose());
    this.aims = TIERS[tier].size.map(([w, h]) => G.target(w, h, { fmt: 'rgba32f', count: 2, filter: 'nearest' }));
    for (const side of this.sides) {
      side.balls.forEach(t => t.dispose());
      side.balls = TIERS[tier].size.map(([w, h]) => G.target(w, h, { count: 3, filter: 'nearest' }));
      this.settleTracers(side);
    }
  },

  /* Work out where every tracer is, and its shape, for one snapshot. */
  settleTracers(side) {
    side.balls.forEach((t, i) => {
      const gap = BALLS[i] * Math.cbrt(4.18879 / (t.w * t.h));
      this.G.pass(this.place, t, { uMoved: side.moved, uBall: BALLS[i], uReach: Math.max(0.5 * gap, 0.5 / this.n), uWide: t.w });
    });
  },

  show(side, shot) { side.moved.update(shot.moved); this.settleTracers(side); },

  /* ------------------------------------------------------------------- time */

  enter() { this.arriving = true; },

  cue() { if (this.clock > 6 && !this.hurry) this.restart(); },

  /* Wind the web back into smoothness, then let a new one grow. */
  restart() {
    if (this.phase === 'rewind') return;
    this.phase = 'rewind'; this.turned = 0; this.hurry = false;
    this.begin();
  },

  step(dt, { z, q }) {
    this.z = z;
    if (this.arriving) {
      this.arriving = false;
      if (z < 0 && this.clock > 0) { this.restart(); this.turned = 1; }
      this.hurry = z > 0.15 && this.clock < 20;     // from the galaxy: a web should be there
    }
    if (this.scope) this.scope.slice(5);
    if (q !== this.tier) this.fit(q);
    for (const c of this.clumps) c.age += dt;
    this.clumps = this.clumps.filter(c => c.age < CLUMP_LIFE);

    if (this.phase === 'rewind') {
      this.turned = Math.min(1, this.turned + dt / 1.8);
      this.form = this.tone = 1 - M.smooth(0, 1, this.turned);
      if (this.turned < 1 || this.fresh.length < 2) return;
      this.shots = this.fresh; this.fresh = null;
      this.shots.forEach((shot, i) => this.show(this.sides[i], shot));
      this.cloud.update(this.shots[1].cloud);
      this.phase = 'grow'; this.clock = this.born = 0;
    }

    this.born += dt;
    this.form = M.smooth(0, 1.2, this.born); this.tone = M.smooth(0, 1.4, this.born);
    /* The show runs on the clock, but never past the last snapshot: when the
     * physics is late, time slows down softly and the next steps are longer. */
    const gap = this.shots[1].tau - this.shots[0].tau, lead = this.shots[this.shots.length - 1].tau - this.clock;
    const rate = M.clamp(lead / (0.5 * gap));
    this.clock += dt * rate * (this.hurry ? 5 : 1);
    if (rate < 1) this.starved += dt;
    if (this.starved > 0.6) { this.starved = 0; if (this.stretch < 2) this.stretch *= 1.2; else this.coarse = true; }
    if (this.clock >= this.shots[1].tau && this.shots.length > 2) {
      this.shots.shift(); this.sides.reverse();
      this.show(this.sides[1], this.shots[1]); this.cloud.update(this.shots[1].cloud);
    }
    this.clock = Math.min(this.clock, this.shots[1].tau);
    if (this.clock > 22) this.hurry = false;
    if (!this.pending && this.shots.length < 3) this.advance(0.2 * this.stretch * (this.hurry ? 3.5 : 1));
    if (this.clock > LIFE && z < 0.3) this.restart();
  },

  /* A value from the snapshots, blended to this moment. */
  now(get) {
    const [a, b] = this.shots; if (!a) return get(NOTHING);
    return M.lerp(get(a), get(b), this.blend());
  },
  blend() { const [a, b] = this.shots; return a ? M.clamp((this.clock - a.tau) / (b.tau - a.tau)) : 0; },

  /* ---------------------------------------------------------------- picture */

  lens({ z, aspect, yaw, pitch }) {
    const dist = BASE * (1 + 1.1 * Math.max(0, 1 - aspect)) / this.span ** z;
    const knot = [0, 1, 2].map(k => this.now(s => s.centre[k]) * this.form);
    /* At rest the knot sits a little above the middle, clear of the words. */
    const cam = M.orbit({ yaw, pitch, dist, aspect, fov: FOV, at: knot }), drop = -0.07 * dist * Math.exp(-((z / 0.16) ** 2));
    return Object.assign(M.orbit({ yaw, pitch, dist, aspect, fov: FOV, at: M.add(knot, M.scale(cam.up, drop)) }), { dist, knot });
  },

  /* A target that follows the size of the picture. */
  sized(key, w, h) {
    w = Math.round(w); h = Math.round(h);
    if (!this[key] || this[key].w !== w || this[key].h !== h) { if (this[key]) this[key].dispose(); this[key] = this.G.target(w, h); }
    return this[key];
  },

  render(view) {
    const G = this.G, tier = TIERS[this.tier], cam = this.lens(view), { w, h, z, target } = view, near = M.smooth(0, 0.6, z);
    const a = this.now(s => s.a), mix = this.blend(), add = { blend: 'add' };
    /* The look ripens with the scale factor a: first a sharp slice of ripples
     * and fine grains, then a deeper and deeper view of drawn-out threads. */
    const young = 1 - M.smooth(0.05, 0.38, a), grains = 1 - M.smooth(0.07, 0.30, a), ripple = 1 - M.smooth(0.06, 0.22, a);
    const slice = M.lerp(0.035 * cam.dist, 2, (1 - young) ** 2);
    const finer = 1 + Math.round(4 * young) / 10;     // a thin slice needs fewer steps, and has finer detail
    const haze = this.sized('hazeT', w * tier.haze * finer, h * tier.haze * finer), threads = this.sized('threadT', w * tier.scale, h * tier.scale);

    const lens = { uRight: cam.right, uUp: cam.up, uFocus: cam.knot, uDist: cam.dist, uFog: 1.9, uMix: mix, uTone: this.tone };
    const rays = Object.assign({ uCloud: this.cloud, uEye: cam.eye, uFwd: cam.fwd, uTan: [cam.tanHalf * cam.aspect, cam.tanHalf], uSlice: slice }, lens);
    G.pass(this.hazeP, haze, Object.assign({
      uCell: 0.5 / this.n, uSteps: Math.round(tier.steps / finer ** 2), uYoung: young,
      uAmount: M.lerp(0.15, 0.05, near) * M.lerp(1, 0.75 * BASE / cam.dist, young),
    }, rays));
    G.pass(this.ground, threads, Object.assign({
      uHaze: haze, uPix: [1 / haze.w, 1 / haze.h], uMesh: this.n,
      uRipple: ripple * M.lerp(1, 0.6, near) * (0.3 + 0.7 * this.tone), uDeep: M.smooth(0, 0.4, z),
    }, rays));

    const balls = this.crowd(z), px = threads.h / (2 * cam.tanHalf);
    const shared = Object.assign({ uVP: cam.VP, uForm: this.form, uSlice: Math.max(slice, 0.4 * cam.dist) }, lens);
    const look = {
      uPx: px, uGrains: grains, uTime: view.time,
      uWidest: M.lerp(3.4, 0.8, grains) * threads.h / 600,           // half the width of the broadest thread, in pixels
      uGain: 1 + 0.9 * Math.exp(-(((a - 0.22) / 0.09) ** 2)),        // help for the first threads, while they are thin
      uLeast: 0.02 * (cam.dist / px) ** 2,                           // too faint to be worth drawing
    };
    balls.forEach((ball, i) => {
      if (!ball.uOn) return;
      const aim = this.aims[i];
      G.pass(this.aim, aim, Object.assign({}, shared, ball, look));
      G.drawIds(this.splat, threads, { uSpot: aim.texs[0], uLook: aim.texs[1], uRes: [threads.w, threads.h], uWide: ball.uWide }, { mode: 'strip', count: 4, instances: ball.uCount, state: add });
    });
    G.pass(this.lay, target, { uThreads: threads, uCalm: 0.4 * Math.exp(-((z / 0.2) ** 2)) });

    /* The first galaxies light up a few hundred million years after the start. */
    const lit = this.tone * M.smooth(0.08, 0.35, a);
    GALAXIES.forEach((part, i) => {
      if (balls[i].uOn) G.drawIds(this.galaxy, target, Object.assign({}, shared, balls[i], { uPx: h / (2 * cam.tanHalf), uRes: [w, h], uLit: lit, uSize: 0.0045 * [1.4, 1, 0.6][i] }), { count: Math.round(balls[i].uCount * part), state: add });
    });

    const spark = M.smooth(0.25, 0.6, a) * this.tone ** 3 * M.smooth(-0.1, 0.5, z);
    if (spark > 0.01) this.glow(cam, target, cam.knot, 0.055 * (0.6 + 0.4 * near), { uKind: 0, uGlow: spark, uAge: 0 });
    for (const c of this.clumps) this.glow(cam, target, c.at, 0.17 * c.part, { uKind: 1, uAge: c.age, uGlow: M.smooth(0, 0.08, c.age) * M.smooth(4.5, 1.5, c.age) });
  },

  /* What the shaders need to know about each ball of tracers at zoom z. Any
   * first part of a ball's tracers is itself an even scatter, so a ball can be
   * thinned out where it matters less: the wide one close up, for instance. */
  crowd(z) {
    const near = M.smooth(0, 0.45, z), [A, B] = this.sides;
    const share = [M.lerp(1, 0.4, M.smooth(-0.3, 0.05, z)) * (1 - 0.6 * near), 1, 0.4 + 0.45 * near, 1];
    const on = [1, 1, M.smooth(-0.25, 0.1, z), M.smooth(0.12, 0.45, z), 0];
    return BALLS.map((ball, i) => {
      const p = A.balls[i].texs, q = B.balls[i].texs, wide = A.balls[i].w, count = Math.round(wide * A.balls[i].h * share[i]);
      return {
        uA0: p[0], uA1: p[1], uA2: p[2], uB0: q[0], uB1: q[1], uB2: q[2], uWide: wide, uCount: count,
        uBall: ball, uInner: BALLS[i + 1] || 0.01, uOn: on[i], uInnerOn: on[i + 1],
        uMass: 4.18879 * ball ** 3 / count, uSpace: 0.55 * ball * Math.cbrt(4.18879 / count),
      };
    });
  },

  /* One soft light at a place in the box, `size` boxes in radius. */
  glow(cam, target, at, size, uniforms) {
    const p = M.project(cam.VP, at); if (p.w < 0.01) return;
    const half = size / (p.w * cam.tanHalf);
    this.G.drawIds(this.light, target, Object.assign({ uAtPx: [p.x, p.y], uHalf: [half / cam.aspect, half] }, uniforms), { mode: 'strip', count: 4, state: { blend: 'add' } });
  },

  /* A tap drops a heavy clump where the finger is, as deep in as the knot. */
  pointer(e) {
    if (e.type !== 'tap' || this.phase !== 'grow') return false;
    const cam = this.lens({ z: this.z, aspect: e.aspect, yaw: this.orbit.yaw, pitch: this.orbit.pitch }), reach = cam.dist * cam.tanHalf;
    const at = M.add(cam.at, M.add(M.scale(cam.right, e.x * reach * e.aspect), M.scale(cam.up, e.y * reach)));
    this.clumps.push({ at, age: 0, part: Math.min(1, cam.dist / BASE) }); this.touched = true;
    if (this.clumps.length > 4) this.clumps.shift();
    SFS.sound('thump', { v: 0.6, x: e.x });
    return true;
  },

  labels(view) {
    const cam = this.lens(view), rest = 1 - M.smooth(0.1, 0.24, Math.abs(view.z)), a = this.now(s => s.a), out = [];
    const pin = (at, text, dy, strength) => { const p = M.project(cam.VP, at); if (p.w > 0 && strength > 0.02 && Math.abs(p.x) < 0.8 && p.y > -0.45 && p.y < 0.85) out.push({ x: p.x, y: p.y + dy, text, a: strength }); };
    pin(cam.knot, 'a crowd of galaxies', 0.12, rest * this.tone * M.smooth(0.45, 0.6, a));
    const hollow = this.shots[1] && this.shots[1].hollow;
    if (hollow && !this.touched) {
      /* Only while it lies near the focal plane: otherwise threads cross in front of it. */
      const depth = M.project(cam.VP, hollow).w - cam.dist;
      pin(hollow, 'almost empty', 0, 0.7 * rest * this.tone * M.smooth(0.55, 0.75, a) * M.smooth(0.16, 0.08, Math.abs(depth)));
    }
    return out;
  },

  readout() {
    if (!this.shots.length) return '';
    if (this.phase === 'rewind') return 'starting again';
    const age = this.now(s => s.age), when = age < 1 ? Math.round(age * 100) * 10 + ' million' : age.toFixed(1) + ' billion';
    return `${when} years after the start` + (Math.abs(age - 13.8) < 0.15 ? ': today' : age > 13.8 ? ', in our future' : '');
  },
});

})();
