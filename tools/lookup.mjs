#!/usr/bin/env node
// 景点坐标/行政区核验：Wikidata + 中文维基百科 + OpenStreetMap Nominatim 三方比对
// 用法: node tools/lookup.mjs "龙门石窟" ["Longmen Grottoes"]
import { getJSON, haversineKm, stripHtml, parseArgs } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const name = args._[0];
const en = args._[1] || '';
if (!name) {
  console.error('用法: node tools/lookup.mjs "景点中文名" ["English name"]');
  process.exit(1);
}

const results = [];
function add(src, label, lat, lon, extra = {}) {
  if (typeof lat !== 'number' || typeof lon !== 'number' || !isFinite(lat) || !isFinite(lon)) return;
  results.push({ src, label, lat, lon, ...extra });
}

// 1) Wikidata
async function wikidata(q, lang) {
  const u = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(q)}&language=${lang}&uselang=zh&limit=6&format=json&origin=*`;
  const j = await getJSON(u);
  for (const e of j?.search || []) {
    const ent = await getJSON(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${e.id}&props=claims|labels|descriptions&languages=zh|zh-cn|en&format=json&origin=*`);
    const c = ent?.entities?.[e.id];
    const p625 = c?.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
    if (!p625) continue;
    const d = c?.descriptions?.['zh-cn']?.value || c?.descriptions?.zh?.value || c?.descriptions?.en?.value || '';
    add('wikidata', `${e.id} ${e.label}${e.description ? '（' + e.description + '）' : ''}`, p625.latitude, p625.longitude, {
      url: `https://www.wikidata.org/wiki/${e.id}`,
      desc: d,
    });
  }
}

// 2) 中文维基百科（重定向 + 坐标）
async function wikipedia(q, lang, host) {
  const u = `https://${host}/w/api.php?action=query&prop=coordinates|pageprops&titles=${encodeURIComponent(q)}&redirects=1&colimit=5&format=json&formatversion=2&variant=zh-cn&origin=*`;
  const j = await getJSON(u);
  for (const p of j?.query?.pages || []) {
    const c = p.coordinates?.[0];
    if (!c) continue;
    add('wikipedia-' + lang, p.title, c.lat, c.lon, { url: `https://${host}/wiki/${encodeURIComponent(p.title)}` });
  }
}

// 3) OSM Nominatim
async function nominatim(q) {
  const u = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5&accept-language=zh-CN&addressdetails=1`;
  const j = await getJSON(u);
  for (const r of j || []) {
    add('osm', `${r.display_name}`, parseFloat(r.lat), parseFloat(r.lon), {
      url: `https://www.openstreetmap.org/${r.osm_type}/${r.osm_id}`,
      type: `${r.class}/${r.type}`,
      address: r.address,
    });
  }
}

await wikidata(name, 'zh');
if (en) await wikidata(en, 'en');
await wikipedia(name, 'zh', 'zh.wikipedia.org');
if (en) await wikipedia(en, 'en', 'en.wikipedia.org');
await nominatim(name);
if (en) await nominatim(en + ' China');

if (!results.length) {
  console.log('未找到任何坐标结果');
  process.exit(0);
}

// 以 Wikidata 首个结果（若有）为参考中心，输出各来源偏差
const ref = results[0];
console.log(`# 坐标核验：${name}${en ? ' / ' + en : ''}`);
for (const r of results) {
  const d = haversineKm(ref.lat, ref.lon, r.lat, r.lon);
  const addr = r.address
    ? [r.address.city || r.address.town, r.address.county || r.address.state_district, r.address.state, r.address.country].filter(Boolean).join('·')
    : '';
  console.log(
    `[${r.src.padEnd(13)}] ${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}  Δ${d.toFixed(2)}km  ${stripHtml(r.label).slice(0, 70)}${r.type ? '  <' + r.type + '>' : ''}${addr ? '  @' + addr : ''}\n    ${r.url || ''}`
  );
}
console.log('\n提示：优先采用 Wikidata / 维基百科 / OSM 三方一致（偏差 < 1km）的坐标；若为景区范围，取核心景点（如主殿/主窟/山门）位置。');
