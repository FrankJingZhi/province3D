#!/usr/bin/env node
// 校验景点 JSON（字段完整性、坐标是否落在所属地市、照片是否齐全）
// 用法: node tools/validate.mjs ly-longmen,zz-shaolin
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const ids = (process.argv[2] || '').split(',').filter(Boolean);
if (!ids.length) {
  console.error('用法: node tools/validate.mjs <id,id,...>');
  process.exit(1);
}
const geo = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/geo/henan_full.json'), 'utf8'));
const cities = geo.features.map((f) => ({ name: f.properties.name, polys: f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates }));
const outline = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/geo/henan_outline.json'), 'utf8')).features[0].geometry;
const province = outline.type === 'Polygon' ? [outline.coordinates] : outline.coordinates;

function inRing(lon, lat, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function inPoly(lon, lat, poly) {
  if (!inRing(lon, lat, poly[0])) return false;
  for (let k = 1; k < poly.length; k++) if (inRing(lon, lat, poly[k])) return false;
  return true;
}
const inside = (lon, lat, polys) => polys.some((p) => inPoly(lon, lat, p));
const km = (a, b, c, d) => {
  const R = 6371, r = (x) => (x * Math.PI) / 180;
  const x = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

const REQ = ['id', 'name', 'en', 'city', 'county', 'address', 'lat', 'lon', 'coordNote', 'tier', 'level', 'category', 'tags', 'oneLine', 'summary', 'highlights', 'tips', 'practical', 'funFact', 'photoCaptions', 'sources'];
let bad = 0;
for (const id of ids) {
  const errs = [], warns = [];
  const fp = path.join(ROOT, 'data/attractions', id + '.json');
  if (!fs.existsSync(fp)) {
    console.log(`✗ ${id}: 缺少 data/attractions/${id}.json`);
    bad++;
    continue;
  }
  let d;
  try {
    d = JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch (e) {
    console.log(`✗ ${id}: JSON 解析失败 ${e.message}`);
    bad++;
    continue;
  }
  for (const k of REQ) if (!(k in d)) errs.push(`缺字段 ${k}`);
  if (d.id !== id) errs.push(`id 不一致: ${d.id}`);
  if (typeof d.lat !== 'number' || typeof d.lon !== 'number') errs.push('lat/lon 必须是数字');
  else {
    if (!inside(d.lon, d.lat, province)) errs.push(`坐标不在河南省界内: ${d.lat},${d.lon}`);
    const city = cities.find((c) => c.name === d.city);
    if (!city) errs.push(`city 应为地级市名（如“洛阳市”），当前: ${d.city}`);
    else if (!inside(d.lon, d.lat, city.polys)) warns.push(`坐标未落在 ${d.city} 边界内（可能在交界处或坐标有误）`);
    const rp = path.join(ROOT, 'data/attractions/research', id + '.json');
    if (fs.existsSync(rp)) {
      const r = JSON.parse(fs.readFileSync(rp, 'utf8'));
      const refs = [r.entity && r.entity.lat ? [r.entity.lat, r.entity.lon, 'Wikidata'] : null, ...(r.osm || []).slice(0, 2).map((o) => [o.lat, o.lon, 'OSM'])].filter(Boolean);
      const dist = refs.map(([la, lo, n]) => `${n} ${km(d.lat, d.lon, la, lo).toFixed(1)}km`);
      if (refs.length && Math.min(...refs.map(([la, lo]) => km(d.lat, d.lon, la, lo))) > 25) warns.push(`坐标与参考源偏差较大: ${dist.join('，')}`);
    }
  }
  const arr = (k, n) => {
    if (!Array.isArray(d[k])) errs.push(`${k} 必须是数组`);
    else if (d[k].length < n) errs.push(`${k} 至少 ${n} 条`);
    else d[k].forEach((x, i) => typeof x !== 'string' || !x.trim() && errs.push(`${k}[${i}] 为空`));
  };
  arr('highlights', 3); arr('tips', 3); arr('tags', 2); arr('sources', 2); arr('photoCaptions', 1);
  for (const k of ['oneLine', 'summary', 'funFact', 'address', 'coordNote']) if (typeof d[k] !== 'string' || !d[k].trim()) errs.push(`${k} 为空`);
  if (d.oneLine && d.oneLine.length > 26) warns.push(`oneLine 偏长（${d.oneLine.length} 字）`);
  for (const k of ['bestSeason', 'duration', 'ticket', 'transport']) if (!d.practical || typeof d.practical[k] !== 'string' || !d.practical[k].trim()) errs.push(`practical.${k} 为空`);
  const pp = path.join(ROOT, 'data/attractions', id + '.photos.json');
  if (!fs.existsSync(pp)) warns.push('照片尚未生成（data/attractions/<id>.photos.json 不存在），photoCaptions 待补');
  else {
    const ph = JSON.parse(fs.readFileSync(pp, 'utf8'));
    if (!ph.length) errs.push('photos.json 为空');
    ph.forEach((p, i) => {
      if (!fs.existsSync(path.join(ROOT, p.file))) errs.push(`照片文件缺失 ${p.file}`);
      for (const k of ['author', 'license', 'sourceUrl']) if (!p[k]) errs.push(`照片${i + 1} 缺 ${k}`);
    });
    if (Array.isArray(d.photoCaptions) && d.photoCaptions.length !== ph.length) warns.push(`photoCaptions(${d.photoCaptions?.length}) 与照片数(${ph.length}) 不一致`);
    if (!d.photoCaptions?.every((c) => /[\u4e00-\u9fff]/.test(c))) warns.push('photoCaptions 应为中文图注');
  }
  const ok = !errs.length;
  if (!ok) bad++;
  console.log(`${ok ? '✓' : '✗'} ${id} ${d.name || ''}${errs.length ? '\n    错误: ' + errs.join('；') : ''}${warns.length ? '\n    提示: ' + warns.join('；') : ''}`);
}
console.log(bad ? `\n${bad} 个景点未通过` : '\n全部通过');
process.exit(bad ? 1 : 0);
