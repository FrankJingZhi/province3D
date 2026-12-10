// 侧栏（目录 / 详情 / 攻略）、导览条、图例、提示框等 DOM 界面
import { TIERS } from './config.js';
import { GUIDE } from './guide.js';
import { attractions, byId } from './data.js';

const $ = (s, r = document) => r.querySelector(s);
const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ZHENGZHOU = { lon: 113.6654, lat: 34.758 };
const DIRS = ['正北', '东北', '正东', '东南', '正南', '西南', '正西', '西北'];
function fromZhengzhou(lon, lat) {
  const R = 6371, r = (d) => (d * Math.PI) / 180;
  const dLat = r(lat - ZHENGZHOU.lat), dLon = r(lon - ZHENGZHOU.lon);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(r(ZHENGZHOU.lat)) * Math.cos(r(lat)) * Math.sin(dLon / 2) ** 2;
  const km = 2 * R * Math.asin(Math.sqrt(a));
  const brg = (Math.atan2(Math.sin(dLon) * Math.cos(r(lat)), Math.cos(r(ZHENGZHOU.lat)) * Math.sin(r(lat)) - Math.sin(r(ZHENGZHOU.lat)) * Math.cos(r(lat)) * Math.cos(dLon)) * 180) / Math.PI;
  const dir = DIRS[Math.round(((brg + 360) % 360) / 45) % 8];
  return { km: Math.round(km), dir };
}
const ICON = {
  play: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/></svg>',
  prev: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 5h2.4v14H6zM20 5.5v13L9.5 12z" fill="currentColor"/></svg>',
  next: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M15.6 5H18v14h-2.4zM4 5.5v13L14.5 12z" fill="currentColor"/></svg>',
  pin: '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.6A2.6 2.6 0 1 1 12 6.4a2.6 2.6 0 0 1 0 5.2z" fill="currentColor"/></svg>',
};

export class UI {
  constructor({ photoSrc, thumbSrc, onSelect, onHover, onTour, onMap, onCollapse, onRoute }) {
    this.photoSrc = photoSrc;
    this.thumbSrc = thumbSrc;
    this.onSelect = onSelect;
    this.onHover = onHover;
    this.onTour = onTour;
    this.onMap = onMap;
    this.onCollapse = onCollapse;
    this.onRoute = onRoute;
    this.app = $('#app');
    this.sb = $('#sidebar');
    this.open = true;
    this.tab = 'list';
    this.view = 'list';
    this.filter = { tier: 'ALL', city: 'ALL', q: '' };
    this.selectedId = null;
    this.rows = new Map();
    this._heroToken = 0;
    this._buildList();
    this._buildGuide();
    this._buildLegend();
    this._bind();
    this._vars();
    new ResizeObserver(() => this._vars()).observe(this.app);
  }

  // ---------- 事件 ----------
  _bind() {
    this.sb.addEventListener('click', (e) => {
      const t = e.target.closest('[data-act],[data-tab],[data-id],[data-photo],[data-speed],[data-route],[data-route-tour]');
      if (!t) return;
      if (t.dataset.tab) return this.setTab(t.dataset.tab);
      if (t.dataset.id) return this.onSelect(t.dataset.id, { fromList: true });
      if (t.dataset.photo) return this._swapHero(t.dataset.photo);
      if (t.dataset.speed) return this.onTour('speed', +t.dataset.speed);
      if (t.dataset.route) return this.onRoute(t.dataset.route, false);
      if (t.dataset.routeTour) return this.onRoute(t.dataset.routeTour, true);
      const act = t.dataset.act;
      if (act === 'collapse') return this.setOpen(false);
      if (act === 'back') return this.showList();
      if (act === 'prev') return this.onTour('prev');
      if (act === 'next') return this.onTour('next');
      if (act === 'play') return this.onTour('toggle');
      if (act === 'focus') return this.onMap('focus');
    });
    this.sb.addEventListener('input', (e) => {
      if (e.target.id === 'q') {
        this.filter.q = e.target.value.trim();
        this._applyFilter();
      }
    });
    this.sb.addEventListener('change', (e) => {
      if (e.target.id === 'city') {
        this.filter.city = e.target.value;
        this._applyFilter();
      }
    });
    $('#sb-open').addEventListener('click', () => this.setOpen(true));
    $('#tourbar').addEventListener('click', (e) => {
      const t = e.target.closest('[data-act],[data-speed],[data-i]');
      if (!t) return;
      if (t.dataset.i != null) return this.onTour('goto', +t.dataset.i);
      if (t.dataset.speed) return this.onTour('speed', +t.dataset.speed);
      this.onTour(t.dataset.act);
    });
    $('#mapctl').addEventListener('click', (e) => {
      const t = e.target.closest('[data-act]');
      if (t) this.onMap(t.dataset.act);
    });
  }

  // ---------- 侧栏开关 ----------
  setOpen(v, silent) {
    if (this.open === v) return;
    this.open = v;
    this.app.classList.toggle('sb-closed', !v);
    this._vars();
    this.sb.setAttribute('aria-hidden', String(!v));
    if (!silent && this.onCollapse) this.onCollapse(v);
  }
  _vars() {
    const narrow = this.app.clientWidth <= 860;
    this.app.style.setProperty('--sbw', this.open && !narrow ? this.sb.offsetWidth + 32 + 'px' : '0px');
    this.app.style.setProperty('--sbh', this.open && narrow ? this.sb.offsetHeight + 'px' : '0px');
  }
  /** 侧栏占用的可视区域（像素），供相机视口偏移使用 */
  insets() {
    if (!this.open) return { x: 0, y: 0 };
    const narrow = this.app.clientWidth <= 860;
    const r = this.sb.getBoundingClientRect();
    return narrow ? { x: 0, y: r.height / 2 } : { x: r.width / 2, y: 0 };
  }
  setTab(tab) {
    this.tab = tab;
    for (const b of this.sb.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
    if (tab === 'guide') this.showGuide();
    else if (!this.selectedId || this.view !== 'detail') this.showList();
  }
  _show(view) {
    this.view = view;
    for (const v of this.sb.querySelectorAll('.view')) v.classList.toggle('on', v.id === 'view-' + view);
    this.sb.querySelector('.sb-body').scrollTop = view === 'detail' ? 0 : this.sb.querySelector('.sb-body').scrollTop;
    if (view !== 'detail') for (const b of this.sb.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === (view === 'guide' ? 'guide' : 'list'));
  }
  showList() {
    this._show('list');
  }
  showGuide() {
    this._show('guide');
  }

  // ---------- 目录 ----------
  _buildList() {
    const root = $('#view-list');
    const nS = attractions.filter((a) => a.tier === 'S').length, nA = attractions.filter((a) => a.tier === 'A').length, nB = attractions.filter((a) => a.tier === 'B').length;
    const cities = [...new Set(attractions.map((a) => a.city))];
    const head = el('div', 'filters');
    head.innerHTML = `
      <div class="search"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M10.5 3a7.5 7.5 0 0 1 5.96 12.04l4.25 4.25-1.42 1.42-4.25-4.25A7.5 7.5 0 1 1 10.5 3zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z" fill="currentColor"/></svg>
        <input id="q" type="search" placeholder="搜索景点、城市、标签" autocomplete="off"></div>
      <div class="chips" role="group" aria-label="按层级筛选">
        <button data-tier="ALL" class="on">全部 <b>${attractions.length}</b></button>
        ${Object.values(TIERS).map((t) => `<button data-tier="${t.key}"><i style="background:${t.color}"></i>${t.name} <b>${t.key === 'S' ? nS : t.key === 'A' ? nA : nB}</b></button>`).join('')}
      </div>
      <div class="cityrow"><select id="city" aria-label="按地市筛选"><option value="ALL">全部地市</option>${cities.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
        <span class="count" id="list-count"></span></div>`;
    root.appendChild(head);
    const rows = el('div', 'rows');
    root.appendChild(rows);
    for (const a of attractions) {
      const T = TIERS[a.tier];
      const r = el('button', 'row');
      r.dataset.id = a.id;
      r.innerHTML = `
        <span class="th"><img alt="" loading="lazy" decoding="async" src="${this.thumbSrc(a.id)}"></span>
        <span class="rt">
          <span class="rn"><i class="dot" style="background:${T.color}"></i>${esc(a.name)}<em>${esc(T.name)}</em></span>
          <span class="rc">${esc(a.city)} · ${esc(a.county || '')}</span>
          <span class="ro">${esc(a.oneLine || '')}</span>
        </span>`;
      r.addEventListener('pointerenter', () => this.onHover && this.onHover(a.id));
      r.addEventListener('pointerleave', () => this.onHover && this.onHover(null));
      rows.appendChild(r);
      this.rows.set(a.id, r);
    }
    head.querySelector('.chips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-tier]');
      if (!b) return;
      this.filter.tier = b.dataset.tier;
      for (const x of head.querySelectorAll('[data-tier]')) x.classList.toggle('on', x === b);
      this._applyFilter();
    });
    this._applyFilter();
  }
  _applyFilter() {
    const { tier, city, q } = this.filter;
    const k = q.toLowerCase();
    let n = 0;
    for (const a of attractions) {
      const ok = (tier === 'ALL' || a.tier === tier) && (city === 'ALL' || a.city === city) && (!k || `${a.name} ${a.en} ${a.city} ${a.county} ${(a.tags || []).join(' ')} ${a.category}`.toLowerCase().includes(k));
      const r = this.rows.get(a.id);
      r.hidden = !ok;
      if (ok) n++;
    }
    $('#list-count').textContent = `共 ${n} 站`;
  }

  // ---------- 攻略 ----------
  _buildGuide() {
    const root = $('#view-guide');
    for (const g of GUIDE) {
      const c = el('section', 'gcard');
      c.innerHTML = `<h3><span class="gi">${g.icon}</span>${g.title}</h3><p class="lead">${esc(g.lead)}</p>` +
        (g.items ? `<dl>${g.items.map((i) => `<dt>${esc(i.h)}</dt><dd>${esc(i.p)}</dd>`).join('')}</dl>` : '') +
        (g.routes ? `<div class="routes">${g.routes.map((r, i) => `<div class="route"><div class="rname">${esc(r.name)}<em>${esc(r.days)}</em></div><p>${esc(r.note)}</p><div class="rbtns"><button data-route="${i}">在地图上高亮</button><button class="primary" data-route-tour="${i}">按此线路导览</button></div></div>`).join('')}</div>` : '');
      root.appendChild(c);
    }
    root.appendChild(el('p', 'gnote', '门票、开放时间等信息会随季节调整，出行前请以景区官方公告为准。'));
  }

  // ---------- 详情 ----------
  async showDetail(a, { index = -1, total = 0, tourActive = false } = {}) {
    this.selectedId = a.id;
    const root = $('#view-detail');
    const T = TIERS[a.tier];
    const tags = (a.tags || []).slice(0, 6);
    const ph = a.photos || [];
    const rel = fromZhengzhou(a.lon, a.lat);
    root.innerHTML = `
      <div class="dt-top"><button class="back" data-act="back">‹ 目录</button><span class="idx">${index >= 0 ? `导览第 ${index + 1} / ${total} 站` : ''}</span></div>
      ${ph.length ? `<figure class="hero"><img id="hero-img" alt="${esc(a.name)}实景照片" decoding="async"><figcaption id="hero-cap"></figcaption></figure>
      <div class="credit" id="hero-credit"></div>` : '<div class="hero empty">暂无实拍照片</div>'}
      ${ph.length > 1 ? `<div class="thumbs" id="thumbs">${ph.map((p, i) => `<button data-photo="${i}" class="${i === 0 ? 'on' : ''}" aria-label="查看第 ${i + 1} 张照片"><img alt="" decoding="async" src="${this.photoSrc(p.key)}"></button>`).join('')}</div>` : ''}
      <div class="dt-head">
        <div class="badges"><span class="bd tier" style="--c:${T.color}">${T.name}</span>${a.level ? `<span class="bd">${esc(a.level)}</span>` : ''}${tags.map((t) => `<span class="bd ghost">${esc(t)}</span>`).join('')}</div>
        <h2>${esc(a.name)}</h2>
        <div class="en">${esc(a.en || '')}</div>
        <div class="loc">${ICON.pin}<span>${esc(a.city)} · ${esc(a.county || '')}${a.address ? ' · ' + esc(a.address) : ''}</span></div>
        <div class="geo">${a.lat.toFixed(3)}°N, ${a.lon.toFixed(3)}°E · 在郑州${rel.dir}方向约 ${rel.km} km</div>
        ${a.oneLine ? `<p class="one">${esc(a.oneLine)}</p>` : ''}
        <p class="sum">${esc(a.summary || '')}</p>
      </div>
      ${a.highlights?.length ? `<section class="blk"><h3>主要看点</h3><ol class="hl">${a.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ol></section>` : ''}
      ${a.tips?.length ? `<section class="blk"><h3>游玩 Tips</h3><ul class="tips">${a.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>` : ''}
      <section class="blk"><h3>实用信息</h3><dl class="pr">
        ${a.practical?.bestSeason ? `<div><dt>最佳季节</dt><dd>${esc(a.practical.bestSeason)}</dd></div>` : ''}
        ${a.practical?.duration ? `<div><dt>建议时长</dt><dd>${esc(a.practical.duration)}</dd></div>` : ''}
        ${a.practical?.ticket ? `<div><dt>门票</dt><dd>${esc(a.practical.ticket)}</dd></div>` : ''}
        ${a.practical?.transport ? `<div><dt>交通</dt><dd>${esc(a.practical.transport)}</dd></div>` : ''}
      </dl></section>
      ${a.funFact ? `<section class="blk fun"><h3>冷知识</h3><p>${esc(a.funFact)}</p></section>` : ''}
      ${a.photoFlag ? `<p class="flag">照片核验提示：${esc(a.photoFlag)}</p>` : ''}
      <div class="dt-nav"><button data-act="prev">${ICON.prev}<span>上一站</span></button><button class="primary" data-act="play">${ICON.play}<span>自动导览</span></button><button data-act="next"><span>下一站</span>${ICON.next}</button></div>
      ${a.sources?.length ? `<div class="src">资料来源：${a.sources.slice(0, 4).map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u.replace(/^https?:\/\/(www\.)?/, '').split('/')[0])}</a>`).join(' · ')}</div>` : ''}`;
    this._a = a;
    this._show('detail');
    if (ph.length) await this._swapHero(0);
    const r = this.rows.get(a.id);
    if (r && !r.hidden) r.classList.add('sel');
    for (const [id, row] of this.rows) if (id !== a.id) row.classList.remove('sel');
  }
  async _swapHero(i) {
    const a = this._a;
    const p = a?.photos?.[i];
    const img = $('#hero-img');
    if (!p || !img) return;
    const token = ++this._heroToken;
    const src = this.photoSrc(p.key);
    try {
      const pre = new Image();
      pre.src = src;
      await pre.decode(); // 先解码再替换，避免切换时闪白
    } catch {
      /* 解码失败也照常显示 */
    }
    if (token !== this._heroToken) return;
    img.classList.remove('in');
    img.src = src;
    $('#hero-cap').textContent = p.caption || a.name;
    $('#hero-credit').innerHTML = `照片：© ${esc(p.author)} · <a href="${esc(p.licenseUrl || p.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(p.license)}</a> · 来源 <a href="${esc(p.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(p.source)} ↗</a>`;
    for (const b of document.querySelectorAll('#thumbs button')) b.classList.toggle('on', +b.dataset.photo === i);
    requestAnimationFrame(() => img.classList.add('in'));
  }

  // ---------- 导览条 ----------
  buildTourBar(count) {
    const tr = $('#tb-track');
    tr.innerHTML = '';
    for (let i = 0; i < count; i++) {
      const b = el('button', 'dot');
      b.dataset.i = i;
      b.title = `第 ${i + 1} 站`;
      b.setAttribute('aria-label', `跳到第 ${i + 1} 站`);
      tr.appendChild(b);
    }
  }
  setTourStops(stops) {
    this.buildTourBar(stops.length);
    this._stops = stops;
    $('#tb-name').textContent = stops.length ? stops[0].name : '';
    $('#tb-idx').textContent = stops.length ? `01/${String(stops.length).padStart(2, '0')}` : '';
  }
  updateTour(playing, index, phase, progress, finished) {
    const stops = this._stops || [];
    const a = stops[index];
    $('#tb-play').innerHTML = playing ? ICON.pause + '<span>暂停</span>' : ICON.play + `<span>${finished ? '重新导览' : index >= 0 && phase === 'dwell' ? '继续导览' : '自动导览'}</span>`;
    $('#tb-play').classList.toggle('on', playing);
    if (a) {
      $('#tb-name').textContent = a.name;
      $('#tb-city').textContent = a.city;
      $('#tb-idx').textContent = `${String(index + 1).padStart(2, '0')}/${String(stops.length).padStart(2, '0')}`;
    }
    const dots = $('#tb-track').children;
    for (let i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('done', i < index);
      dots[i].classList.toggle('cur', i === index);
    }
    const cur = dots[index];
    if (cur) cur.style.setProperty('--p', phase === 'dwell' ? progress.toFixed(3) : '0');
    for (const b of document.querySelectorAll('#tourbar [data-speed]')) b.classList.toggle('on', +b.dataset.speed === this._speed);
    this.app.classList.toggle('touring', playing);
  }
  setSpeed(s) {
    this._speed = s;
  }

  // ---------- 图例 / 提示 ----------
  _buildLegend() {
    const root = $('#legend');
    const rows = Object.values(TIERS).map((t) => {
      const n = attractions.filter((a) => a.tier === t.key).length;
      return `<div class="lg"><span class="pin" style="--c:${t.color};--h:${t.stem / 5.4}"><i></i></span><span class="lt"><b>${t.name}</b>${t.desc}</span><span class="ln">${n}</span></div>`;
    }).join('');
    root.innerHTML = `${rows}<div class="lgnote">图钉越高、越亮，等级越高</div>`;
  }
  tooltip(a, x, y) {
    const t = $('#tooltip');
    if (!a) {
      t.classList.remove('on');
      return;
    }
    const T = TIERS[a.tier];
    t.innerHTML = `<div class="tt-h"><i style="background:${T.color}"></i>${esc(a.name)}<em>${T.name}</em></div><div class="tt-s">${esc(a.city)} · ${esc(a.county || '')}</div><div class="tt-o">${esc(a.oneLine || '')}</div>`;
    t.classList.add('on');
    const w = t.offsetWidth, h = t.offsetHeight;
    const W = this.app.clientWidth, H = this.app.clientHeight;
    let left = x + 16, top = y + 16;
    if (left + w > W - 8) left = x - w - 14;
    if (top + h > H - 8) top = y - h - 14;
    t.style.transform = `translate3d(${Math.max(8, left)}px,${Math.max(8, top)}px,0)`;
  }
  setBrandStats(total, n5a, nwh) {
    $('#brand-sub').textContent = `天地之中 · 老家河南 ｜ ${total} 站 · ${n5a} 处 5A 景区 · ${nwh} 处世界遗产景点`;
  }
}
