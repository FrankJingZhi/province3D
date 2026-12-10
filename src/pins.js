// 图钉：按层级区分高度与颜色；导览到站时“图钉自身发光”（自发光增强 + 光晕 + 光柱 + 地面涟漪 + 地形受光）
import * as THREE from 'three';
import { TIERS } from './config.js';

function radialTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.72)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.22)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function beamTexture() {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 128;
  const g = c.getContext('2d');
  const gx = g.createLinearGradient(0, 0, 32, 0);
  gx.addColorStop(0, 'rgba(255,255,255,0)');
  gx.addColorStop(0.5, 'rgba(255,255,255,1)');
  gx.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gx;
  g.fillRect(0, 0, 32, 128);
  g.globalCompositeOperation = 'destination-in';
  const gy = g.createLinearGradient(0, 0, 0, 128);
  gy.addColorStop(0, 'rgba(0,0,0,0)');
  gy.addColorStop(0.25, 'rgba(0,0,0,0.9)');
  gy.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = gy;
  g.fillRect(0, 0, 32, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createPins(list, terrain) {
  const group = new THREE.Group();
  const sphereG = new THREE.SphereGeometry(1, 32, 22);
  const stemG = new THREE.CylinderGeometry(0.07, 0.07, 1, 10, 1, true).translate(0, 0.5, 0);
  const orbitG = new THREE.TorusGeometry(1.62, 0.075, 8, 44).rotateX(Math.PI / 2);
  const baseG = new THREE.RingGeometry(0.42, 0.82, 36).rotateX(-Math.PI / 2);
  const rippleG = new THREE.RingGeometry(0.9, 1.0, 48).rotateX(-Math.PI / 2);
  const haloTex = radialTexture();
  const beamTex = beamTexture();
  const mats = {};
  for (const k of Object.keys(TIERS)) {
    const col = new THREE.Color(TIERS[k].color);
    mats[k] = {
      head: new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.5, roughness: 0.28, metalness: 0.0 }),
      stem: new THREE.MeshStandardMaterial({ color: col.clone().multiplyScalar(0.55), emissive: col, emissiveIntensity: 0.22, roughness: 0.5 }),
      base: new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    };
  }
  const pins = [];
  for (const a of list) {
    const T = TIERS[a.tier] || TIERS.B;
    const y0 = terrain.surfaceY(a.x, a.z);
    const g = new THREE.Group();
    g.position.set(a.x, y0, a.z);
    const head = new THREE.Mesh(sphereG, mats[a.tier].head);
    head.position.y = T.stem + T.head * 0.92;
    head.scale.setScalar(T.head);
    const stem = new THREE.Mesh(stemG, mats[a.tier].stem);
    stem.scale.set(1, T.stem + T.head * 0.2, 1);
    const base = new THREE.Mesh(baseG, mats[a.tier].base);
    base.position.y = 0.05;
    base.renderOrder = 4;
    head.renderOrder = 3; // 图钉本体在路线光带（renderOrder 2）之后绘制
    stem.renderOrder = 3;
    g.add(stem, head, base);
    let orbit = null;
    if (a.tier === 'S') {
      orbit = new THREE.Mesh(orbitG, mats[a.tier].head);
      orbit.position.copy(head.position);
      orbit.rotation.set(0.35, 0, 0.2);
      orbit.scale.setScalar(T.head);
      orbit.renderOrder = 3;
      g.add(orbit);
    }
    // 发光组件（仅当前站启用；默认不可见，避免无谓的透明排序）
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: T.color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    halo.position.copy(head.position);
    halo.visible = false;
    halo.renderOrder = 7;
    const beam = new THREE.Sprite(new THREE.SpriteMaterial({ map: beamTex, color: T.color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    beam.position.set(0, (T.stem + T.head) * 0.5, 0);
    beam.visible = false;
    beam.renderOrder = 6;
    g.add(halo, beam);
    const ripples = [0, 1].map((i) => {
      const r = new THREE.Mesh(rippleG, new THREE.MeshBasicMaterial({ color: T.color, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
      r.position.y = 0.06;
      r.visible = false;
      r.renderOrder = 5;
      g.add(r);
      return r;
    });
    group.add(g);
    pins.push({
      id: a.id, data: a, tier: a.tier, T, group: g, head, stem, base, orbit, halo, beam, ripples,
      x: a.x, z: a.z, y0, headY: T.stem + T.head * 0.92, topY: T.stem + T.head * 1.95,
      glow: 0, glowTarget: 0, hover: 0, hoverTarget: 0, scale: 1, focus: true,
      sx: -1e5, sy: -1e5, bx: -1e5, by: -1e5, rpx: 0, onScreen: false,
    });
  }
  const byId = new Map(pins.map((p) => [p.id, p]));
  let activeId = null;
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setActive(id, level = 1) {
    activeId = id;
    for (const p of pins) p.glowTarget = p.id === id ? level : 0;
  }
  /** 线路高亮：不在 ids 里的图钉缩小并让出标签 */
  let focus = null;
  function setFocus(ids) {
    focus = ids && ids.length ? new Set(ids) : null;
    for (const p of pins) p.focus = !focus || focus.has(p.id);
  }
  function setHover(id) {
    for (const p of pins) p.hoverTarget = p.id === id ? 1 : 0;
  }

  const v = new THREE.Vector3();
  function update(dt, t, camera, w, h) {
    const k = 1 - Math.exp(-dt * 7);
    for (const p of pins) {
      // 按镜头距离缩放，保持屏幕上的可读大小
      const d = camera.position.distanceTo(v.set(p.x, p.y0, p.z));
      const s = THREE.MathUtils.clamp(Math.pow(d / 105, 0.85), 0.3, 1.22) * (p.focus === false ? 0.62 : 1);
      p.scale = s;
      p.group.scale.setScalar(s);
      p.glow += (p.glowTarget - p.glow) * k;
      p.hover += (p.hoverTarget - p.hover) * (1 - Math.exp(-dt * 14));
      const pulse = reduced ? 1 : 0.88 + 0.12 * Math.sin(t * 2.3);
      const g = p.glow;
      const hv = p.hover;
      const T = p.T;
      const hs = T.head * (1 + 0.24 * g + 0.14 * hv);
      p.head.scale.setScalar(hs);
      if (p.orbit) {
        p.orbit.scale.setScalar(hs);
        // 只有当前站/悬停的图钉星环才缓缓转动，其余保持静止（避免整幅画面有无关的持续运动）
        if (g > 0.01 || hv > 0.01) p.orbit.rotation.y += dt * (0.5 + 0.9 * g);
      }
      const on = g > 0.01 || hv > 0.01;
      // 只有当前站/悬停的图钉换用独立材质，调节自发光强度
      if (on) {
        if (!p.own) {
          p.own = { head: mats[p.tier].head.clone(), stem: mats[p.tier].stem.clone() };
          // 当前站：关闭深度测试并置顶绘制，保证被山体或邻钉挡住时仍然看得见
          p.own.head.depthTest = p.own.stem.depthTest = false;
          p.head.material = p.own.head;
          p.stem.material = p.own.stem;
          p.head.renderOrder = p.stem.renderOrder = 8;
          p.halo.material.depthTest = p.beam.material.depthTest = false;
          if (p.orbit) p.orbit.material = p.own.head;
        }
        p.own.head.emissiveIntensity = 0.5 + 0.5 * hv + 1.7 * g * pulse;
        p.own.stem.emissiveIntensity = 0.22 + 0.3 * hv + 1.3 * g * pulse;
      } else if (p.own) {
        p.head.material = mats[p.tier].head;
        p.stem.material = mats[p.tier].stem;
        p.head.renderOrder = p.stem.renderOrder = 3;
        p.halo.material.depthTest = p.beam.material.depthTest = true;
        if (p.orbit) p.orbit.material = mats[p.tier].head;
        p.own.head.dispose();
        p.own.stem.dispose();
        p.own = null;
      }
      // 光晕 / 光柱 / 涟漪
      const vis = g > 0.01;
      p.halo.visible = vis;
      p.beam.visible = vis;
      if (vis) {
        p.halo.scale.setScalar(T.head * (5.4 + 0.7 * pulse) * (0.6 + 0.4 * g));
        p.halo.material.opacity = 0.95 * g * pulse;
        p.beam.scale.set(T.head * 1.5, (T.stem + T.head * 2.4) * 1.25, 1);
        p.beam.material.opacity = 0.55 * g;
        p.ripples.forEach((r, i) => {
          const ph = reduced ? 0.35 + i * 0.3 : (t * 0.5 + i * 0.5) % 1;
          r.visible = true;
          r.scale.setScalar(T.head * (1.2 + 3.6 * ph));
          r.material.opacity = (1 - ph) * 0.75 * g * pulse;
        });
      } else {
        p.ripples[0].visible = p.ripples[1].visible = false;
      }
      // 屏幕坐标（标签与拾取用）
      v.set(p.x, p.y0 + p.headY * s, p.z).project(camera);
      p.onScreen = v.z < 1 && v.z > -1;
      p.sx = (v.x * 0.5 + 0.5) * w;
      p.sy = (-v.y * 0.5 + 0.5) * h;
      v.set(p.x, p.y0 + p.topY * s, p.z).project(camera);
      p.tx = (v.x * 0.5 + 0.5) * w;
      p.ty = (-v.y * 0.5 + 0.5) * h;
      v.set(p.x, p.y0, p.z).project(camera);
      p.bx = (v.x * 0.5 + 0.5) * w;
      p.by = (-v.y * 0.5 + 0.5) * h;
      p.rpx = Math.max(9, (T.head * s * h) / (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.position.distanceTo(v.set(p.x, p.y0 + p.headY * s, p.z))));
    }
    const a = activeId ? byId.get(activeId) : null;
    if (a) terrain.setGlow(a.x, a.z, a.glow * (reduced ? 1 : 0.85 + 0.15 * Math.sin(t * 2.3)), a.T.color);
    else terrain.setGlow(0, 0, 0);
  }

  /** 屏幕空间拾取：返回离指针最近的图钉（按图钉头或针杆线段计） */
  function pick(x, y) {
    let best = null, bs = 1e9;
    for (const p of pins) {
      if (!p.onScreen) continue;
      const dh = Math.hypot(x - p.sx, y - p.sy) - p.rpx;
      const vx = p.bx - p.sx, vy = p.by - p.sy;
      const L2 = vx * vx + vy * vy;
      const tt = L2 > 0 ? Math.max(0, Math.min(1, ((x - p.sx) * vx + (y - p.sy) * vy) / L2)) : 0;
      const ds = Math.hypot(x - (p.sx + vx * tt), y - (p.sy + vy * tt)) - Math.max(6, p.rpx * 0.35);
      const sc = Math.min(dh, ds);
      if (sc < 8 && sc < bs) {
        bs = sc;
        best = p;
      }
    }
    return best;
  }

  return { group, pins, byId, setActive, setHover, setFocus, update, pick, get activeId() { return activeId; } };
}
