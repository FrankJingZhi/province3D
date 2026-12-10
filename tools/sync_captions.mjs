#!/usr/bin/env node
// 照片重新遴选后，同步采集员写的图注/存疑标记：
//   - 新旧照片标题序列一致 → 保留采集员的 photoCaptions / photoFlag
//   - 不一致 → 清空这两项（避免图注错位、误删照片），并列出供人工复核
// 用法: node tools/sync_captions.mjs [--apply]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const A = path.join(ROOT, 'data', 'attractions');
const apply = process.argv.includes('--apply');
const rd = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
const man = rd(path.join(A, 'manifest.json')).attractions;
let same = 0, changed = 0, cleared = 0;
for (const a of man) {
  const cur = rd(path.join(A, a.id + '.photos.json'));
  const old = rd(path.join(ROOT, 'data', 'backup_photos', a.id + '.photos.json'));
  const d = rd(path.join(A, a.id + '.json'));
  if (!cur || !d) continue;
  const t = (p) => (p || []).map((x) => x.title);
  const eq = old && JSON.stringify(t(cur)) === JSON.stringify(t(old));
  if (eq) {
    same++;
    continue;
  }
  changed++;
  const had = (d.photoCaptions || []).length || (d.photoFlag ? 1 : 0);
  console.log(`≠ ${a.id} ${a.name}：照片已变更（${(old || []).length} → ${cur.length} 张）${had ? '，清空旧图注/标记' : ''}`);
  if (apply && had) {
    delete d.photoCaptions;
    delete d.photoFlag;
    fs.writeFileSync(path.join(A, a.id + '.json'), JSON.stringify(d, null, 1));
    cleared++;
  }
}
console.log(`照片未变 ${same} 个；已变更 ${changed} 个（清空旧图注/标记 ${cleared} 个）`);
