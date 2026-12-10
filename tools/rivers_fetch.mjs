#!/usr/bin/env node
// 河流/水体：下载 OpenFreeMap 矢量瓦片（OpenMapTiles 架构，数据 © OpenStreetMap contributors, ODbL），解码 waterway / water 图层。
// 用法: node tools/rivers_fetch.mjs [--z 9]
// 输出: data/rivers/osm_water.json  { waterways:[{name,nameEn,cls,lines:[[lon,lat]...]}], waters:[{name,cls,areaKm2,rings:[[lon,lat]...]}] }
import fs from 'node:fs';
import path from 'node:path';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { getJSON, download, parseArgs, ROOT } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const z = parseInt(args.z || '9', 10);
const BBOX = [109.6, 30.6, 117.4, 37.2]; // lon0,lat0,lon1,lat1
const tileXY = (lon, lat) => {
  const n = 2 ** z;
  return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n)];
};
const [x0, y1] = tileXY(BBOX[0], BBOX[1]);
const [x1, y0] = tileXY(BBOX[2], BBOX[3]);
const meta = await getJSON('https://tiles.openfreemap.org/planet');
const tmpl = meta?.tiles?.[0] || 'https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf';
const dir = path.join(ROOT, 'data', 'rivers', 'tiles');
fs.mkdirSync(dir, { recursive: true });
const inBB = (lon, lat) => lon >= BBOX[0] && lon <= BBOX[2] && lat >= BBOX[1] && lat <= BBOX[3];
const R = 6371;
const km2 = (ring) => {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = (ring[i][0] * Math.PI) / 180, yi = (ring[i][1] * Math.PI) / 180, xj = (ring[j][0] * Math.PI) / 180, yj = (ring[j][1] * Math.PI) / 180;
    a += (xj - xi) * (2 + Math.sin(yi) + Math.sin(yj));
  }
  return Math.abs((a * R * R) / 2);
};

const waterways = new Map(); // key -> {name,nameEn,cls,lines:[]}
const waters = [];
let ok = 0;
for (let y = y0; y <= y1; y++) {
  for (let x = x0; x <= x1; x++) {
    const fp = path.join(dir, `${z}_${x}_${y}.pbf`);
    if (!fs.existsSync(fp)) {
      const buf = await download(tmpl.replace('{z}', z).replace('{x}', x).replace('{y}', y));
      if (!buf) {
        console.error('下载失败', x, y);
        continue;
      }
      fs.writeFileSync(fp, buf);
    }
    ok++;
    const t = new VectorTile(new PbfReader(fs.readFileSync(fp)));
    const toLL = (p) => {
      const lon = ((x + p.x / 4096) / 2 ** z) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p.y / 4096)) / 2 ** z))) * 180) / Math.PI;
      return [lon, lat];
    };
    const L = t.layers.waterway;
    if (L) {
      for (let i = 0; i < L.length; i++) {
        const f = L.feature(i);
        const p = f.properties;
        if (!['river', 'canal'].includes(p.class)) continue;
        const key = (p.name || '?') + '|' + p.class;
        const rec = waterways.get(key) || { name: p['name:zh'] || p.name || '', nameEn: p['name:en'] || p.name_en || '', cls: p.class, lines: [] };
        for (const line of f.loadGeometry()) {
          // 按 bbox 切段
          let cur = [];
          for (const pt of line) {
            const ll = toLL(pt);
            if (inBB(ll[0], ll[1])) cur.push(ll);
            else {
              if (cur.length > 1) rec.lines.push(cur);
              cur = [];
            }
          }
          if (cur.length > 1) rec.lines.push(cur);
        }
        waterways.set(key, rec);
      }
    }
    const W = t.layers.water;
    if (W) {
      for (let i = 0; i < W.length; i++) {
        const f = W.feature(i);
        const p = f.properties;
        const polys = f.type === 3 ? [f.loadGeometry()] : [];
        for (const rings of polys) {
          const outer = rings[0].map(toLL);
          if (!outer.some((c) => inBB(c[0], c[1]))) continue;
          const area = km2(outer);
          if (area < 0.8) continue;
          waters.push({ name: p['name:zh'] || p.name || '', nameEn: p['name:en'] || '', cls: p.class, areaKm2: +area.toFixed(2), rings: [outer, ...rings.slice(1).map((r) => r.map(toLL))] });
        }
      }
    }
  }
}
const out = { attribution: '© OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors (ODbL)', z, bbox: BBOX, waterways: [...waterways.values()].filter((w) => w.lines.length), waters };
fs.writeFileSync(path.join(ROOT, 'data', 'rivers', 'osm_water.json'), JSON.stringify(out));
const len = (w) => w.lines.reduce((s, l) => s + l.reduce((a, c, i) => (i ? a + Math.hypot((c[0] - l[i - 1][0]) * 92, (c[1] - l[i - 1][1]) * 111) : 0), 0), 0);
console.log(`瓦片 ${ok} 张；河流/运河 ${out.waterways.length} 条；水体 ${out.waters.length} 个（≥0.8km²）`);
console.log(out.waterways.map((w) => `${w.name || w.nameEn}(${w.cls}) ${len(w).toFixed(0)}km`).sort((a, b) => parseInt(b.split(' ').pop()) - parseInt(a.split(' ').pop())).slice(0, 40).join(' | '));
console.log(out.waters.sort((a, b) => b.areaKm2 - a.areaKm2).slice(0, 18).map((w) => `${w.name || w.cls} ${w.areaKm2}km²`).join(' | '));
