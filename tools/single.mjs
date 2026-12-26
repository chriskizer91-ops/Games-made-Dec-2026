#!/usr/bin/env node
/* Pack the whole piece into one HTML file that can be sent, saved and opened
 * by itself, offline too (it then uses a font from the device).
 *
 *   node tools/single.mjs [out.html]
 */
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(root, 'snowflake-from-scratch.html'));
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

let html = read('index.html');
html = html.replace(/<link rel="stylesheet" href="(?!https?:)([^"]+)">/g, (_, f) => `<style>\n${read(f)}</style>`);
html = html.replace(/<script src="(?!https?:)([^"]+)"><\/script>/g, (_, f) => `<script>\n${read(f).replace(/<\/script/gi, '<\\/script')}</script>`);
if (/(?:src|href)="(?!https?:|data:|#)[^"]+\.(?:js|css)"/.test(html)) throw new Error('something was not packed');
fs.writeFileSync(out, html);
console.log(`${out}  ${(html.length / 1048576).toFixed(2)} MB`);
