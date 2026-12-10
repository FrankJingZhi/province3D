#!/usr/bin/env python3
"""对 tools/verify.mjs 截下的图做像素级核验：
  1) 到站图钉“自身发光”：同一镜头下开/关发光的截图差分，变化应集中在图钉处，且图钉头明显变亮
  2) 静止画面稳定性：连续帧在发光区之外应几乎逐像素不变；发光区亮度应平滑变化（无频闪）
  3) 侧栏动画期间地图区域不应出现空白帧
用法: python3 tools/verify_pixels.py shots/verify
"""
import json, os, sys
import numpy as np
from PIL import Image

D = sys.argv[1]
L = lambda p: np.asarray(Image.open(p).convert('RGB'), dtype=np.float32)
out = {'glow': [], 'summary': {}}
bad = 0

# ---- 1) 发光差分 ----
stops = json.load(open(os.path.join(D, 'stops.json'), encoding='utf-8')) if os.path.exists(os.path.join(D, 'stops.json')) else []
for s in stops:
    base = os.path.join(D, 'stops', f"{s['i'] + 1:02d}_{s['id']}")
    try:
        a, b = L(base + '_glow.png'), L(base + '_noglow.png')
    except Exception as e:  # noqa
        out['glow'].append({'id': s['id'], 'error': str(e)})
        bad += 1
        continue
    d = np.abs(a - b).sum(axis=2) / 3.0
    h, w = d.shape
    yy, xx = np.mgrid[0:h, 0:w]
    px, py = s['pin']['sx'] - s['clip']['x'], s['pin']['sy'] - s['clip']['y']
    r = np.hypot(xx - px, yy - py)
    changed = d > 6
    near = changed & (r <= max(40, s['pin']['rpx'] * 3.2))               # 图钉自身：头、光晕、光柱、涟漪
    pool = changed & (r > max(40, s['pin']['rpx'] * 3.2)) & (r <= 320)   # 图钉照亮的地表（设计如此）
    far = changed & (r > 320)                                            # 更远处不应有任何变化
    # 图钉头中心亮度（开/关）
    rad = max(2, int(s['pin']['rpx'] * 0.45))
    y0, y1, x0, x1 = int(py) - rad, int(py) + rad + 1, int(px) - rad, int(px) + rad + 1
    y0, x0 = max(0, y0), max(0, x0)
    head_on = float(a[y0:y1, x0:x1].mean()) if y1 > y0 and x1 > x0 else 0
    head_off = float(b[y0:y1, x0:x1].mean()) if y1 > y0 and x1 > x0 else 0
    # 关光状态下图钉头的实际渲染位置（按图钉颜色找像素重心），应与预期的屏幕坐标一致
    col = np.array([int(s['tier'] and {'S': '#ffc53d', 'A': '#ff5a4d', 'B': '#3dd6c6'}[s['tier']][i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float32)
    dd = np.sqrt(((b - col) ** 2).sum(axis=2))
    core = r <= max(8, s['pin']['rpx'] * 1.1)
    m = (dd < 70) & core
    if m.sum() > 0.35 * core.sum():          # 预期位置上确实有图钉颜色的像素 → 图钉头未被遮挡
        hy, hx = np.argwhere(m).mean(axis=0)
        head_px = round(float(np.hypot(hx - px, hy - py)), 1)
    else:
        head_px = -1                          # 被山体或邻近标签遮住
    wsum = d.sum()
    cx = float((d * xx).sum() / wsum) if wsum > 0 else -1
    cy = float((d * yy).sum() / wsum) if wsum > 0 else -1
    rec = dict(id=s['id'], changedPx=int(changed.sum()), nearPx=int(near.sum()), poolPx=int(pool.sum()), farPx=int(far.sum()), headOn=round(head_on, 1), headOff=round(head_off, 1),
               centroidDist=round(float(np.hypot(cx - px, cy - py)), 1), meanDiff=round(float(d.mean()), 2), headPxOff=head_px)
    # 判定：图钉自身有足够多的像素变化、图钉头明显变亮、变化重心在图钉附近、更远处无变化
    vis = 0 <= rec['headPxOff'] < 6           # 图钉头可见且位置正确
    bright = rec['headOn'] > rec['headOff'] + 12
    rec['pass'] = bool(rec['nearPx'] >= 1200 and rec['farPx'] <= max(30, rec['changedPx'] * 0.01) and rec['centroidDist'] < 90 and (vis and bright if rec['headPxOff'] >= 0 else True))
    rec['headVisible'] = bool(vis)
    if not rec['pass']:
        bad += 1
        print(f"  ✗ 发光差分 {s['id']}: {rec}")
    out['glow'].append(rec)
okg = sum(1 for g in out['glow'] if g.get('pass'))
if stops:
    offs = [g.get('headPxOff', -1) for g in out['glow']]
    vis = [g for g in out['glow'] if g.get('headVisible')]
    print(f"{'✓' if okg == len(out['glow']) else '✗'} 图钉自身发光（像素差分）：{okg}/{len(out['glow'])} 站通过；变化像素中位数 {int(np.median([g.get('changedPx', 0) for g in out['glow']]))}，图钉头亮度 开/关 中位数 {np.median([g.get('headOn', 0) for g in out['glow']]):.0f}/{np.median([g.get('headOff', 0) for g in out['glow']]):.0f}")
    print(f"  图钉头在关光画面中可见且位置正确（偏差 <6px）：{len(vis)}/{len(out['glow'])} 站；其余 {len(out['glow']) - len(vis)} 站图钉头被遮挡，仅核验图钉附近发光变化")
out['summary']['glow'] = f'{okg}/{len(out["glow"])}'

# ---- 2) 静止稳定性 ----
idle = os.path.join(D, 'idle')
if os.path.isdir(idle):
    fr = sorted(f for f in os.listdir(idle) if f.endswith('.png'))
    imgs = [L(os.path.join(idle, f)) for f in fr]
    fl = json.load(open(os.path.join(D, 'flicker.json'), encoding='utf-8'))
    px, py = fl['pin']['sx'], fl['pin']['sy']
    H, W = imgs[0].shape[:2]
    yy, xx = np.mgrid[0:H, 0:W]
    glow = np.hypot(xx - px, yy - py) <= 310  # 发光图钉及其照亮的地表
    panel = np.zeros((H, W), dtype=bool)
    panel[:, W - 420:] = True  # 侧栏
    panel[H - 86:, :] = True   # 底部导览条（进度指示按设计在走动）
    static = ~(glow | panel)
    where = np.argwhere(static)
    diffs = []
    for i in range(1, len(imgs)):
        d = np.abs(imgs[i] - imgs[i - 1]).sum(axis=2) / 3.0
        diffs.append((float(d[static].mean()), float((d[static] > 3).mean())))
    head = np.hypot(xx - px, yy - py) <= max(14, fl['pin'].get('rpx', 16) * 1.15)  # 图钉头与光晕中心（不含地面涟漪）
    lum = [float(im[head].mean()) for im in imgs]
    step = np.diff(lum)
    # 平滑呼吸：亮度应缓慢、单调地起伏（方向反转很少），而不是快速来回跳；按实际采样间隔换算变化率
    tt = np.array(fl.get('idleT') or [], dtype=np.float64)
    if len(tt) == len(lum):
        dt = np.diff(tt) / 1000.0
        rate = np.abs(step) / np.maximum(dt, 1e-3)
    else:
        rate = np.abs(step)
    rev = int((np.sign(step[1:]) * np.sign(step[:-1]) < 0).sum()) if len(step) > 1 else 0
    rng = max(lum) - min(lum)
    static_ok = max(d[0] for d in diffs) < 0.05 and max(d[1] for d in diffs) < 0.0005
    if not static_ok:  # 诊断：变化像素集中在哪里
        acc = np.zeros((H, W), dtype=np.float32)
        for i in range(1, len(imgs)):
            acc += np.abs(imgs[i] - imgs[i - 1]).sum(axis=2) / 3.0
        acc[~static] = 0
        ys, xs = np.unravel_index(np.argsort(acc.ravel())[-400:], acc.shape)
        print('   变化最集中的区域: x %d–%d, y %d–%d' % (xs.min(), xs.max(), ys.min(), ys.max()))
    smooth_ok = rev <= 4 and float(rate.max()) < 14.0 and rng < 16
    print(f"{'✓' if static_ok else '✗'} 静止画面稳定：发光区与侧栏之外，逐帧平均差 ≤ {max(d[0] for d in diffs):.4f}，变化像素占比 ≤ {max(d[1] for d in diffs) * 100:.4f}%（{len(fr)} 帧）")
    print(f"{'✓' if smooth_ok else '✗'} 发光为平滑呼吸而非频闪：亮度 {min(lum):.1f}–{max(lum):.1f}（幅度 {rng:.1f}），最大变化率 {rate.max():.1f}/秒，方向反转 {rev} 次")
    out['summary']['idle'] = dict(frames=len(fr), staticMaxMeanDiff=max(d[0] for d in diffs), staticMaxChangedFrac=max(d[1] for d in diffs), glowLum=[round(x, 1) for x in lum], maxRate=round(float(rate.max()), 2), reversals=rev, smooth=bool(smooth_ok), stable=bool(static_ok))
    if not (static_ok and smooth_ok):
        bad += 1

# ---- 3) 侧栏动画期间无空白帧 ----
col = os.path.join(D, 'collapse')
if os.path.isdir(col):
    fr = sorted(f for f in os.listdir(col) if f.endswith('.png'))
    lum = []
    for f in fr:
        im = L(os.path.join(col, f))
        H, W = im.shape[:2]
        reg = im[80:H - 120, 100:W - 440]  # 地图中部
        lum.append(float(reg.mean()))
    okc = max(lum) - min(lum) < 12 and min(lum) > 12
    print(f"{'✓' if okc else '✗'} 侧栏收起/展开动画期间地图区域亮度连续（{min(lum):.1f}–{max(lum):.1f}），无空白帧")
    out['summary']['collapse'] = dict(lum=[round(x, 1) for x in lum], ok=bool(okc))
    if not okc:
        bad += 1

json.dump(out, open(os.path.join(D, 'pixels.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
sys.exit(1 if bad else 0)
