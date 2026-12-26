#!/usr/bin/env node
/* Look at a scene without a graphics card.
 *
 *   node tools/shot.mjs galaxy --t 2,8 --z -0.6,0,0.6 --out /tmp/galaxy.png
 *
 * Runs the scene in headless Chromium at a fixed time step and writes one
 * contact sheet: a row for each time, a column for each zoom.
 *
 *   --t 2,8            seconds of simulation at which to look (rows)
 *   --z -0.6,0,0.6     zoom positions (columns), see docs/SCENES.md
 *   --w 640 --h 400    size of each picture;  --phone is 390 x 780
 *   --q 0|1|2          quality tier (default 1)
 *   --dt 0.0333        time step
 *   --yaw 1 --pitch .3 fix the camera
 *   --act tap@2:0.3,-0.1        tap at t = 2 s, x = 0.3, y = -0.1 (-1..1, y up)
 *   --act down@2:0,0 --act move@2.1:0.2,0,0.2,0 --act up@2.2:0.2,0   (x,y,dx,dy)
 *   --act heat=0.8@3            set the control with id "heat" to 0.8 at t = 3 s
 *   --act burst@3               press the button with id "burst"
 *   --Z 3.5            instead of a scene: the finished composite at that zoom
 *   --bench            wait for the machine to be free, then time it
 *   --js "expr"        evaluate an expression in the page afterwards and print it
 */
import { createRequire } from 'module';
import fs from 'fs'; import path from 'path'; import os from 'os'; import { fileURLToPath } from 'url'; import { execSync } from 'child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); }
catch { ({ chromium } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright')); }

const argv = process.argv.slice(2), o = { t: '4', z: '0', w: 640, h: 400, q: 1, dt: 1 / 30, acts: [], out: path.join(os.tmpdir(), 'shot.png') };
let scene = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--phone') { o.w = 390; o.h = 780; } else if (a === '--bench') o.bench = true;
  else if (a === '--act') o.acts.push(argv[++i]);
  else if (a.startsWith('--')) o[a.slice(2)] = argv[++i]; else scene = a;
}
const nums = s => String(s).split(',').map(Number);
const acts = o.acts.map(s => {
  let m;
  if ((m = s.match(/^(tap|down|move|up)@([\d.]+):(.+)$/))) { const [x, y, dx, dy] = nums(m[3]); return { type: m[1], at: +m[2], x, y, dx, dy }; }
  if ((m = s.match(/^(\w+)=(.+)@([\d.]+)$/))) { const v = m[2].includes(',') ? nums(m[2]) : isNaN(+m[2]) ? m[2] : +m[2]; return { control: m[1], value: v, at: +m[3] }; }
  if ((m = s.match(/^(\w+)@([\d.]+)$/))) return { control: m[1], at: +m[2] };
  throw new Error('cannot read --act ' + s);
});

/* A queue, so that several people working at once do not starve each other. */
const slots = 3, lockDir = path.join(os.tmpdir(), 'sfs-shot-locks'), mine = [];
fs.mkdirSync(lockDir, { recursive: true });
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const take = i => {
  const f = path.join(lockDir, 'slot' + i);
  try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); mine.push(f); return true; }
  catch { try { if (!alive(+fs.readFileSync(f, 'utf8'))) fs.unlinkSync(f); } catch {} return false; }
};
const release = () => mine.splice(0).forEach(f => { try { fs.unlinkSync(f); } catch {} });
process.on('exit', release); process.on('SIGINT', () => process.exit(1)); process.on('SIGTERM', () => process.exit(1));
const nap = ms => new Promise(r => setTimeout(r, ms));
if (o.bench) { for (let i = 0; i < slots; i++) while (!take(i)) await nap(200); }
else for (;;) { let got = false; for (let i = 0; i < slots && !got; i++) got = take(i); if (got) break; await nap(150 + Math.random() * 200); }

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let bad = 0;
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') { if (/GPU stall|swiftshader/i.test(m.text())) return; bad++; console.log(`[${m.type()}]`, m.text().slice(0, 6000)); } else if (o.verbose) console.log(m.text()); });
  page.on('pageerror', e => { bad++; console.log('[page error]', e.message); });
  await page.goto('about:blank');
  const files = ['js/core.js'];
  if (fs.existsSync(path.join(root, 'js/data'))) for (const f of fs.readdirSync(path.join(root, 'js/data'))) if (!scene || f.replace('.js', '') === scene) files.push('js/data/' + f);
  for (const f of fs.readdirSync(path.join(root, 'js/scenes')).sort()) if (!scene || f === scene + '.js') files.push('js/scenes/' + f);
  if (scene && !files.some(f => f.endsWith(`scenes/${scene}.js`))) throw new Error(`js/scenes/${scene}.js does not exist`);
  for (const f of files) await page.addScriptTag({ path: path.join(root, f) });
  const T = nums(o.t), Zs = o.Z ? nums(o.Z) : nums(o.z);
  const res = await page.evaluate(async ({ scene, T, Zs, w, h, q, dt, acts, yaw, pitch, composite }) => {
    const sheet = document.createElement('canvas'), pad = 4, bar = 18; sheet.width = Zs.length * (w + pad) - pad; sheet.height = T.length * (h + pad + bar) - pad;
    const c = sheet.getContext('2d'); c.fillStyle = '#222'; c.fillRect(0, 0, sheet.width, sheet.height); c.font = '12px monospace';
    const log = []; let now = 0;
    for (let r = 0; r < T.length; r++) for (let k = 0; k < Zs.length; k++) {
      const secs = k === 0 ? Math.max(0, T[r] - now) : 0; const z = Zs[k];
      const cur = now; now += secs;
      const R = await SFS.test({ scene, z: composite ? 0 : z, Z: composite ? z : null, seconds: secs, dt, w, h, q, yaw, pitch, acts: acts.map(a => Object.assign({}, a, { at: a.at - cur })).filter(a => a.at >= 0 && a.at < secs) });
      const img = new Image(); img.src = R.png; await img.decode();
      const x = k * (w + pad), y = r * (h + pad + bar);
      c.drawImage(img, x, y); c.fillStyle = '#ccc'; c.fillText(`t=${T[r]}s z=${z} ${R.readout || ''}`, x + 4, y + h + 13);
      for (const L of R.labels || []) { const lx = x + (L.x * .5 + .5) * w, ly = y + (.5 - L.y * .5) * h; c.fillStyle = '#fff'; c.globalAlpha = L.a ?? 1; c.fillRect(lx - 1, ly - 1, 3, 3); c.fillText(L.text, lx + 6, ly + 4); c.globalAlpha = 1; }
      delete R.png; log.push(Object.assign({ t: T[r], z }, R));
    }
    return { png: sheet.toDataURL('image/png'), log };
  }, { scene, T, Zs, w: +o.w, h: +o.h, q: +o.q, dt: +o.dt, acts, yaw: o.yaw === undefined ? null : +o.yaw, pitch: o.pitch === undefined ? null : +o.pitch, composite: !!o.Z });
  fs.writeFileSync(o.out, Buffer.from(res.png.split(',')[1], 'base64'));
  for (const l of res.log) { if (l.glError) bad++; console.log(JSON.stringify(l)); }
  if (o.js) console.log('js:', JSON.stringify(await page.evaluate(o.js)));
  console.log((bad ? 'PROBLEMS: ' + bad + '. ' : 'clean. ') + 'wrote ' + o.out);
} catch (e) { bad++; console.log('FAILED', e.message); } finally { await browser.close(); release(); }
process.exit(bad ? 1 : 0);
