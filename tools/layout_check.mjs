#!/usr/bin/env node
// 布局自检：各视口下关键元素的包围盒、是否重叠/溢出
import path from 'node:path';
import { launch } from './cdp.mjs';
import { ROOT } from './lib.mjs';
const page = await launch({ width: 1440, height: 900, gpu: 'metal' });
await page.goto(page.fileUrl(path.join(ROOT, 'dist', 'henan-3d-guide.html')), 120000);
await page.waitFor('window.__henan && window.__henan.ready', 120000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const probe = `(()=>{const q=(s)=>{const e=document.querySelector(s); if(!e) return null; const r=e.getBoundingClientRect(); const cs=getComputedStyle(e); return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),disp:cs.display,ov:cs.overflow};};
  const tb=document.getElementById('tourbar'); const sb=document.getElementById('sidebar');
  return {vw:innerWidth,vh:innerHeight,brand:q('#brand'),mapctl:q('#mapctl'),legend:q('#legend'),tourbar:q('#tourbar'),sidebar:q('#sidebar'),sbopen:q('#sb-open'),tooltip:q('#tooltip'),
    tbOverflow: tb.scrollWidth - tb.clientWidth, sbOverflowX: sb.scrollWidth - sb.clientWidth, labels: document.querySelectorAll('#labels .lbl.on').length, canvas:[document.getElementById('gl').width,document.getElementById('gl').height]};})()`;
const overlap = (a, b) => a && b && a.disp !== 'none' && b.disp !== 'none' && a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
for (const [w, h, name] of [[1440, 900, 'desktop'], [1100, 720, 'laptop'], [420, 760, 'phone']]) {
  await page.setViewport(w, h, 1);
  await sleep(700);
  for (const open of [true, false]) {
    await page.eval(`window.__henan.setSidebar(${open})`);
    await sleep(800);
    const r = await page.eval(probe);
    const issues = [];
    if (overlap(r.tourbar, r.sidebar)) issues.push('导览条与侧栏重叠');
    if (overlap(r.tourbar, r.legend)) issues.push('导览条与图例重叠');
    if (overlap(r.mapctl, r.sidebar)) issues.push('地图控件与侧栏重叠');
    if (r.tbOverflow > 1) issues.push('导览条内容溢出 ' + r.tbOverflow + 'px');
    if (r.sbOverflowX > 1) issues.push('侧栏横向溢出 ' + r.sbOverflowX + 'px');
    for (const k of open ? ['brand', 'tourbar', 'sidebar'] : ['brand', 'tourbar']) { const b = r[k]; if (b && b.disp !== 'none' && (b.x < -1 || b.y < -1 || b.x + b.w > w + 1 || b.y + b.h > h + 1)) issues.push(k + ' 超出视口 ' + JSON.stringify(b)); }
    if (!open && r.sbopen && r.sbopen.disp === 'none') issues.push('收起后没有展开按钮');
    console.log(`${name} ${w}x${h} 侧栏${open ? '开' : '关'}: 导览条(${r.tourbar.x},${r.tourbar.y},${r.tourbar.w}x${r.tourbar.h}) 侧栏(${r.sidebar.x},${r.sidebar.y},${r.sidebar.w}x${r.sidebar.h}) 图例${r.legend ? r.legend.disp : '-'} 可见标签${r.labels} 画布${r.canvas} ${issues.length ? '✗ ' + issues.join('；') : '✓'}`);
    if (name === 'phone') await page.screenshot(path.join(ROOT, 'shots', `phone_${open ? 'open' : 'closed'}.png`));
  }
}
await page.setViewport(1440, 900, 1);
await page.eval(`window.__henan.setSidebar(true); window.__henan.tour.goto(7)`);
await page.waitFor(`window.__henan.state().tour.phase==='dwell'&&!window.__henan.state().cam.flying`, 20000, 60);
await sleep(900);
const d = await page.eval(`(()=>{const q=(s)=>{const e=document.querySelector(s); if(!e) return null; const r=e.getBoundingClientRect(); return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)];};
  const img=document.getElementById('hero-img'); const rows=[...document.querySelectorAll('#view-detail .hl li, #view-detail .tips li, #view-detail .pr div')];
  return {hero:q('.hero'),img:[img.naturalWidth,img.naturalHeight,img.complete],h2:q('#view-detail h2'),badges:q('.badges'),credit:q('#hero-credit'),nav:q('.dt-nav'),sbBody:[document.querySelector('.sb-body').scrollHeight,document.querySelector('.sb-body').clientHeight],
    overflowRows:rows.filter(e=>e.scrollWidth>e.clientWidth+1).length, textOverflow:[...document.querySelectorAll('#view-detail *')].filter(e=>e.children.length===0&&e.scrollWidth>e.clientWidth+1).length, pin:window.__henan.pin(window.__henan.state().selectedId), state:window.__henan.state().view};})()`);
console.log('详情页:', JSON.stringify(d));
await page.screenshot(path.join(ROOT, 'shots', 'station.png'));
console.log('errors', page.logs.filter((l) => /error|exception/i.test(l)).slice(0, 3));
await page.close();
