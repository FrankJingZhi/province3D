#!/usr/bin/env python3
"""地形与底图构建：DEM 重采样 → 高度图、省界掩膜、地貌晕渲底图（河流/湖泊/市界）、底板贴图、轮廓与注记坐标。
输出目录 build/terrain/  （height.png / mask.png / albedo.webp / base.webp / geo.json）
用法: python3 tools/build_terrain.py
"""
import json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'build', 'terrain')
os.makedirs(OUT, exist_ok=True)

# ---- 统一的投影与范围（JS 端使用 geo.json 中同样的参数）----
LON0, LAT0 = 113.5, 33.9
LON_MIN, LON_MAX, LAT_MIN, LAT_MAX = 110.0, 117.0, 31.0, 36.8
KX = 111.320 * math.cos(math.radians(LAT0))   # km / 经度
KY = 110.92                                   # km / 纬度
WORLD = 100.0                                 # 东西向世界单位
U = WORLD / ((LON_MAX - LON_MIN) * KX)        # 世界单位 / km
EXAG = 30.0                                   # 垂直夸张
BASE = 2.2                                    # 板块厚度（世界单位）

TEX = 4096
HM = 1024
MASK = 2048


def to_world(lon, lat):
    return ((lon - LON0) * KX * U, -(lat - LAT0) * KY * U)


def px(lon, lat, w, h):
    return ((lon - LON_MIN) / (LON_MAX - LON_MIN) * w, (LAT_MAX - lat) / (LAT_MAX - LAT_MIN) * h)


def resample_dem(z, x0, y0, w, h):
    H = np.load(os.path.join(ROOT, 'data', 'dem', f'z{z}_x{x0}-{x0 + 10}_y{y0}-{y0 + 10}.npy'))
    lon = LON_MIN + (np.arange(w) + 0.5) / w * (LON_MAX - LON_MIN)
    lat = LAT_MAX - (np.arange(h) + 0.5) / h * (LAT_MAX - LAT_MIN)
    n = 2 ** z * 256
    mx = (lon + 180.0) / 360.0 * n - x0 * 256
    my = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n - y0 * 256
    mx = np.clip(mx, 0, H.shape[1] - 1.001)
    my = np.clip(my, 0, H.shape[0] - 1.001)
    ix, iy = mx.astype(int), my.astype(int)
    fx, fy = (mx - ix)[None, :], (my - iy)[:, None]
    a, b = H[iy][:, ix], H[iy][:, ix + 1]
    c, d = H[iy + 1][:, ix], H[iy + 1][:, ix + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


RAMP = [  # (海拔 m, sRGB)
    (0, (30, 58, 52)), (60, (36, 70, 58)), (150, (47, 86, 64)), (350, (70, 105, 63)),
    (700, (107, 116, 68)), (1100, (138, 122, 74)), (1600, (160, 138, 98)), (2100, (185, 167, 140)), (2700, (210, 200, 182)),
]


def ramp(h):
    hs = np.array([r[0] for r in RAMP], dtype=np.float32)
    out = np.zeros(h.shape + (3,), dtype=np.float32)
    for c in range(3):
        out[..., c] = np.interp(h, hs, np.array([r[1][c] for r in RAMP], dtype=np.float32))
    return out


def hillshade(h, cell_m, zf=1.0, az=315.0, alt=45.0):
    gy, gx = np.gradient(h, cell_m)
    gx, gy = gx * zf, gy * zf
    az_r, alt_r = math.radians(az), math.radians(alt)
    lx, ly, lz = -math.sin(az_r) * math.cos(alt_r), math.cos(az_r) * math.cos(alt_r), math.sin(alt_r)
    # 图像行向下为南 → y 轴取反
    n = np.stack([-gx, gy, np.ones_like(h)], axis=-1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return np.clip((n[..., 0] * lx + n[..., 1] * ly + n[..., 2] * lz), 0, 1)


def value_noise(w, h, scale, seed):
    rng = np.random.default_rng(seed)
    gw, gh = max(2, w // scale + 2), max(2, h // scale + 2)
    g = rng.random((gh, gw)).astype(np.float32)
    im = Image.fromarray((g * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    return np.asarray(im, dtype=np.float32) / 255.0


def dp(points, tol):
    """Douglas-Peucker 折线简化（points: Nx2）"""
    pts = np.asarray(points, dtype=np.float64)
    keep = np.zeros(len(pts), dtype=bool)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        seg = pts[b] - pts[a]
        L = np.hypot(*seg)
        rel = pts[a + 1:b] - pts[a]
        d = np.abs(rel[:, 0] * seg[1] - rel[:, 1] * seg[0]) / (L if L > 0 else 1)
        i = int(np.argmax(d))
        if d[i] > tol:
            keep[a + 1 + i] = True
            stack += [(a, a + 1 + i), (a + 1 + i, b)]
    return pts[keep]


def rings_of(geom):
    return [geom['coordinates']] if geom['type'] == 'Polygon' else geom['coordinates']


def main():
    full = json.load(open(os.path.join(ROOT, 'data', 'geo', 'henan_full.json'), encoding='utf-8'))
    outline = json.load(open(os.path.join(ROOT, 'data', 'geo', 'henan_outline.json'), encoding='utf-8'))['features'][0]['geometry']
    prov = rings_of(outline)
    cities = [dict(name=f['properties']['name'], center=f['properties'].get('center'), centroid=f['properties'].get('centroid'), polys=rings_of(f['geometry'])) for f in full['features']]

    # ---------- DEM ----------
    print('重采样 DEM…', flush=True)
    H2 = resample_dem(9, 412, 199, 2048, 2048)
    H1 = resample_dem(9, 412, 199, HM, HM)
    hmin, hmax = float(H1.min()), float(H1.max())
    print(f'高程范围 {hmin:.0f}–{hmax:.0f} m；河南省内最高 {float(H2[600:1500, 200:1100].max()):.0f} m')
    HMAX = 2700.0
    Image.fromarray(np.clip(np.sqrt(np.clip(H1, 0, HMAX) / HMAX) * 255 + 0.5, 0, 255).astype(np.uint8)).save(os.path.join(OUT, 'height.png'), optimize=True)

    # ---------- 省界掩膜 ----------
    print('栅格化省界…', flush=True)
    m = Image.new('L', (MASK, MASK), 0)
    d = ImageDraw.Draw(m)
    for poly in prov:
        d.polygon([px(c[0], c[1], MASK, MASK) for c in poly[0]], fill=255)
        for hole in poly[1:]:
            d.polygon([px(c[0], c[1], MASK, MASK) for c in hole], fill=0)
    m = m.filter(ImageFilter.GaussianBlur(0.8))
    m.save(os.path.join(OUT, 'mask.png'), optimize=True)
    M = np.asarray(m, dtype=np.float32) / 255.0

    # ---------- 地貌晕渲 ----------
    print('计算晕渲与配色…', flush=True)
    cell = (LON_MAX - LON_MIN) * KX * 1000 / 2048
    fine = hillshade(H2, cell, zf=9.0)
    coarse = np.asarray(Image.fromarray(hillshade(H2[::4, ::4], cell * 4, zf=6.0)).resize((2048, 2048), Image.BICUBIC), dtype=np.float32)
    west = hillshade(H2, cell, zf=7.0, az=270.0, alt=40.0)
    shade = 0.50 * fine + 0.30 * coarse + 0.20 * west
    shade = 0.52 + 0.95 * shade                      # 约 0.52–1.47
    col = ramp(H2) * shade[..., None]
    n1 = value_noise(2048, 2048, 96, 7)[..., None]
    n2 = value_noise(2048, 2048, 28, 11)[..., None]
    col *= (0.94 + 0.10 * n1 + 0.04 * n2)
    col = np.clip(col, 0, 255)
    albedo = Image.fromarray(col.astype(np.uint8)).resize((TEX, TEX), Image.BICUBIC)

    # ---------- 矢量叠加：河流 / 湖泊 / 市界 / 省界 ----------
    print('绘制河流、湖泊、市界…', flush=True)
    water = json.load(open(os.path.join(ROOT, 'data', 'rivers', 'osm_water.json'), encoding='utf-8'))
    mk = Image.new('L', (TEX, TEX), 0)
    ImageDraw.Draw(mk).polygon([px(c[0], c[1], TEX, TEX) for c in prov[0][0]], fill=255)  # 最大外环
    for poly in prov[1:]:
        ImageDraw.Draw(mk).polygon([px(c[0], c[1], TEX, TEX) for c in poly[0]], fill=255)
    MK = np.asarray(mk, dtype=np.float32) / 255.0

    def draw_lines(dr, lines, fill, width):
        for ln in lines:
            pts = [px(c[0], c[1], TEX, TEX) for c in ln]
            if len(pts) > 1:
                dr.line(pts, fill=fill, width=width, joint='curve')

    riv = Image.new('RGBA', (TEX, TEX), (0, 0, 0, 0))
    dr = ImageDraw.Draw(riv)
    RIVER_W = {'黄河': 6, '淮河': 5, '沙河': 4, '颍河': 4, '沙颍河': 4, '洛河': 4, '伊河': 3, '沁河': 3, '卫河': 3, '白河': 3, '丹江': 3, '洪河': 3, '汝河': 3, '贾鲁河': 3, '涡河': 3, '漳河': 3, '淇河': 3, '唐河': 3, '北汝河': 3, '清水河': 3}
    rivers_out = []
    for w in water['waterways']:
        nm = w['name']
        if w['cls'] == 'river':
            width, fill = RIVER_W.get(nm, 2), ((240, 196, 92, 235) if nm == '黄河' else (96, 190, 236, 215))
        else:
            width, fill = 2, (96, 170, 215, 130)
        draw_lines(dr, w['lines'], fill, width)
        rivers_out.append(dict(name=nm, nameEn=w.get('nameEn', ''), cls=w['cls'], lines=w['lines']))
    lake = Image.new('RGBA', (TEX, TEX), (0, 0, 0, 0))
    dl = ImageDraw.Draw(lake)
    lakes_out = []
    for wt in water['waters']:
        if wt['areaKm2'] < 1.2:
            continue
        ring = wt['rings'][0]
        if not any(MK[int(min(TEX - 1, max(0, px(c[0], c[1], TEX, TEX)[1]))), int(min(TEX - 1, max(0, px(c[0], c[1], TEX, TEX)[0])))] > 0.5 for c in ring[::max(1, len(ring) // 12)]):
            continue
        dl.polygon([px(c[0], c[1], TEX, TEX) for c in ring], fill=(64, 150, 205, 235) if wt['cls'] != 'river' else (96, 190, 236, 225))
        lakes_out.append(dict(name=wt['name'], areaKm2=wt['areaKm2'], cls=wt['cls']))
    glow = riv.filter(ImageFilter.GaussianBlur(7))
    a = np.asarray(albedo, dtype=np.float32)
    for layer, k in ((glow, 0.55), (lake, 1.0), (riv, 1.0)):
        L = np.asarray(layer, dtype=np.float32)
        al = L[..., 3:4] / 255.0 * k * MK[..., None]
        a = a * (1 - al) + L[..., :3] * al
    # 市界
    cb = Image.new('RGBA', (TEX, TEX), (0, 0, 0, 0))
    dc = ImageDraw.Draw(cb)
    for c in cities:
        for poly in c['polys']:
            for ring in poly:
                pts = [px(p[0], p[1], TEX, TEX) for p in ring]
                if len(pts) > 1:
                    dc.line(pts, fill=(235, 245, 255, 70), width=2, joint='curve')
    L = np.asarray(cb, dtype=np.float32)
    al = L[..., 3:4] / 255.0 * MK[..., None]
    a = a * (1 - al) + L[..., :3] * al
    # 省内边缘轻微提亮（像一圈内发光），省界描边
    edge = np.asarray(Image.fromarray((MK * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(26)), dtype=np.float32) / 255.0
    rim = np.clip((MK - edge) * 2.2, 0, 1)
    a = a * (1 + 0.35 * rim[..., None]) + np.array([255, 226, 170], dtype=np.float32) * (0.10 * rim[..., None])
    pb = Image.new('RGBA', (TEX, TEX), (0, 0, 0, 0))
    dp_ = ImageDraw.Draw(pb)
    for poly in prov:
        pts = [px(c[0], c[1], TEX, TEX) for c in poly[0]]
        if len(pts) > 1:
            dp_.line(pts, fill=(255, 232, 178, 235), width=4, joint='curve')
    L = np.asarray(pb, dtype=np.float32)
    al = L[..., 3:4] / 255.0
    a = a * (1 - al) + L[..., :3] * al
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(os.path.join(OUT, 'albedo.webp'), 'WEBP', quality=74, method=6)

    # ---------- 底板（省外暗色地形）----------
    base = (col * 0.36 + np.array([10, 16, 30], dtype=np.float32) * 0.64)
    bimg = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8)).resize((1024, 1024), Image.BICUBIC)
    briv = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
    dbr = ImageDraw.Draw(briv)
    for w in water['waterways']:
        if w['cls'] != 'river':
            continue
        for ln in w['lines']:
            pts = [px(c[0], c[1], 1024, 1024) for c in ln]
            if len(pts) > 1:
                dbr.line(pts, fill=(70, 120, 160, 150) if w['name'] != '黄河' else (150, 130, 80, 170), width=1)
    bl = np.asarray(briv, dtype=np.float32)
    bb = np.asarray(bimg, dtype=np.float32)
    al = bl[..., 3:4] / 255.0
    bb = bb * (1 - al) + bl[..., :3] * al
    Image.fromarray(np.clip(bb, 0, 255).astype(np.uint8)).save(os.path.join(OUT, 'base.webp'), 'WEBP', quality=84, method=6)

    # ---------- 轮廓（世界坐标）与注记 ----------
    main_ring = max((p[0] for p in prov), key=len)
    ring = np.asarray(main_ring, dtype=np.float64)
    if np.allclose(ring[0], ring[-1]):
        # 闭合环：先在离起点最远处切成两段，再分别做 Douglas-Peucker
        k = int(np.argmax(np.hypot((ring[:, 0] - ring[0, 0]) * KX, (ring[:, 1] - ring[0, 1]) * KY)))
        tol = 0.30 / (KX * U)  # 约 0.3 世界单位 ≈ 2 km
        simp = np.vstack([dp(ring[:k + 1], tol)[:-1], dp(ring[k:], tol)])
        if np.allclose(simp[0], simp[-1]):
            simp = simp[:-1]  # 闭合环不重复首尾点（否则样条会出现零长度段）
    outline_world = [[round(float(to_world(p[0], p[1])[0]), 3), round(float(to_world(p[0], p[1])[1]), 3)] for p in simp]
    city_out = []
    for c in cities:
        lon, lat = c['center'] or c['centroid']
        x, z = to_world(lon, lat)
        city_out.append(dict(name=c['name'], x=round(x, 3), z=round(z, 3), lon=lon, lat=lat))
    # 河流注记：取省内最长线段中点
    def inside(lon, lat):
        x, y = px(lon, lat, MASK, MASK)
        return M[int(min(MASK - 1, max(0, y))), int(min(MASK - 1, max(0, x)))] > 0.5

    LABEL_RIVERS = ['黄河', '淮河', '沙河', '颍河', '洛河', '伊河', '沁河', '卫河', '白河', '丹江', '洪河', '汝河', '贾鲁河', '涡河', '漳河', '淇河', '唐河']
    river_labels = []
    for nm in LABEL_RIVERS:
        cands = [w for w in water['waterways'] if w['name'] == nm]
        best, bl_ = None, 0
        for w in cands:
            for ln in w['lines']:
                pts = [c for c in ln if inside(c[0], c[1])]
                L = sum(math.hypot((pts[i][0] - pts[i - 1][0]) * KX, (pts[i][1] - pts[i - 1][1]) * KY) for i in range(1, len(pts)))
                if L > bl_:
                    best, bl_ = pts, L
        if best and bl_ > 25:
            mid = best[len(best) // 2]
            x, z = to_world(mid[0], mid[1])
            river_labels.append(dict(name=nm, x=round(x, 3), z=round(z, 3), km=round(bl_)))
    geo = dict(
        proj=dict(lon0=LON0, lat0=LAT0, kx=KX, ky=KY, world=WORLD, u=U, exag=EXAG, base=BASE),
        bounds=dict(lonMin=LON_MIN, lonMax=LON_MAX, latMin=LAT_MIN, latMax=LAT_MAX),
        height=dict(size=HM, hmax=HMAX, hmin=round(hmin, 1), hmaxActual=round(hmax, 1)),
        outline=outline_world, outlineRings=[[ [round(float(to_world(p[0], p[1])[0]), 3), round(float(to_world(p[0], p[1])[1]), 3)] for p in poly[0]] for poly in prov],
        cities=city_out, riverLabels=river_labels,
        stats=dict(lakes=len(lakes_out), rivers=len(rivers_out)),
        attribution=dict(
            boundary='行政区划边界：阿里云 DataV.GeoAtlas（高德地图）',
            dem='地形高程：AWS Terrain Tiles（Mapzen / Terrarium，SRTM 等公开数据）',
            water='河流与水体：© OpenStreetMap contributors（ODbL），经 OpenFreeMap / OpenMapTiles 矢量瓦片',
        ),
    )
    json.dump(geo, open(os.path.join(OUT, 'geo.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    for f in ('height.png', 'mask.png', 'albedo.webp', 'base.webp', 'geo.json'):
        print(f'  {f:12s} {os.path.getsize(os.path.join(OUT, f)) / 1024:.0f} KB')
    print(f'轮廓点 {len(outline_world)}；城市 {len(city_out)}；河流注记 {len(river_labels)}；湖泊 {len(lakes_out)}')
    # 文本预览：省界掩膜 + 高程（自检方向）
    print('\n省界掩膜预览（北↑）:')
    for r in range(0, 24):
        print('  ' + ''.join('#' if M[int((r + 0.5) / 24 * MASK), int((c + 0.5) / 60 * MASK)] > 0.5 else '.' for c in range(60)))


if __name__ == '__main__':
    main()
