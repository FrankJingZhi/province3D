#!/usr/bin/env node
// 逐站核验：自动导览每一站 → 核对（1）当前图钉高亮（状态 + 像素差分）（2）详情实拍照片已显示且来源标注完整
//          （3）图钉地理位置 = 景点经纬度在地形上的投影（4）导览自动推进（5）侧栏收起后地图仍可操作（6）闪烁检查
// 用法: node tools/verify.mjs [--only tour,sidebar,flicker,auto] [--gpu metal]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { launch } from './cdp.mjs';
import { ROOT, parseArgs } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const only = args.only ? String(args.only).split(',') : ['tour', 'auto', 'sidebar', 'flicker'];
const W = 1440, H = 900;
const OUT = path.join(ROOT, 'shots', 'verify');
if (only.includes('tour')) {
  fs.rmSync(path.join(OUT, 'stops'), { recursive: true, force: true });
  fs.rmSync(path.join(OUT, 'stops.json'), { force: true });
}
if (only.includes('flicker')) for (const d of ['idle', 'collapse']) fs.rmSync(path.join(OUT, d), { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'stops'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PY = '/Users/yang.kan/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3';
const report = { when: new Date().toISOString(), viewport: [W, H], checks: [] };
const ok = (name, pass, detail) => {
  report.checks.push({ name, pass: !!pass, detail });
  console.log(`${pass ? '✓' : '✗'} ${name}${detail ? '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
};

const page = await launch({ width: W, height: H, gpu: args.gpu || 'metal' });
const url = page.fileUrl(path.join(ROOT, 'dist', 'henan-3d-guide.html'));
await page.goto(url, 120000);
await page.waitFor('window.__henan && window.__henan.ready', 120000);
await sleep(1500);
const S = () => page.eval('window.__henan.state()');
const ev = (e) => page.eval(e);
const stops = await ev('window.__henan.tour.stops()');
const data = await ev('window.__henan.data.attractions.map(a=>({id:a.id,name:a.name,city:a.city,lat:a.lat,lon:a.lon,tier:a.tier,photos:a.photos,pending:a.pending}))');
const byId = Object.fromEntries(data.map((a) => [a.id, a]));
report.stops = stops.length;
console.log(`导览站点 ${stops.length} 个；视口 ${W}x${H}`);

// ---------- 1) 逐站 ----------
if (only.includes('tour')) {
  const rows = [];
  let fails = 0;
  await ev('window.__henan.setSidebar(true)');
  await sleep(500);
  for (let i = 0; i < stops.length; i++) {
    const id = stops[i];
    const a = byId[id];
    await ev(`window.__henan.tour.goto(${i})`);
    await page.waitFor(`(()=>{const s=window.__henan.state();return s.tour.index===${i}&&s.tour.phase==='dwell'&&!s.cam.flying&&window.__henan.pin('${id}').glow>0.97})()`, 30000, 60);
    await sleep(350);
    const st = await S();
    const pin = await ev(`window.__henan.pin('${id}')`);
    const proj = await ev(`window.__henan.project(${a.lon},${a.lat})`);
    const all = await ev('window.__henan.pins()');
    const others = all.filter((p) => p.id !== id).map((p) => p.glow);
    const ui = await ev(`(()=>{
      const d=document.getElementById('view-detail'); const img=document.getElementById('hero-img'); const r=img.getBoundingClientRect();
      const cr=document.getElementById('hero-credit');
      return {on:d.classList.contains('on'), name:document.querySelector('#view-detail h2')?.textContent, imgOk:img.complete&&img.naturalWidth>0, nw:img.naturalWidth, nh:img.naturalHeight, src:(img.src||'').slice(0,22), rect:[r.x,r.y,r.width,r.height],
        cap:document.getElementById('hero-cap').textContent, credit:cr.textContent, links:[...cr.querySelectorAll('a')].map(x=>x.href), thumbs:document.querySelectorAll('#thumbs button').length,
        hl:document.querySelectorAll('#view-detail .hl li').length, tips:document.querySelectorAll('#view-detail .tips li').length, idx:document.querySelector('#view-detail .idx').textContent, sbOpen:window.__henan.state().sidebar.open};
    })()`);
    // 图钉底部屏幕位置应与经纬度投影一致（说明图钉确实插在该经纬度的地形上）
    const geoErr = Math.hypot(pin.bx - proj.x, pin.by - proj.y);
    const sbLeft = W - 16 - 392;
    const vis = pin.onScreen && pin.sx > 20 && pin.sx < (st.sidebar.open ? sbLeft - 10 : W - 20) && pin.sy > 40 && pin.sy < H - 90;
    const checks = {
      selected: st.selectedId === id,
      glowOn: pin.glow > 0.97,
      othersOff: Math.max(...others) < 0.05,
      pinVisible: vis,
      geoOk: geoErr < 2.5,
      detailOn: ui.on && ui.name === a.name,
      photoOk: ui.imgOk && ui.src.startsWith('data:image/webp') && ui.rect[2] > 200 && ui.rect[3] > 120,
      creditOk: /©/.test(ui.credit) && ui.links.length >= 2 && ui.links.every((h) => /^https:\/\//.test(h)),
      contentOk: ui.hl >= 3 && ui.tips >= 3,
    };
    const pass = Object.values(checks).every(Boolean);
    if (!pass) fails++;
    // 截图：整页 + 图钉附近（有光 / 关光）用于像素差分
    const cx = Math.round(Math.min(W - 120, Math.max(120, pin.sx))), cy = Math.round(Math.min(H - 120, Math.max(120, pin.sy)));
    const clip = { x: cx - 120, y: cy - 120, width: 240, height: 240 };
    await page.screenshot(path.join(OUT, 'stops', `${String(i + 1).padStart(2, '0')}_${id}.png`));
    await page.screenshot(path.join(OUT, 'stops', `${String(i + 1).padStart(2, '0')}_${id}_glow.png`), clip);
    await ev(`window.__henan.setGlow(null, 0)`);
    await sleep(900);
    await page.screenshot(path.join(OUT, 'stops', `${String(i + 1).padStart(2, '0')}_${id}_noglow.png`), clip);
    await ev(`window.__henan.setGlow('${id}', 1)`);
    await sleep(700);
    rows.push({ i, id, name: a.name, city: a.city, tier: a.tier, pass, checks, glow: +pin.glow.toFixed(3), otherMaxGlow: +Math.max(...others).toFixed(3), pin: { sx: +pin.sx.toFixed(1), sy: +pin.sy.toFixed(1), rpx: +pin.rpx.toFixed(1) }, clip, geoErrPx: +geoErr.toFixed(2), elev: Math.round(proj.elev), photo: { nw: ui.nw, nh: ui.nh, cap: ui.cap, credit: ui.credit.replace(/\s+/g, ' ').slice(0, 120), thumbs: ui.thumbs }, nPhotos: a.photos.length, pending: a.pending, idx: ui.idx });
    console.log(`${pass ? '✓' : '✗'} ${String(i + 1).padStart(2, '0')} ${id.padEnd(17)} ${a.name.padEnd(10, '　')} glow=${pin.glow.toFixed(2)} others≤${Math.max(...others).toFixed(2)} 屏幕(${pin.sx.toFixed(0)},${pin.sy.toFixed(0)}) 地理误差${geoErr.toFixed(2)}px 海拔${Math.round(proj.elev)}m 照片${ui.nw}x${ui.nh}${Object.entries(checks).filter(([, v]) => !v).map(([k]) => ' ✗' + k).join('')}`);
  }
  fs.writeFileSync(path.join(OUT, 'stops.json'), JSON.stringify(rows, null, 1));
  ok('逐站核验：选中/高亮/位置/照片/来源', fails === 0, `${stops.length - fails}/${stops.length} 站通过`);
}

// ---------- 2) 自动导览确实会自己一站一站播放 ----------
if (only.includes('auto')) {
  await ev('window.__henan.deselect(); window.__henan.tour.setSpeed(3); window.__henan.tour.goto(0); window.__henan.tour.pause()');
  await sleep(800);
  await ev('window.__henan.tour.play()');
  const seq = [];
  const t0 = Date.now();
  let last = -1;
  while (Date.now() - t0 < 26000) {
    const st = await S();
    if (st.tour.index !== last) {
      last = st.tour.index;
      seq.push({ t: ((Date.now() - t0) / 1000).toFixed(1), index: st.tour.index, phase: st.tour.phase, playing: st.tour.playing, selected: st.selectedId, glow: +(await ev(`(window.__henan.pin('${stops[st.tour.index]}')||{}).glow||0`)).toFixed(2) });
    }
    await sleep(120);
  }
  await ev('window.__henan.tour.pause(); window.__henan.tour.setSpeed(1)');
  const order = seq.map((s) => s.index);
  const monotone = order.every((v, i) => i === 0 || v === order[i - 1] + 1);
  const allPlaying = seq.every((s) => s.playing && s.selected === stops[s.index]);
  ok('自动导览按顺序自动推进', order.length >= 5 && monotone && allPlaying, seq.map((s) => `${s.t}s→#${s.index + 1}(${s.phase})`).join(' '));
}

// ---------- 3) 侧栏收起后地图仍可操作 ----------
if (only.includes('sidebar')) {
  await ev('window.__henan.deselect(); window.__henan.setSidebar(false)');
  await sleep(700);
  const before = await S();
  const sb = await ev(`(()=>{const r=document.getElementById('sidebar').getBoundingClientRect();const c=document.getElementById('gl').getBoundingClientRect();return {sb:[r.x,r.y,r.width,r.height],pe:getComputedStyle(document.getElementById('sidebar')).pointerEvents,canvas:[c.x,c.y,c.width,c.height],openBtn:getComputedStyle(document.getElementById('sb-open')).display,view:window.__henan.state().view.ox}})()`);
  ok('收起后侧栏移出视口且不拦截指针', sb.sb[0] >= W - 1 && sb.pe === 'none' && sb.canvas[2] === W && sb.canvas[3] === H, sb);
  // 拖拽平移
  await page.mouse.drag(520, 430, 640, 500, 14);
  await sleep(900);
  const panned = await S();
  ok('收起后可拖拽平移', Math.hypot(panned.cam.tx - before.cam.tx, panned.cam.tz - before.cam.tz) > 2, `Δ目标 ${(panned.cam.tx - before.cam.tx).toFixed(1)}, ${(panned.cam.tz - before.cam.tz).toFixed(1)}`);
  // 滚轮缩放
  await page.mouse.move(560, 440);
  await page.mouse.wheel(560, 440, -360);
  await sleep(900);
  const zoomed = await S();
  ok('收起后可滚轮缩放', zoomed.cam.dist < panned.cam.dist * 0.85, `距离 ${panned.cam.dist.toFixed(1)} → ${zoomed.cam.dist.toFixed(1)}`);
  // 点击图钉（真实鼠标事件）
  await ev(`window.__henan.tour.goto(${stops.indexOf('ly-longmen') >= 0 ? stops.indexOf('ly-longmen') : 6}); window.__henan.tour.pause()`);
  await page.waitFor(`window.__henan.state().tour.phase==='dwell'&&!window.__henan.state().cam.flying`, 20000, 60);
  await sleep(400);
  const pin = await ev(`window.__henan.pin('${stops[stops.indexOf('ly-longmen') >= 0 ? stops.indexOf('ly-longmen') : 6]}')`);
  await page.mouse.click(pin.sx, pin.sy);
  await sleep(600);
  const clicked = await S();
  ok('收起后可点击图钉选中', clicked.selectedId === pin.id, `选中 ${clicked.selectedId}`);
  // 右键拖拽旋转
  const pre = await S();
  await page.mouse.drag(600, 420, 700, 400, 10, 'right');
  await sleep(700);
  const rot = await S();
  ok('收起后可右键旋转/俯仰', Math.abs(rot.cam.theta - pre.cam.theta) > 0.1, `θ ${pre.cam.theta.toFixed(2)} → ${rot.cam.theta.toFixed(2)}`);
  // 导览在侧栏收起时继续播放
  await ev('window.__henan.tour.setSpeed(3); window.__henan.tour.play()');
  await sleep(5000);
  const t2 = await S();
  await ev('window.__henan.tour.pause(); window.__henan.tour.setSpeed(1)');
  ok('侧栏收起时导览照常播放', t2.tour.playing && t2.tour.index !== clicked.tour.index, `站点 ${clicked.tour.index + 1} → ${t2.tour.index + 1}`);
  await page.screenshot(path.join(OUT, 'sidebar_collapsed.png'));
  // 重新展开
  await page.mouse.click(W - 60, 36);
  await sleep(700);
  const re = await S();
  ok('可重新展开侧栏', re.sidebar.open === true);
}

// ---------- 4) 闪烁检查 ----------
if (only.includes('flicker')) {
  // 4a 静止时：除发光图钉与导览进度条外，画面应逐帧稳定；发光应是平滑呼吸而非频闪
  await ev('window.__henan.setSidebar(true); window.__henan.tour.goto(6); window.__henan.tour.pause()');
  await page.waitFor(`window.__henan.state().tour.phase==='dwell'&&!window.__henan.state().cam.flying`, 20000, 60);
  await sleep(500);
  const pin = await ev(`window.__henan.pin('${stops[6]}')`);
  await ev('window.__henan.setRouteLine(false)'); // 导览路线是设计上的流动虚线，测“静止稳定性”时先关掉
  await sleep(2600); // 等镜头高度与路线淡出完全稳定
  const idleT = [];
  for (let k = 0; k < 14; k++) {
    idleT.push(Date.now());
    await page.screenshot(path.join(OUT, 'idle', `f${String(k).padStart(2, '0')}.png`));
    await sleep(40);
  }
  await ev('window.__henan.setRouteLine(true)');
  // 4b 镜头静止时标签应完全稳定；随后缓慢缩放，标签也不应反复显隐
  await ev('window.__henan.deselect()');
  await sleep(1500);
  const staticToggles = await ev(`new Promise((resolve)=>{
    const els=[...document.querySelectorAll('#labels .lbl')]; const st=els.map(e=>e.classList.contains('on')); let n=0;
    const t0=performance.now();
    function tick(){ let c=0; els.forEach((e,i)=>{const v=e.classList.contains('on'); if(v!==st[i]){c++;st[i]=v;}}); n++; if(performance.now()-t0<2000) requestAnimationFrame(tick); else resolve({frames:n,changed:c}); }
    requestAnimationFrame(tick);
  })`);
  ok('镜头静止时标签完全稳定', staticToggles.changed === 0, staticToggles);
  const toggles = await ev(`new Promise((resolve)=>{
    const els=[...document.querySelectorAll('#labels .lbl')]; const st=els.map(e=>e.classList.contains('on')); const cnt=els.map(()=>0); const times=els.map(()=>[]);
    const t0=performance.now(); let n=0;
    function tick(){ if(n%6===0) window.__henan.rig.zoom(n%12===0?1.012:0.992); const cur=els.map(e=>e.classList.contains('on')); const t=performance.now()-t0; for(let i=0;i<els.length;i++) if(cur[i]!==st[i]){cnt[i]++;times[i].push(Math.round(t));st[i]=cur[i];}
      n++; if(t<4000) requestAnimationFrame(tick); else resolve({frames:n,labels:els.length,toggled:cnt.filter(c=>c>0).length,max:Math.max(...cnt),sum:cnt.reduce((a,b)=>a+b,0),rapid:times.filter(ts=>ts.length>2&&ts[ts.length-1]-ts[0]<600).length, cycles:Math.max(...cnt)}); }
    requestAnimationFrame(tick);
  })`);
  ok('缓慢缩放时标签无反复闪烁（单个标签 4 秒内显隐 ≤ 4 次，且无 0.6 秒内连闪 3 次）', toggles.max <= 4 && toggles.rapid === 0, toggles);
  // 4c 侧栏收起/展开动画期间画布不应出现空白帧或尺寸跳变
  const sizes = [];
  await ev('window.__henan.setSidebar(false)');
  for (let k = 0; k < 8; k++) {
    const s = await ev(`(()=>{const c=document.getElementById('gl');return [c.width,c.height]})()`);
    sizes.push(s.join('x'));
    await page.screenshot(path.join(OUT, 'collapse', `f${k}.png`));
    await sleep(50);
  }
  await ev('window.__henan.setSidebar(true)');
  for (let k = 0; k < 8; k++) {
    const s = await ev(`(()=>{const c=document.getElementById('gl');return [c.width,c.height]})()`);
    sizes.push(s.join('x'));
    await page.screenshot(path.join(OUT, 'collapse', `g${k}.png`));
    await sleep(50);
  }
  ok('侧栏动画期间画布尺寸不变（无重分配闪烁）', new Set(sizes).size === 1, [...new Set(sizes)].join(','));
  fs.writeFileSync(path.join(OUT, 'flicker.json'), JSON.stringify({ pin: { sx: pin.sx, sy: pin.sy, rpx: pin.rpx }, toggles, sizes, idleT }, null, 1));
}

report.console = page.logs.filter((l) => !/GPU stall|ReadPixels/.test(l)).slice(0, 20);
report.errors = page.logs.filter((l) => /\[error\]|\[exception\]|pageerror/i.test(l));
ok('控制台无报错', report.errors.length === 0, report.errors.slice(0, 3).join(' | '));
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
await page.close();

// ---------- 像素分析（Python）----------
const py = spawnSync(PY, [path.join(ROOT, 'tools', 'verify_pixels.py'), OUT], { encoding: 'utf8', maxBuffer: 1 << 26 });
process.stdout.write(py.stdout || '');
if (py.stderr) process.stderr.write(py.stderr.slice(0, 2000));
process.exit(report.checks.every((c) => c.pass) ? 0 : 1);
