// 自动导览：逐站飞行 → 到站发光 → 详情展示 → 停留 → 下一站
import { TOUR, TOUR_CFG, VIEW } from './config.js';

export class Tour {
  constructor({ rig, pins, onStation, onState, getInsets }) {
    this.rig = rig;
    this.pins = pins;
    this.onStation = onStation; // (index, attraction, phase)
    this.onState = onState; // (playing, index, phase, progress)
    this.getInsets = getInsets;
    this.stops = TOUR.map((id) => pins.byId.get(id)).filter(Boolean);
    this.closed = true;
    this.index = -1;
    this.playing = false;
    this.phase = 'idle'; // idle | fly | dwell
    this.speed = 1;
    this.phaseStart = 0;
    this.progress = 0;
    this.finished = false;
  }
  get count() {
    return this.stops.length;
  }
  /** 切换导览站点（如“按线路导览”）；ids 为空则恢复全省环线 */
  setStops(ids, closed = false) {
    this.closed = closed;
    this.stops = (ids && ids.length ? ids : TOUR).map((id) => this.pins.byId.get(id)).filter(Boolean);
    this.index = -1;
    this.phase = 'idle';
    this.playing = false;
    this.finished = false;
    this.progress = 0;
    this._emit();
  }
  get current() {
    return this.index >= 0 ? this.stops[this.index] : null;
  }
  _viewFor(pin) {
    // 到站镜头：保持当前朝向，只微调；距离按层级略作区分
    const base = VIEW.stop;
    const theta = this.rig.cur.theta;
    return { tx: pin.x, tz: pin.z, dist: base.dist * (pin.tier === 'S' ? 1.08 : pin.tier === 'B' ? 0.94 : 1), phi: base.phi, theta };
  }
  goto(i, { fly = true, silent = false } = {}) {
    if (!this.count) return;
    i = ((i % this.count) + this.count) % this.count;
    this.index = i;
    this.finished = false;
    const pin = this.stops[i];
    this.phase = 'fly';
    this.phaseStart = performance.now();
    this.progress = 0;
    if (fly) this.rig.flyTo(this._viewFor(pin), TOUR_CFG.flyMs / this.speed);
    else this.rig.flyTo(this._viewFor(pin), 1);
    if (!silent && this.onStation) this.onStation(i, pin.data, 'fly');
    this._emit();
  }
  play() {
    if (!this.count) return;
    if (this.finished || this.index < 0) this.goto(0);
    else if (this.phase === 'idle') this.goto(this.index);
    this.playing = true;
    this._emit();
  }
  pause() {
    this.playing = false;
    this._emit();
  }
  toggle() {
    this.playing ? this.pause() : this.play();
  }
  next() {
    this.goto(this.index + 1);
    if (!this.playing) this.pause();
  }
  prev() {
    this.goto(this.index - 1);
    if (!this.playing) this.pause();
  }
  setSpeed(s) {
    this.speed = s;
    this._emit();
  }
  /** 用户操作地图时调用：暂停自动播放，但保留当前站 */
  interrupt() {
    if (this.playing) this.pause();
  }
  update(now) {
    if (this.phase === 'idle' || this.index < 0) return;
    const pin = this.stops[this.index];
    if (this.phase === 'fly') {
      this.progress = 0;
      if (!this.rig.flying) {
        this.phase = 'dwell';
        this.phaseStart = now;
        if (this.onStation) this.onStation(this.index, pin.data, 'dwell');
        this._emit();
      }
      return;
    }
    if (this.phase === 'dwell') {
      const dur = TOUR_CFG.dwellMs / this.speed;
      this.progress = Math.min(1, (now - this.phaseStart) / dur);
      if (this.playing && this.progress >= 1) {
        if (this.index === this.count - 1) {
          this.playing = false;
          this.finished = true;
          this.phase = 'dwell';
          this._emit();
        } else {
          this.goto(this.index + 1);
        }
      } else this._emit();
    }
  }
  _emit() {
    if (this.onState) this.onState(this.playing, this.index, this.phase, this.progress, this.finished);
  }
}
