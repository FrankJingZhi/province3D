// DOM 标签层：每帧把 3D 锚点投影到屏幕；按优先级做碰撞避让（带滞回与冷却，避免缩放/平移时闪烁）
import * as THREE from 'three';

const v = new THREE.Vector3();

export class Labels {
  constructor(root) {
    this.root = root;
    this.items = [];
    this._order = [];
    this._dirty = true;
  }
  add(el, opt) {
    const item = {
      el, x: opt.x, y: opt.y, z: opt.z, pri: opt.pri ?? 5, kind: opt.kind || 'pin', anchor: opt.anchor || 'bottom',
      minDist: opt.minDist ?? 0, maxDist: opt.maxDist ?? 1e9, w: 0, h: 0, measured: false,
      shown: false, hiddenAt: -1e9, shownAt: -1e9, force: false, sx: 0, sy: 0, vis: false, lx: -1e9, ly: -1e9,
    };
    el.classList.add('lbl');
    this.root.appendChild(el);
    this.items.push(item);
    this._dirty = true;
    return item;
  }
  clear() {
    for (const it of this.items) it.el.remove();
    this.items = [];
    this._dirty = true;
  }
  measure() {
    for (const it of this.items) {
      it.w = it.el.offsetWidth || it.w;
      it.h = it.el.offsetHeight || it.h;
      it.measured = true;
    }
  }
  update(camera, w, h, now, camDist) {
    if (!this.items.length) return;
    if (!this.items[0].measured || this._dirty) {
      this.measure();
      this._dirty = false;
    }
    if (this._order.length !== this.items.length) this._order = this.items.slice().sort((a, b) => a.pri - b.pri);
    const boxes = [];
    for (const it of this._order) {
      v.set(it.x, it.y, it.z).project(camera);
      const inFront = v.z < 1 && v.z > -1;
      const sx = Math.round((v.x * 0.5 + 0.5) * w);
      const sy = Math.round((-v.y * 0.5 + 0.5) * h);
      it.sx = sx;
      it.sy = sy;
      let vis = inFront && sx > -40 && sx < w + 40 && sy > -20 && sy < h + 40;
      if (vis && (camDist < it.minDist || camDist > it.maxDist)) vis = false;
      if (vis && it.kind === 'pin' && !it.force) {
        // 屏幕外被侧栏/控件遮住的标签直接隐藏（避免“半截标签”）
        if (sx < 0 || sx > w) vis = false;
      }
      if (vis && it.mute) vis = false;
      if (vis && !it.force) {
        // 滞回：已显示的标签收缩后再比较（更宽容），未显示的外扩后再比较（更严格）——两种状态互斥，不会来回翻转
        const PAD = 2;
        const g = it.shown ? -4 : 3;
        const top = it.anchor === 'bottom' ? sy - it.h : sy - it.h / 2;
        const x0 = sx - it.w / 2 - PAD - g, x1 = sx + it.w / 2 + PAD + g;
        const y0 = top - PAD - g, y1 = sy + PAD + g;
        for (const b of boxes) {
          if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) {
            vis = false;
            break;
          }
        }
        if (vis) boxes.push([sx - it.w / 2 - PAD, top - PAD, sx + it.w / 2 + PAD, sy + PAD]);
      }
      if (vis && !it.shown && now - it.hiddenAt < 600 && !it.force) vis = false; // 冷却：刚被挤掉的标签 0.6 秒内不重现，避免“闪一下”
      if (!vis && it.vis && !it.force && now - it.shownAt < 300 && inFront && sx > 0 && sx < w && sy > 0 && sy < h) vis = true; // 最短显示 0.3 秒
      if (vis !== it.vis) {
        it.vis = vis;
        it.el.classList.toggle('on', vis);
        if (!vis) it.hiddenAt = now;
        else it.shownAt = now;
        it.shown = vis;
      }
      if (vis && (it.lx !== sx || it.ly !== sy)) {
        it.lx = sx;
        it.ly = sy;
        it.el.style.transform = `translate3d(${sx}px,${sy}px,0)`;
      }
    }
  }
}
