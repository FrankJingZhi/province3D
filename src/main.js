// 河南 · 3D 旅行导览 —— 入口
import * as THREE from 'three';
import { attractions, geo, byId, project, unproject } from './data.js';
import { TIERS, TOUR, VIEW } from './config.js';
import { createTerrain, createBackground } from './terrain.js';
import { CameraRig } from './controls.js';
import { createPins } from './pins.js';
import { Labels } from './labels.js';
import { Tour } from './tour.js';
import { UI } from './ui.js';
import { createRouteLine } from './route.js';
import { GUIDE } from './guide.js';

const A = window.__ASSETS__ || {};
const PHOTOS = window.__PHOTOS__ || {};
const THUMBS = window.__THUMBS__ || {};
const app = document.getElementById('app');
const canvas = document.getElementById('gl');
const params = new URLSearchParams(location.search);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

function fatal(msg) {
  const f = document.getElementById('fatal');
  f.hidden = false;
  f.querySelector('p').textContent = msg;
  document.getElementById('loading').classList.add('hide');
  app.dataset.state = 'fatal';
}

async function boot() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance', stencil: false });
  } catch (e) {
    fatal('当前浏览器或设备无法创建 WebGL 画布，3D 地图无法显示。请换用新版 Chrome / Edge / Safari / Firefox，并确认已开启硬件加速。');
    return;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x0a111e, 1);
  let W = 1, H = 1, needResize = true;
  const dpr = () => Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr());

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW.fov, 1, 1, 1600);
  scene.add(createBackground());
  scene.add(new THREE.HemisphereLight(0xeaf1ff, 0x1b2536, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.3);
  sun.position.set(-60, 95, -45);
  scene.add(sun);

  const terrain = await createTerrain({ height: A.height, mask: A.mask, albedo: A.albedo, base: A.base }, renderer);
  scene.add(terrain.group);
  const pins = createPins(attractions, terrain);
  scene.add(pins.group);
  const route = createRouteLine(terrain);
  scene.add(route.group);

  const rig = new CameraRig(camera, canvas, { surfaceY: terrain.surfaceY });

  // ---------- 标签 ----------
  const labels = new Labels(document.getElementById('labels'));
  const labelOf = new Map();
  for (const p of pins.pins) {
    const b = document.createElement('button');
    b.className = 'pl t-' + p.tier;
    b.type = 'button';
    b.innerHTML = `<i></i><span>${p.data.name}</span>`;
    b.addEventListener('click', () => select(p.id, { fly: true }));
    b.addEventListener('pointerenter', () => setHover(p.id, null, true));
    b.addEventListener('pointerleave', () => setHover(null));
    const it = labels.add(b, { x: p.x, y: p.y0 + p.topY, z: p.z, pri: 3 + TIERS[p.tier].order, kind: 'pin', anchor: 'bottom' });
    it.pin = p;
    it.basePri = 3 + TIERS[p.tier].order;
    if (p.tier === 'B') it.maxDist = 92;
    labelOf.set(p.id, it);
  }
  for (const c of geo.cities) {
    const d = document.createElement('div');
    d.className = 'cl';
    d.textContent = c.name.replace(/市$/, '');
    labels.add(d, { x: c.x, y: terrain.surfaceY(c.x, c.z) + 0.4, z: c.z, pri: 4, kind: 'city', anchor: 'center' });
  }
  for (const r of geo.riverLabels || []) {
    const d = document.createElement('div');
    d.className = 'rl';
    d.textContent = r.name;
    labels.add(d, { x: r.x, y: terrain.surfaceY(r.x, r.z) + 0.3, z: r.z, pri: 6, kind: 'river', anchor: 'center', maxDist: 120 });
  }

  // ---------- 状态 ----------
  let selectedId = null;
  let hoverId = null;
  let pointer = null; // {x, y} 最近的指针位置（用于每帧拾取）
  let routeOn = true;
  let customRoute = null;
  const vo = { x: 0, y: 0 };

  const ui = new UI({
    photoSrc: (k) => PHOTOS[k] || '',
    thumbSrc: (id) => THUMBS[id] || '',
    onSelect: (id, o) => select(id, { fly: true, ...o }),
    onHover: (id) => setHover(id, null, true),
    onTour: (act, v) => {
      if (act === 'toggle') tour.toggle();
      else if (act === 'prev') tour.prev();
      else if (act === 'next') tour.next();
      else if (act === 'goto') {
        tour.goto(v);
        if (!tour.playing) tour.pause();
      } else if (act === 'speed') {
        tour.setSpeed(v);
        ui.setSpeed(v);
      } else if (act === 'all') useDefaultRoute();
    },
    onMap: (act) => {
      if (act === 'zoom-in') rig.zoom(0.72);
      else if (act === 'zoom-out') rig.zoom(1.38);
      else if (act === 'reset') {
        tour.interrupt();
        rig.flyTo({ tx: 0, tz: 2, ...VIEW.home }, 1500);
      } else if (act === 'tilt') {
        const flat = rig.goal.phi < 0.3;
        rig.flyTo({ phi: flat ? VIEW.home.phi : 0.07 }, 900);
      } else if (act === 'route') {
        routeOn = !routeOn;
        route.setVisible(routeOn);
        app.classList.toggle('route-off', !routeOn);
      } else if (act === 'focus' && selectedId) rig.flyTo({ tx: byId.get(selectedId).x, tz: byId.get(selectedId).z, dist: 26 }, 1200);
    },
    onCollapse: () => {},
    onRoute: (i, start) => useRoute(GUIDE.find((g) => g.routes)?.routes[i], start),
  });
  const n5a = attractions.filter((a) => a.level === '5A').length;
  const nwh = attractions.filter((a) => (a.tags || []).some((t) => t.includes('世界遗产') || t.includes('世界文化遗产')) || a.level === '世界遗产').length;
  ui.setBrandStats(attractions.length, n5a, nwh);

  const tour = new Tour({
    rig,
    pins,
    onStation: (i, a, phase) => {
      select(a.id, { fly: false, index: i, phase });
    },
    onState: (playing, index, phase, progress, finished) => {
      ui.updateTour(playing, index, phase, progress, finished);
      route.setCurrent(index);
    },
  });
  ui.setTourStops(tour.stops.map((p) => p.data));
  route.setRoute(tour.stops, true);
  route.setVisible(routeOn);

  function refreshLabelPri() {
    for (const [id, it] of labelOf) {
      const active = id === selectedId, hov = id === hoverId;
      it.pri = active ? 0 : hov ? 1 : it.basePri;
      it.force = active || hov;
      it.mute = it.pin.focus === false && !active && !hov;
      it.el.classList.toggle('act', active);
      it.el.classList.toggle('hov', hov);
    }
    labels._dirty = true;
  }
  function setHover(id, pos, fromDom) {
    if (hoverId === id && !pos) return;
    hoverId = id;
    pins.setHover(id);
    refreshLabelPri();
    if (!fromDom) ui.tooltip(null);
    else if (!id) ui.tooltip(null);
    else ui.tooltip(byId.get(id), 0, 0);
    canvas.style.cursor = id ? 'pointer' : '';
  }
  function select(id, { fly = true, index = -1, phase = 'dwell', fromList = false } = {}) {
    const a = byId.get(id);
    if (!a) return;
    selectedId = id;
    if (phase === 'fly') pins.setActive(id, 0.32);
    else pins.setActive(id, 1);
    refreshLabelPri();
    ui.showDetail(a, { index: index >= 0 ? index : tour.index, total: tour.count });
    if (fly) {
      if (tour.playing) tour.interrupt();
      rig.flyTo({ tx: a.x, tz: a.z, dist: VIEW.stop.dist, phi: Math.max(rig.goal.phi, 0.5) }, 1700);
    }
  }
  function deselect() {
    selectedId = null;
    pins.setActive(null);
    refreshLabelPri();
    ui.showList();
  }
  function useRoute(r, start) {
    if (!r) return;
    customRoute = r;
    tour.setStops(r.stops.filter((id) => byId.has(id)), false);
    ui.setTourStops(tour.stops.map((p) => p.data));
    route.setRoute(tour.stops, false);
    route.setVisible(routeOn);
    pins.setFocus(r.stops);
    app.classList.add('custom-route');
    refreshLabelPri();
    ui.setOpen(true);
    if (start) {
      ui.setTab('list');
      tour.play();
    } else {
      rig.flyTo({ tx: 0, tz: 2, ...VIEW.home }, 1500);
      ui.setTab('guide');
    }
  }
  function useDefaultRoute() {
    customRoute = null;
    tour.setStops(null, true);
    ui.setTourStops(tour.stops.map((p) => p.data));
    route.setRoute(tour.stops, true);
    pins.setFocus(null);
    app.classList.remove('custom-route');
    refreshLabelPri();
  }

  // ---------- 指针 / 键盘 ----------
  rig.onHover = (x, y) => {
    pointer = x == null ? null : { x, y };
  };
  rig.onClick = (x, y) => {
    const p = pins.pick(x, y);
    if (p) select(p.id, { fly: true });
    else if (selectedId) deselect();
  };
  rig.onDblClick = (x, y) => {
    const g = rig.groundPoint(x, y);
    if (!g) return;
    tour.interrupt();
    rig.flyTo({ tx: g.x, tz: g.z, dist: Math.max(VIEW.minDist, rig.goal.dist * 0.5) }, 900);
  };
  rig.onUserInput = () => tour.interrupt();
  canvas.addEventListener('pointerleave', () => {
    pointer = null;
    if (hoverId) setHover(null);
  });
  window.addEventListener('keydown', (e) => {
    if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    const k = e.key;
    if (k === ' ') {
      e.preventDefault();
      tour.toggle();
    } else if (k === 'ArrowRight') tour.next();
    else if (k === 'ArrowLeft') tour.prev();
    else if (k === 'ArrowUp') rig.pan(0, -rig.cur.dist * 0.12);
    else if (k === 'ArrowDown') rig.pan(0, rig.cur.dist * 0.12);
    else if (k === '+' || k === '=') rig.zoom(0.78);
    else if (k === '-' || k === '_') rig.zoom(1.28);
    else if (k === 'q' || k === 'Q') rig.rotate(0.22, 0);
    else if (k === 'e' || k === 'E') rig.rotate(-0.22, 0);
    else if (k === 'Home') rig.flyTo({ tx: 0, tz: 2, ...VIEW.home }, 1500);
    else if (k === 'Escape') selectedId ? deselect() : ui.setOpen(false);
  });

  // ---------- 尺寸 / 视口偏移 ----------
  const ro = new ResizeObserver(() => {
    needResize = true;
  });
  ro.observe(app);
  function resizeIfNeeded() {
    if (!needResize) return;
    needResize = false;
    W = Math.max(1, app.clientWidth);
    H = Math.max(1, app.clientHeight);
    renderer.setPixelRatio(dpr());
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    labels._dirty = true;
  }
  function updateViewOffset(dt) {
    const ins = ui.insets();
    const k = 1 - Math.exp(-dt * 11);
    let nx = vo.x + (ins.x - vo.x) * k, ny = vo.y + (ins.y - vo.y) * k;
    if (Math.abs(ins.x - nx) < 0.08) nx = ins.x;
    if (Math.abs(ins.y - ny) < 0.08) ny = ins.y;
    if (nx !== vo.x || ny !== vo.y) {
      vo.x = nx;
      vo.y = ny;
      if (vo.x < 0.05 && vo.y < 0.05) camera.clearViewOffset();
      else camera.setViewOffset(W, H, vo.x, vo.y, W, H);
    }
  }

  // ---------- 主循环（单 rAF；标签与图钉在同一帧内更新，避免错位/闪烁）----------
  let last = performance.now();
  let frames = 0, fps = 0, fpsT = last;
  const stats = { maxDt: 0 };
  function frame(now) {
    requestAnimationFrame(frame);
    const rawDt = (now - last) / 1000;
    const dt = Math.min(0.05, Math.max(0.0005, rawDt));
    last = now;
    const t = now / 1000;
    resizeIfNeeded();
    updateViewOffset(dt);
    tour.update(now);
    rig.update(dt, now);
    camera.updateMatrixWorld();
    pins.update(dt, t, camera, W, H);
    if (pointer && !rig.pointers.size) {
      const p = pins.pick(pointer.x, pointer.y);
      if ((p ? p.id : null) !== hoverId) {
        setHover(p ? p.id : null, p ? pointer : null, false);
        if (p) ui.tooltip(p.data, pointer.x, pointer.y);
      } else if (p) ui.tooltip(p.data, pointer.x, pointer.y);
    }
    for (const it of labelOf.values()) it.y = it.pin.y0 + it.pin.topY * it.pin.scale + 0.2;
    // 当前站图钉周围的其他标签暂时隐藏，避免（如同城相邻景点）盖住发光图钉
    const ap = selectedId ? pins.byId.get(selectedId) : null;
    for (const it of labelOf.values()) {
      it.mute = !!ap && it.pin !== ap && Math.abs(it.sx - ap.sx) < 96 && Math.abs(it.sy - ap.sy) < 64;
    }
    labels.update(camera, W, H, now, rig.cur.dist);
    route.update(t, dt);
    renderer.render(scene, camera);
    frames++;
    stats.maxDt = Math.max(stats.maxDt, rawDt);
    if (now - fpsT >= 1000) {
      fps = (frames * 1000) / (now - fpsT);
      frames = 0;
      fpsT = now;
    }
  }
  requestAnimationFrame(frame);

  // ---------- 启动参数 ----------
  if (params.get('sidebar') === '0' || app.clientWidth < 900) ui.setOpen(false, true);
  const spot = params.get('spot');
  if (spot && byId.has(spot)) select(spot, { fly: false });
  const ri = params.get('route');
  if (ri != null && GUIDE.find((g) => g.routes)?.routes[+ri]) useRoute(GUIDE.find((g) => g.routes).routes[+ri], params.get('tour') === '1');
  else if (params.get('tour') === '1') setTimeout(() => tour.play(), 600);
  if (params.get('embed') === '1') app.classList.add('embed');

  app.dataset.state = 'ready';
  document.getElementById('loading').classList.add('hide');

  // ---------- 调试 / 自动化核验接口 ----------
  const v3 = new THREE.Vector3();
  const toScreen = (x, y, z) => {
    v3.set(x, y, z).project(camera);
    return { x: (v3.x * 0.5 + 0.5) * W, y: (-v3.y * 0.5 + 0.5) * H, front: v3.z < 1 && v3.z > -1 };
  };
  window.__henan = {
    ready: true,
    scene,
    rig,
    pinObjs: pins,
    data: { attractions, geo, tiers: TIERS, tour: TOUR },
    state() {
      return {
        selectedId, hoverId, routeOn, customRoute: customRoute?.name || null,
        tour: { playing: tour.playing, index: tour.index, phase: tour.phase, progress: tour.progress, finished: tour.finished, speed: tour.speed, count: tour.count },
        cam: { ...rig.cur, flying: rig.flying },
        view: { w: W, h: H, ox: vo.x, oy: vo.y },
        sidebar: { open: ui.open, view: ui.view, tab: ui.tab },
        fps: Math.round(fps), maxDt: stats.maxDt, dpr: renderer.getPixelRatio(), drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
      };
    },
    select: (id, o) => select(id, { fly: true, ...(o || {}) }),
    deselect,
    tour: {
      play: () => tour.play(), pause: () => tour.pause(), next: () => tour.next(), prev: () => tour.prev(),
      goto: (i, o) => tour.goto(i, o), setSpeed: (s) => { tour.setSpeed(s); ui.setSpeed(s); }, stops: () => tour.stops.map((p) => p.id),
    },
    pin: (id) => {
      const p = pins.byId.get(id);
      if (!p) return null;
      return { id, x: p.x, z: p.z, y0: p.y0, sx: p.sx, sy: p.sy, bx: p.bx, by: p.by, rpx: p.rpx, onScreen: p.onScreen, glow: p.glow, glowTarget: p.glowTarget, hover: p.hover, tier: p.tier, color: p.T.color, scale: p.scale };
    },
    pins: () => pins.pins.map((p) => ({ id: p.id, sx: p.sx, sy: p.sy, rpx: p.rpx, onScreen: p.onScreen, glow: p.glow })),
    project: (lon, lat) => {
      const w = project(lon, lat);
      return { ...toScreen(w.x, terrain.surfaceY(w.x, w.z), w.z), wx: w.x, wz: w.z, wy: terrain.surfaceY(w.x, w.z), elev: terrain.heightAt(w.x, w.z) };
    },
    unproject,
    setGlow: (id, level) => pins.setActive(id, level),
    setSidebar: (v) => ui.setOpen(v, true),
    setRouteLine: (v) => { routeOn = v; route.setVisible(v); },
    reduceMotion: reduced,
  };
}

boot().catch((e) => {
  console.error(e);
  fatal('初始化失败：' + (e && e.message ? e.message : e));
});
