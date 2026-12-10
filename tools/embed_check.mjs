#!/usr/bin/env node
// 内嵌（iframe）实测：打开 dist/embed-demo.html，确认两个 iframe 内的应用都正常初始化、可交互，并截图
// 用法: node tools/embed_check.mjs
import path from 'node:path';
import { launch } from './cdp.mjs';
import { ROOT } from './lib.mjs';

const page = await launch({ width: 1360, height: 1500, gpu: 'metal' });
let ok = true;
try {
  await page.goto(page.fileUrl(path.join(ROOT, 'dist', 'embed-demo.html')), 120000);
  await page.waitFor(`[...document.querySelectorAll('iframe')].length===2 && [...document.querySelectorAll('iframe')].every(f=>f.contentWindow && f.contentWindow.__henan && f.contentWindow.__henan.ready)`, 150000, 200);
  await new Promise((r) => setTimeout(r, 2500));
  const info = await page.eval(`[...document.querySelectorAll('iframe')].map(f=>{const w=f.contentWindow;const r=f.getBoundingClientRect();const st=w.__henan.state();
    return {iframe:[Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)],ready:w.__henan.ready,stops:w.__henan.tour.stops().length,sidebarOpen:st.sidebar.open,
            canvas:[w.document.getElementById('gl').width,w.document.getElementById('gl').height],labels:w.document.querySelectorAll('#labels .lbl.on').length,fps:st.fps};})`);
  console.log(JSON.stringify(info, null, 1));
  // 在第一个 iframe 内用真实鼠标事件拖拽、滚轮，确认内嵌时同样可操作
  const r0 = info[0].iframe;
  const cx = r0[0] + r0[2] / 2, cy = r0[1] + r0[3] / 2;
  const before = await page.eval(`(()=>{const w=document.querySelector('iframe').contentWindow;return w.__henan.state().cam})()`);
  await page.mouse.drag(cx, cy, cx + 120, cy + 60, 12);
  await new Promise((r) => setTimeout(r, 700));
  await page.mouse.wheel(cx, cy, -300);
  await new Promise((r) => setTimeout(r, 900));
  const after = await page.eval(`(()=>{const w=document.querySelector('iframe').contentWindow;return w.__henan.state().cam})()`);
  const moved = Math.hypot(after.tx - before.tx, after.tz - before.tz) > 2;
  const zoomed = after.dist < before.dist * 0.9;
  console.log(`${moved ? '✓' : '✗'} iframe 内可拖拽平移  ${before.tx.toFixed(1)},${before.tz.toFixed(1)} → ${after.tx.toFixed(1)},${after.tz.toFixed(1)}`);
  console.log(`${zoomed ? '✓' : '✗'} iframe 内可滚轮缩放  ${before.dist.toFixed(1)} → ${after.dist.toFixed(1)}`);
  const errs = page.logs.filter((l) => /\[error\]|\[exception\]/i.test(l));
  console.log(`${errs.length ? '✗' : '✓'} 控制台无报错${errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''}`);
  ok = info.every((i) => i.ready && i.stops > 0 && i.canvas[0] > 0) && moved && zoomed && !errs.length;
  await page.screenshot(path.join(ROOT, 'shots', 'embed_demo.png'));
} finally {
  await page.close();
}
process.exit(ok ? 0 : 1);
