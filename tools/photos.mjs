#!/usr/bin/env node
// 实拍照片检索：Wikimedia Commons（分类 + 全文检索）为主，Openverse 为辅。
// 逐条列出候选图的缩略图、原始尺寸、许可证、作者、拍摄坐标（如有），供人工/代理“按图选片”。
// 用法:
//   node tools/photos.mjs --cat "Category:Longmen Grottoes" [--n 40]
//   node tools/photos.mjs --q "龙门石窟" [--n 30]
//   node tools/photos.mjs --q "Longmen Grottoes" --en [--n 30]
//   node tools/photos.mjs --near 34.555,112.470 --km 3      # 按坐标找带地理标签的照片
//   附加: --openverse "关键词"   --save  <id>  将候选图缩略图存到 data/photos/candidates/
import fs from 'node:fs';
import path from 'node:path';
import { getJSON, download, stripHtml, parseArgs, ROOT } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const N = parseInt(args.n || '30', 10);
const wanted = ['CC0', 'CC BY', 'CC BY-SA', 'Public domain', 'PD', 'Attribution'];
const isFree = (lic = '') => wanted.some((w) => lic.toUpperCase().includes(w.toUpperCase())) && !/NC|ND/i.test(lic);

function fmtItem(p) {
  const ii = p.imageinfo?.[0] || {};
  const em = ii.extmetadata || {};
  const lic = em.LicenseShortName?.value || em.License?.value || '';
  const artist = stripHtml(em.Artist?.value || em.Credit?.value || '').replace(/\s+/g, ' ').slice(0, 60);
  const desc = stripHtml(em.ImageDescription?.value || '').replace(/\s+/g, ' ').slice(0, 90);
  const dt = (em.DateTimeOriginal?.value || '').replace(/<[^>]+>/g, '').slice(0, 10);
  const c = p.coordinates?.[0];
  return {
    id: String(p.pageid),
    title: p.title.replace(/^File:/, ''),
    w: ii.width,
    h: ii.height,
    mime: ii.mime,
    lic,
    artist,
    desc,
    date: dt,
    lat: c?.lat,
    lon: c?.lon,
    thumb: ii.thumburl,
    url: ii.url,
    page: ii.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title)}`,
    free: isFree(lic),
  };
}

async function commonsQuery(params) {
  const base = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo%7Ccoordinates&iiprop=url%7Csize%7Cextmetadata%7Cmime&iiurlwidth=960&' + params;
  const j = await getJSON(base);
  return (j?.query?.pages || []).map(fmtItem).filter((x) => x.mime?.startsWith('image/') && x.mime !== 'image/svg+xml');
}

let items = [];
if (args.cat) {
  // 分类及其一级子分类
  const cat = args.cat.startsWith('Category:') ? args.cat : 'Category:' + args.cat;
  items = await commonsQuery(`generator=categorymembers&gcmtitle=${encodeURIComponent(cat)}&gcmtype=file&gcmlimit=${N}`);
  if (!items.length) {
    // 列出子分类提示
    const subs = await getJSON(`https://commons.wikimedia.org/w/api.php?action=query&list=categorymembers&cmtitle=${encodeURIComponent(cat)}&cmtype=subcat%7Cfile&cmlimit=60&format=json&formatversion=2`);
    const names = (subs?.query?.categorymembers || []).map((m) => m.title);
    console.log(`# ${cat} 直接文件为空；其下有：\n` + names.join('\n'));
  }
} else if (args.q) {
  const q = args.q + ' filetype:bitmap';
  items = await commonsQuery(`generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&gsrlimit=${N}`);
} else if (args.near) {
  const [lat, lon] = String(args.near).split(',').map(Number);
  const km = parseFloat(args.km || '3');
  const d = km / 111;
  const q = `nearcoord:${km}km,${lat},${lon} filetype:bitmap`;
  items = await commonsQuery(`generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&gsrlimit=${N}`);
} else if (args.openverse) {
  const j = await getJSON(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(args.openverse)}&page_size=${Math.min(N, 20)}&license_type=commercial`);
  items = (j?.results || []).map((r) => ({
    id: 'ov:' + r.id,
    title: r.title,
    w: r.width,
    h: r.height,
    mime: 'image/jpeg',
    lic: `CC ${String(r.license).toUpperCase()} ${r.license_version}`,
    artist: r.creator,
    desc: (r.tags || []).map((t) => t.name).slice(0, 8).join(','),
    date: '',
    thumb: r.thumbnail,
    url: r.url,
    page: r.foreign_landing_url,
    free: true,
    src: 'openverse/' + r.source,
  }));
} else {
  console.error('需要 --cat / --q / --near / --openverse 之一');
  process.exit(1);
}

items = items.filter((x) => x.free && x.w >= 900);
if (args.save) {
  // 候选缩略图按景点 id 分目录存放（多次检索可累积，同一 pageid 自动去重）
  const dir = path.join(ROOT, 'data', 'photos', 'candidates', String(args.save));
  fs.mkdirSync(dir, { recursive: true });
  let saved = 0;
  for (const it of items) {
    const fp = path.join(dir, it.id.replace(/[^\w.-]/g, '_') + '.jpg');
    if (fs.existsSync(fp)) continue;
    const buf = await download(it.thumb);
    if (buf) {
      fs.writeFileSync(fp, buf);
      saved++;
    }
  }
  console.log(`# 已保存 ${saved} 张候选缩略图到 data/photos/candidates/${args.save}/（本次命中 ${items.length} 张）`);
}
console.log(`# 候选照片 ${items.length} 张（仅免费许可、宽 ≥ 900px）`);
for (const it of items) {
  console.log(
    `[${it.id}] ${it.title.slice(0, 70)}\n    ${it.w}x${it.h} | ${it.lic} | ${it.artist}${it.date ? ' | ' + it.date : ''}${
      it.lat ? ` | geo:${it.lat.toFixed(4)},${it.lon.toFixed(4)}` : ''
    }${it.src ? ' | ' + it.src : ''}\n    desc: ${it.desc}\n    page: ${it.page}\n    img:  ${it.url}`
  );
}
