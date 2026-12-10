#!/usr/bin/env node
// 构建单文件 HTML：打包 three.js + 应用代码，内联地形贴图、景点数据与实拍照片
// 用法: node scripts/build.mjs [--dev]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dev = process.argv.includes('--dev');
const mime = { '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const dataUri = (fp) => `data:${mime[path.extname(fp)]};base64,${fs.readFileSync(fp).toString('base64')}`;

const result = await esbuild.build({
  entryPoints: [path.join(ROOT, 'src/main.js')],
  bundle: true,
  format: 'iife',
  minify: !dev,
  write: false,
  target: ['es2020'],
  legalComments: 'none',
  logLevel: 'warning',
});
let js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');

const T = path.join(ROOT, 'build', 'terrain');
const assets = {
  height: dataUri(path.join(T, 'height.png')),
  mask: dataUri(path.join(T, 'mask.png')),
  albedo: dataUri(path.join(T, 'albedo.webp')),
  base: dataUri(path.join(T, 'base.webp')),
};
const P = path.join(ROOT, 'build', 'photos');
const idx = JSON.parse(fs.readFileSync(path.join(P, 'index.json'), 'utf8'));
const photos = {}, thumbs = {};
for (const [k, f] of Object.entries(idx.photos)) photos[k] = dataUri(path.join(P, f));
for (const [k, f] of Object.entries(idx.thumbs)) thumbs[k] = dataUri(path.join(P, f));

let html = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8');
const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
const put = (tag, val) => {
  if (!html.includes(tag)) throw new Error('模板缺少占位符 ' + tag);
  html = html.replace(tag, () => val);
};
put('/*__CSS__*/', css);
put('/*__ASSETS__*/', json(assets));
put('/*__PHOTOS__*/', json(photos));
put('/*__THUMBS__*/', json(thumbs));
put('/*__JS__*/', js);
const note = '<!-- 河南 · 3D 旅行景点导览（单文件，可直接打开或 iframe 内嵌）｜three.js r170 © three.js authors (MIT) -->\n';
html = html.replace('<!doctype html>\n', '<!doctype html>\n' + note);

fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
const out = path.join(ROOT, 'dist', 'henan-3d-guide.html');
fs.writeFileSync(out, html);
const kb = (n) => (n / 1024).toFixed(0) + ' KB';
console.log(`JS ${kb(js.length)} ｜ 地形贴图 ${kb(Object.values(assets).reduce((s, u) => s + u.length, 0))} ｜ 照片 ${kb(Object.values(photos).reduce((s, u) => s + u.length, 0))}（${Object.keys(photos).length} 张）+ 缩略图 ${kb(Object.values(thumbs).reduce((s, u) => s + u.length, 0))}`);
console.log(`已生成 ${path.relative(ROOT, out)}  ${kb(fs.statSync(out).size)}`);
