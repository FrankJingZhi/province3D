#!/usr/bin/env python3
"""下载 AWS Terrain Tiles（Terrarium 编码，公开数据）并拼接成高程矩阵。
用法: python3 tools/dem_fetch.py [--z 9]
输出: data/dem/z{z}_x{x0}-{x1}_y{y0}-{y1}.npy  (float32, 单位米；行=墨卡托像素，列=墨卡托像素)
数据源: https://registry.opendata.aws/terrain-tiles/ (Mapzen Terrain Tiles; SRTM/GMTED/ETOPO1 等)
"""
import argparse, concurrent.futures as cf, math, os, sys, time, urllib.request
import numpy as np
from PIL import Image
import io

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'data', 'dem')
os.makedirs(OUT, exist_ok=True)
UA = 'Henan3DGuide/1.0 (personal non-commercial 3D travel map; local build)'


def tile_xy(lon, lat, z):
    n = 2 ** z
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return x, y


def fetch(z, x, y):
    fp = os.path.join(OUT, f'{z}_{x}_{y}.png')
    if os.path.exists(fp) and os.path.getsize(fp) > 100:
        return fp
    url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
    for i in range(4):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            open(fp, 'wb').write(data)
            return fp
        except Exception as e:  # noqa
            err = e
            time.sleep(1.5 * (2 ** i))
    print('失败', z, x, y, err, file=sys.stderr)
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--z', type=int, default=9)
    ap.add_argument('--bbox', default='110.0,31.0,117.0,36.8')
    a = ap.parse_args()
    lon0, lat0, lon1, lat1 = map(float, a.bbox.split(','))
    z = a.z
    x0, y1 = tile_xy(lon0, lat0, z)
    x1, y0 = tile_xy(lon1, lat1, z)
    tiles = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    print(f'z={z} x={x0}..{x1} y={y0}..{y1} 共 {len(tiles)} 张', flush=True)
    with cf.ThreadPoolExecutor(4) as ex:
        fps = list(ex.map(lambda t: fetch(z, *t), tiles))
    if any(f is None for f in fps):
        sys.exit('有瓦片下载失败')
    H = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), dtype=np.float32)
    for (x, y), fp in zip(tiles, fps):
        a_ = np.asarray(Image.open(fp).convert('RGB'), dtype=np.float32)
        h = a_[..., 0] * 256.0 + a_[..., 1] + a_[..., 2] / 256.0 - 32768.0
        H[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = h
    out = os.path.join(OUT, f'z{z}_x{x0}-{x1}_y{y0}-{y1}.npy')
    np.save(out, H)
    print(f'已保存 {out}  形状 {H.shape}  高程范围 {H.min():.0f}–{H.max():.0f} m', flush=True)


if __name__ == '__main__':
    main()
