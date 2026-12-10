#!/usr/bin/env node
// 照片遴选结果复核表：逐景点列出每张照片的标题、判定证据、采集员图注与存疑标记
// 用法: node tools/review_photos.mjs [id,id,...]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const A = path.join(ROOT, 'data', 'attractions');
const rd = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
const man = rd(path.join(A, 'manifest.json')).attractions;
const only = (process.argv[2] || '').split(',').filter(Boolean);
for (const a of man) {
  if (only.length && !only.includes(a.id)) continue;
  const ph = rd(path.join(A, a.id + '.photos.json'));
  if (!ph) {
    console.log(`${a.id} ${a.name}: (未生成)`);
    continue;
  }
  const d = rd(path.join(A, a.id + '.json'));
  console.log(`${a.id} ${a.name} [${a.tier}/${a.level}] ${ph.length} 张${ph.some((p) => p.evidenceWeak) ? '  ⚠弱' : ''}${d?.photoFlag ? '  ⚑' + d.photoFlag : ''}`);
  ph.forEach((p, i) => {
    const e = p.evidence || {};
    const ev = [e.category && `cat:${e.category}`, e.wikidataImage && 'P18', e.usedOn && `lead:${e.usedOn}`, e.geoKm != null && `geo:${e.geoKm}km`, e.nameInMeta && `name:${e.nameInMeta}`, e.keywords && `kw:${e.keywords.join('/')}`, e.ownLoc && 'ownLoc', e.scenic && 'scenic', e.subject && 'subject', e.wrongPlace && 'WRONG', e.excluded && 'EXCL', e.nonPhoto && 'nonPhoto', `like:${e.photoLikeness}`].filter(Boolean).join(' ');
    console.log(`   ${i + 1}. ${p.title.slice(0, 62)} | ${p.license} | ${p.author.slice(0, 18)} | ${ev}${d?.photoCaptions?.[i] ? ' | 图注:' + d.photoCaptions[i] : ''}`);
  });
}
