#!/usr/bin/env node
// 生成人工核验页（供能看图的读者逐条过目）：
//   dist/photo-audit.html  每个景点的实拍照片、图注、作者/许可/来源链接，以及“照片为何判定拍的是这个景点”的证据
//   dist/tour-audit.html   逐站导览截图与核验结果（若已运行 tools/verify.mjs）
//   dist/embed-demo.html   iframe 内嵌预览示例
// 用法: node tools/make_audit.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const dist = path.join(ROOT, 'dist');
fs.mkdirSync(dist, { recursive: true });
const A = path.join(ROOT, 'data', 'attractions');
const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'attractions.json'), 'utf8'));
const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'photos', 'index.json'), 'utf8'));
const CSS = `body{margin:0;background:#0b1220;color:#e9eef6;font:14px/1.6 "PingFang SC","Microsoft YaHei",sans-serif}
header{padding:20px 24px;border-bottom:1px solid #1e2a40}h1{margin:0 0 6px;font-size:20px}p.sub{margin:0;color:#93a1b5}
.wrap{padding:16px 24px 40px}.row{display:grid;grid-template-columns:210px 300px 1fr;gap:16px;padding:14px 0;border-bottom:1px solid #1a2438;align-items:start}
.row img{width:300px;height:auto;border-radius:8px;display:block;background:#111a2c}.thumbs{display:flex;gap:8px;margin-top:8px}.thumbs img{width:96px}
.meta b{font-size:16px}.tag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:99px;border:1px solid #2a3a58;margin-left:6px;color:#b9c5d8}
.warn{color:#ffb38a}.ok{color:#7fd6a8}a{color:#9cc7ff}.ev{color:#93a1b5;font-size:12.5px;margin-top:4px}
.stop{display:grid;grid-template-columns:360px 1fr;gap:16px;padding:14px 0;border-bottom:1px solid #1a2438}.stop img{width:360px;border-radius:8px}
.pill{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;margin-right:6px}.pass{background:#123524;color:#7fd6a8}.fail{background:#3a1a1a;color:#ff9a8a}
iframe{border:1px solid #1e2a40;border-radius:12px;background:#000}`;

// ---------- 照片核验 ----------
let rows = '';
let nPhoto = 0, nWeak = 0, nFlag = 0, nPending = 0;
for (const a of list) {
  const ph = JSON.parse(fs.existsSync(path.join(A, a.id + '.photos.json')) ? fs.readFileSync(path.join(A, a.id + '.photos.json'), 'utf8') : '[]');
  const imgs = ph.map((p, i) => {
    const key = `${a.id}_${i + 1}`;
    const f = idx.photos[key];
    nPhoto++;
    if (p.evidenceWeak) nWeak++;
    const ev = p.evidence || {};
    const evs = [ev.category && `分类：${ev.category}`, ev.geoKm != null && `地理标签距景点 ${ev.geoKm} km`, ev.depicts && `结构化数据 depicts ${ev.depicts}`, ev.usedOn && `用于维基条目「${ev.usedOn}」`, ev.wikidataImage && '维基数据主图', ev.nameInMeta && `名称命中（${ev.nameInMeta}）`, ev.keywords && `关键词：${ev.keywords.join('、')}`, ev.photoLikeness != null && `照片度 ${ev.photoLikeness}`].filter(Boolean).join('；');
    return `<img src="../build/photos/${esc(f || '')}" alt="${esc(a.name)} 照片 ${i + 1}" loading="lazy">
      <div class="ev">图 ${i + 1}：${esc(a.photos[i]?.caption || p.caption)} ｜ © ${esc(p.author)} ｜ <a href="${esc(p.licenseUrl || p.sourceUrl)}" target="_blank" rel="noopener">${esc(p.license)}</a> ｜ 来源 <a href="${esc(p.sourceUrl)}" target="_blank" rel="noopener">${esc(p.source)}</a> ｜ ${esc(p.title)}</div>
      <div class="ev">判定依据：${esc(evs || '（无）')}${p.evidenceWeak ? ' <span class="warn">⚠ 证据偏弱：未命中分类/名称，仅凭地理标签或画面倾向</span>' : ''}</div>`;
  }).join('');
  if (a.photoFlag) nFlag++;
  if (a.pending) nPending++;
  rows += `<div class="row"><div class="meta"><b>${esc(a.name)}</b><span class="tag">${esc(a.tier)}</span><span class="tag">${esc(a.level)}</span><br><span class="ev">${esc(a.city)} ${esc(a.county)} ｜ ${a.lat.toFixed(4)}, ${a.lon.toFixed(4)}</span>
    <div class="ev">${esc(a.oneLine || '')}</div>${a.photoFlag ? `<div class="ev warn">采集员提示：${esc(a.photoFlag)}</div>` : ''}${a.pending ? '<div class="ev warn">文案待补</div>' : ''}</div>
    <div>${ph.length ? imgs : '<span class="warn">无照片</span>'}</div><div class="ev">${esc((a.highlights || []).join(' · '))}</div></div>`;
}
fs.writeFileSync(path.join(dist, 'photo-audit.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>河南景点实拍照片核验</title><style>${CSS}</style>
<header><h1>河南景点实拍照片核验</h1><p class="sub">${list.length} 个景点，${nPhoto} 张照片（全部来自 Wikimedia Commons，CC 许可，已署名）｜证据偏弱 ${nWeak} 张｜采集员存疑 ${nFlag} 个景点｜文案待补 ${nPending} 个</p></header>
<div class="wrap">${rows}</div></html>`);

// ---------- 逐站导览核验 ----------
const stopsF = path.join(ROOT, 'shots', 'verify', 'stops.json');
if (fs.existsSync(stopsF)) {
  const stops = JSON.parse(fs.readFileSync(stopsF, 'utf8'));
  const pix = fs.existsSync(path.join(ROOT, 'shots', 'verify', 'pixels.json')) ? JSON.parse(fs.readFileSync(path.join(ROOT, 'shots', 'verify', 'pixels.json'), 'utf8')) : { glow: [] };
  const g = Object.fromEntries((pix.glow || []).map((x) => [x.id, x]));
  let srows = '';
  for (const s of stops) {
    const gl = g[s.id] || {};
    srows += `<div class="stop"><div><img loading="lazy" src="../shots/verify/stops/${String(s.i + 1).padStart(2, '0')}_${esc(s.id)}.png" alt="第 ${s.i + 1} 站 ${esc(s.name)}"></div>
      <div><span class="pill ${s.pass ? 'pass' : 'fail'}">${s.pass ? '通过' : '未通过'}</span><b>第 ${s.i + 1} 站 · ${esc(s.name)}</b><span class="tag">${esc(s.city)}</span><span class="tag">${esc(s.tier)}</span>
      <div class="ev">图钉屏幕坐标 (${s.pin.sx}, ${s.pin.sy})，半径 ${s.pin.rpx}px；经纬度投影误差 ${s.geoErrPx}px；地形海拔 ${s.elev} m；发光 ${s.glow}（其余图钉 ≤ ${s.otherMaxGlow}）</div>
      <div class="ev">发光像素差分：变化像素 ${gl.changedPx ?? '—'}，其中 ${gl.nearPx ?? '—'} 在图钉附近；图钉头亮度 开 ${gl.headOn ?? '—'} / 关 ${gl.headOff ?? '—'}</div>
      <div class="ev">照片 ${s.photo.nw}×${s.photo.nh}：${esc(s.photo.cap)} ｜ ${esc(s.photo.credit)}</div>
      <div class="ev">${Object.entries(s.checks).map(([k, v]) => `<span class="${v ? 'ok' : 'warn'}">${v ? '✓' : '✗'} ${esc(k)}</span>`).join('　')}</div></div></div>`;
  }
  fs.writeFileSync(path.join(dist, 'tour-audit.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>逐站导览核验</title><style>${CSS}</style>
  <header><h1>逐站导览核验（${stops.length} 站）</h1><p class="sub">每站：自动导览飞到该站 → 当前图钉发光（其余熄灭）→ 详情显示实拍照片与来源 → 图钉位置与经纬度投影一致</p></header><div class="wrap">${srows}</div></html>`);
}

// ---------- 内嵌预览示例 ----------
fs.writeFileSync(path.join(dist, 'embed-demo.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>内嵌预览示例</title><style>${CSS}body{background:#0b1220}.wrap{max-width:1280px;margin:0 auto}</style>
<header><h1>iframe 内嵌预览示例</h1><p class="sub">把 henan-3d-guide.html 用 iframe 嵌入任意网页；窄屏自动变为底部抽屉式侧栏。</p></header>
<div class="wrap"><p>桌面宽度（1280×720）：</p><iframe src="henan-3d-guide.html" width="1280" height="720" loading="lazy" title="河南 3D 旅行导览"></iframe>
<p>窄屏（420×760）：</p><iframe src="henan-3d-guide.html?sidebar=0" width="420" height="760" loading="lazy" title="河南 3D 旅行导览（窄屏）"></iframe></div></html>`);
console.log('已生成 dist/photo-audit.html、dist/embed-demo.html' + (fs.existsSync(stopsF) ? '、dist/tour-audit.html' : ''));
