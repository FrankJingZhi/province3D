#!/usr/bin/env node
// 汇总景点数据：manifest + research + 采集代理写的 <id>.json + 照片 <id>.photos.json → build/attractions.json
// 用法: node tools/assemble_data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const A = path.join(ROOT, 'data', 'attractions');
const geo = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'terrain', 'geo.json'), 'utf8'));
const man = JSON.parse(fs.readFileSync(path.join(A, 'manifest.json'), 'utf8')).attractions;
const p = geo.proj;
const project = (lon, lat) => ({ x: +((lon - p.lon0) * p.kx * p.u).toFixed(4), z: +(-(lat - p.lat0) * p.ky * p.u).toFixed(4) });
const rd = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);

const out = [];
const excluded = []; // 没有可核验实拍照片的景点不收录（要求：每个收录景点都要有与地点吻合的真实照片）
let pending = 0, nophoto = 0, weak = 0;
for (const a of man) {
  const r = rd(path.join(A, 'research', a.id + '.json'));
  const d = rd(path.join(A, a.id + '.json'));
  const ph = rd(path.join(A, a.id + '.photos.json')) || [];
  const ent = r?.entity;
  // 维基数据条目离初值太远（同名异地）时不采用其坐标
  const far = (r?.entityDistKm ?? 0) > 30;
  const lat = d?.lat ?? (!far && ent?.lat) ?? a.lat;
  const lon = d?.lon ?? (!far && ent?.lon) ?? a.lon;
  // 采集员在 photoFlag 里点名的照片（如“第2、3张是广州白云山”）不作为实拍展示
  const flag = d?.photoFlag || '';
  const m = flag.match(/第\s*([0-9、,，\s]+?)\s*张/);
  const flagged = new Set(m ? m[1].split(/[^0-9]+/).filter(Boolean).map(Number) : /全部|所有|都是|均/.test(flag) ? ph.map((_, i) => i + 1) : []);
  const photos = ph
    .filter((_, i) => !flagged.has(i + 1))
    .map((x, i) => ({
      key: `${a.id}_${i + 1}`,
      file: x.file,
      // 图注：优先用采集员写的中文图注；否则仅当原描述含中文时采用，否则用景点名（避免英文描述直接当图注）
      caption: d?.photoCaptions?.[i] || (/[\u4e00-\u9fff]/.test(x.caption || '') ? x.caption : (d?.name ?? a.name)),
      author: x.author,
      license: x.license,
      licenseUrl: (x.licenseUrl || '').replace(/^http:\/\/creativecommons\.org/, 'https://creativecommons.org'),
      sourceUrl: x.sourceUrl,
      source: x.source,
      evidenceWeak: !!x.evidenceWeak,
    }))
    // 证据偏弱（只靠地理标签或画面倾向、没命中分类/名称/条目主图）的照片不作为景点实拍展示
    .filter((x) => fs.existsSync(path.join(ROOT, x.file)) && !x.evidenceWeak);
  const kept = ph.map((_, i) => i + 1).filter((i) => !flagged.has(i));
  photos.forEach((x, i) => (x.caption = d?.photoCaptions?.[kept[i] - 1] || x.caption));
  if (ph.some((x) => x.evidenceWeak)) weak++;
  const { x, z } = project(lon, lat);
  const o = {
    id: a.id,
    name: d?.name ?? a.name,
    en: d?.en ?? a.en,
    city: d?.city ?? a.city,
    county: d?.county ?? a.county,
    address: d?.address ?? '',
    lat,
    lon,
    x,
    z,
    tier: d?.tier ?? a.tier,
    level: d?.level ?? a.level,
    category: d?.category ?? a.category,
    tags: d?.tags ?? [a.level, a.category].filter(Boolean),
    oneLine: d?.oneLine ?? '',
    summary: d?.summary ?? (r?.wiki?.intro ? r.wiki.intro.replace(/\s+/g, ' ').slice(0, 120) + '…' : ''),
    highlights: d?.highlights ?? [],
    tips: d?.tips ?? [],
    practical: d?.practical ?? {},
    funFact: d?.funFact ?? '',
    sources: d?.sources ?? (r?.wikidataUrl ? [r.wikidataUrl] : []),
    photoFlag: d?.photoFlag ?? '',
    photos,
    pending: !d,
  };
  if (!d) pending++;
  if (!photos.length) {
    nophoto++;
    excluded.push({ id: a.id, name: o.name, city: o.city, tier: o.tier, level: o.level, reason: ph.length ? '候选照片均未通过地点核验（同名异地 / 证据偏弱 / 采集员标记存疑）' : 'Commons 与 CC 图库中未找到可核验的实拍照片' });
    continue;
  }
  out.push(o);
}
fs.mkdirSync(path.join(ROOT, 'build'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'build', 'attractions.json'), JSON.stringify(out));
fs.writeFileSync(path.join(ROOT, 'build', 'excluded.json'), JSON.stringify(excluded, null, 1));
const tier = (k) => out.filter((a) => a.tier === k).length;
console.log(`收录 ${out.length} 个景点（S ${tier('S')} / A ${tier('A')} / B ${tier('B')}）；文案待补 ${pending}；因无可靠实拍未收录 ${nophoto} 个；被剔除的弱证据照片 ${weak} 张`);
if (excluded.length) console.log('未收录: ' + excluded.map((e) => `${e.name}(${e.id})`).join('、'));
console.log('照片总数', out.reduce((s, a) => s + a.photos.length, 0), '；JSON 大小', (fs.statSync(path.join(ROOT, 'build', 'attractions.json')).size / 1024).toFixed(0), 'KB');
const bad = out.filter((a) => Math.abs(a.x) > 50 || Math.abs(a.z) > 50).map((a) => a.id);
if (bad.length) console.log('警告：坐标超出地图范围', bad.join(', '));
