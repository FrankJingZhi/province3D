// 地图相机：左键拖拽平移、滚轮/双指缩放（朝光标）、右键或 Ctrl+拖拽旋转俯仰、惯性缓动、飞行到站
import * as THREE from 'three';
import { VIEW } from './config.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class CameraRig {
  constructor(camera, dom, { surfaceY }) {
    this.camera = camera;
    this.dom = dom;
    this.surfaceY = surfaceY;
    this.cur = { tx: 0, tz: 2, dist: VIEW.home.dist, theta: VIEW.home.theta, phi: VIEW.home.phi };
    this.goal = { ...this.cur };
    this.ty = surfaceY(0, 2);
    this.flight = null;
    this.enabled = true;
    this.onUserInput = null; // 用户主动操作（打断飞行/暂停导览）
    this.onClick = null; // (clientX, clientY)
    this.onHover = null; // (clientX, clientY) | null
    this.onDblClick = null;
    this.pointers = new Map();
    this.mode = null;
    this.moved = 0;
    this.downAt = 0;
    this.grab = null;
    this.samples = [];
    this.gesture = null;
    this._ray = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._bind();
    this.apply();
  }

  _bind() {
    const d = this.dom;
    d.addEventListener('contextmenu', (e) => e.preventDefault());
    d.addEventListener('pointerdown', (e) => this._down(e));
    d.addEventListener('pointermove', (e) => this._move(e));
    d.addEventListener('pointerup', (e) => this._up(e));
    d.addEventListener('pointercancel', (e) => this._up(e));
    d.addEventListener('pointerleave', (e) => {
      if (!this.pointers.size && this.onHover) this.onHover(null);
    });
    d.addEventListener('wheel', (e) => this._wheel(e), { passive: false });
    d.addEventListener('dblclick', (e) => {
      if (this.onDblClick) this.onDblClick(e.clientX, e.clientY);
    });
  }

  groundPoint(clientX, clientY, planeY = this.ty) {
    const r = this.dom.getBoundingClientRect();
    this._ndc.set(((clientX - r.left) / r.width) * 2 - 1, -(((clientY - r.top) / r.height) * 2 - 1));
    this.camera.updateMatrixWorld();
    this._ray.setFromCamera(this._ndc, this.camera);
    const o = this._ray.ray.origin, dir = this._ray.ray.direction;
    if (Math.abs(dir.y) < 1e-5) return null;
    const t = (planeY - o.y) / dir.y;
    if (t <= 0) return null;
    return { x: o.x + dir.x * t, z: o.z + dir.z * t };
  }

  _interrupt() {
    if (this.flight) {
      this.flight = null;
      this.goal = { ...this.cur };
    }
  }

  _down(e) {
    if (!this.enabled) return;
    this.dom.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this._interrupt();
    if (this.onUserInput) this.onUserInput('pointer');
    this.downAt = performance.now();
    this.moved = 0;
    if (this.pointers.size === 1) {
      const rotate = e.button === 2 || e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey;
      this.mode = rotate ? 'rotate' : 'pan';
      this.grab = this.mode === 'pan' ? this.groundPoint(e.clientX, e.clientY) : null;
      this.last = { x: e.clientX, y: e.clientY };
      this.samples = [];
    } else if (this.pointers.size === 2) {
      this.mode = 'gesture';
      this.gesture = this._gestureState();
    }
  }

  _gestureState() {
    const [a, b] = [...this.pointers.values()];
    return { d: Math.hypot(b.x - a.x, b.y - a.y), ang: Math.atan2(b.y - a.y, b.x - a.x), my: (a.y + b.y) / 2 };
  }

  _move(e) {
    if (!this.enabled) return;
    const p = this.pointers.get(e.pointerId);
    if (!p) {
      if (this.onHover) this.onHover(e.clientX, e.clientY);
      return;
    }
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.mode === 'pan' && this.pointers.size === 1) {
      const g = this.groundPoint(e.clientX, e.clientY);
      if (g && this.grab) {
        const dx = this.grab.x - g.x, dz = this.grab.z - g.z;
        this.goal.tx += dx;
        this.goal.tz += dz;
        const now = performance.now();
        this.samples.push({ t: now, dx, dz });
        if (this.samples.length > 8) this.samples.shift();
      }
      this.moved += Math.hypot(e.clientX - this.last.x, e.clientY - this.last.y);
      this.last = { x: e.clientX, y: e.clientY };
    } else if (this.mode === 'rotate' && this.pointers.size === 1) {
      this.goal.theta -= (e.clientX - this.last.x) * 0.0055;
      this.goal.phi = clamp(this.goal.phi - (e.clientY - this.last.y) * 0.0045, VIEW.minPhi, VIEW.maxPhi);
      this.moved += Math.hypot(e.clientX - this.last.x, e.clientY - this.last.y);
      this.last = { x: e.clientX, y: e.clientY };
    } else if (this.mode === 'gesture' && this.pointers.size === 2) {
      const s = this._gestureState();
      const g0 = this.gesture;
      if (g0.d > 0 && s.d > 0) this.goal.dist = clamp(this.goal.dist * (g0.d / s.d), VIEW.minDist, VIEW.maxDist);
      let da = s.ang - g0.ang;
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      this.goal.theta -= da;
      this.goal.phi = clamp(this.goal.phi - (s.my - g0.my) * 0.004, VIEW.minPhi, VIEW.maxPhi);
      this.gesture = s;
      this.moved += 10;
    }
  }

  _up(e) {
    const had = this.pointers.delete(e.pointerId);
    if (!had) return;
    if (this.mode === 'pan' && this.pointers.size === 0) {
      // 惯性：按最近 120ms 的平均速度再滑一小段
      const now = performance.now();
      const s = this.samples.filter((x) => now - x.t < 120);
      if (s.length >= 2) {
        const dt = (s[s.length - 1].t - s[0].t) / 1000;
        if (dt > 0.016) {
          const vx = s.slice(1).reduce((a, x) => a + x.dx, 0) / dt;
          const vz = s.slice(1).reduce((a, x) => a + x.dz, 0) / dt;
          const k = clamp(0.16, 0, 0.25);
          this.goal.tx += vx * k;
          this.goal.tz += vz * k;
        }
      }
      if (this.moved < 6 && now - this.downAt < 600 && e.button === 0 && this.onClick) this.onClick(e.clientX, e.clientY);
    }
    if (this.pointers.size === 0) {
      this.mode = null;
      this.grab = null;
    } else if (this.pointers.size === 1) {
      this.mode = 'pan';
      const [p] = [...this.pointers.values()];
      this.grab = this.groundPoint(p.x, p.y);
      this.last = { x: p.x, y: p.y };
    }
  }

  _wheel(e) {
    if (!this.enabled) return;
    e.preventDefault();
    this._interrupt();
    if (this.onUserInput) this.onUserInput('wheel');
    const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
    const f = Math.exp(clamp(dy, -400, 400) * 0.0011);
    const old = this.goal.dist;
    const nd = clamp(old * f, VIEW.minDist, VIEW.maxDist);
    const g = this.groundPoint(e.clientX, e.clientY);
    if (g) {
      const k = 1 - nd / old;
      this.goal.tx += (g.x - this.goal.tx) * k;
      this.goal.tz += (g.z - this.goal.tz) * k;
    }
    this.goal.dist = nd;
  }

  // ---- 编程接口 ----
  pan(dx, dz) {
    this._interrupt();
    const c = Math.cos(this.cur.theta), s = Math.sin(this.cur.theta);
    this.goal.tx += dx * c + dz * s;
    this.goal.tz += -dx * s + dz * c;
  }
  zoom(f) {
    this._interrupt();
    this.goal.dist = clamp(this.goal.dist * f, VIEW.minDist, VIEW.maxDist);
  }
  rotate(dTheta, dPhi) {
    this._interrupt();
    this.goal.theta += dTheta;
    this.goal.phi = clamp(this.goal.phi + dPhi, VIEW.minPhi, VIEW.maxPhi);
  }
  flyTo(to, ms = 1800) {
    const from = { ...this.cur };
    const tgt = { ...this.goal, ...to };
    let dth = tgt.theta - from.theta;
    dth = ((dth + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    tgt.theta = from.theta + dth;
    tgt.dist = clamp(tgt.dist, VIEW.minDist, VIEW.maxDist);
    tgt.phi = clamp(tgt.phi, VIEW.minPhi, VIEW.maxPhi);
    this.goal = { ...tgt };
    this.flight = { from, to: tgt, t0: performance.now(), ms: Math.max(1, ms) };
    if (ms <= 1) {
      this.cur = { ...tgt };
      this.flight = null;
      this.apply();
    }
  }
  get flying() {
    return !!this.flight;
  }

  update(dt, now) {
    if (this.flight) {
      const f = this.flight;
      const k = clamp((now - f.t0) / f.ms, 0, 1);
      const e = easeInOut(k);
      // 距离用对数插值，缩放更自然
      const ld = Math.exp(Math.log(f.from.dist) * (1 - e) + Math.log(f.to.dist) * e);
      this.cur.tx = f.from.tx + (f.to.tx - f.from.tx) * e;
      this.cur.tz = f.from.tz + (f.to.tz - f.from.tz) * e;
      this.cur.dist = ld;
      this.cur.theta = f.from.theta + (f.to.theta - f.from.theta) * e;
      this.cur.phi = f.from.phi + (f.to.phi - f.from.phi) * e;
      if (k >= 1) {
        this.flight = null;
        this.goal = { ...this.cur };
      }
    } else {
      const a = 1 - Math.exp(-dt * 9.5);
      const c = this.cur, g = this.goal;
      c.tx += (g.tx - c.tx) * a;
      c.tz += (g.tz - c.tz) * a;
      c.dist *= Math.exp(Math.log(g.dist / c.dist) * a);
      c.theta += (g.theta - c.theta) * a;
      c.phi += (g.phi - c.phi) * a;
    }
    this.goal.tx = clamp(this.goal.tx, -62, 62);
    this.goal.tz = clamp(this.goal.tz, -62, 62);
    this.cur.tx = clamp(this.cur.tx, -62, 62);
    this.cur.tz = clamp(this.cur.tz, -62, 62);
    const wantY = this.surfaceY(this.cur.tx, this.cur.tz);
    this.ty += (wantY - this.ty) * (1 - Math.exp(-dt * 9));
    this.apply();
  }

  apply() {
    const c = this.cur;
    const sp = Math.sin(c.phi), cp = Math.cos(c.phi);
    this.camera.position.set(c.tx + c.dist * sp * Math.sin(c.theta), this.ty + c.dist * cp, c.tz + c.dist * sp * Math.cos(c.theta));
    this.camera.lookAt(c.tx, this.ty, c.tz);
  }
}
