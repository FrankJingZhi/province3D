#!/usr/bin/env python3
"""无法目视图片时，用“颜色字符画 + 区域统计”来检查截图的构图与内容。
用法: python3 tools/analyze_shot.py shots/x.png [--cols 64 --rows 30] [--crop x,y,w,h] [--zoom]
"""
import argparse, math
import numpy as np
from PIL import Image

PAL = [  # (名称, 字符, RGB)
    ('black', ' ', (6, 8, 12)), ('navy', '.', (14, 22, 38)), ('ink', ':', (24, 36, 58)), ('slate', '-', (52, 66, 90)),
    ('blue', 'b', (70, 120, 200)), ('sky', 's', (140, 190, 240)), ('teal', 't', (40, 120, 110)), ('aqua', 'a', (90, 210, 200)),
    ('green', 'g', (70, 110, 70)), ('olive', 'o', (120, 120, 70)), ('tan', 'n', (170, 150, 105)), ('gold', 'Y', (255, 197, 61)),
    ('red', 'R', (230, 70, 60)), ('crimson', 'r', (140, 30, 30)), ('white', 'W', (240, 244, 250)), ('gray', '=', (150, 158, 170)), ('dim', '+', (95, 105, 122)),
]
ap = argparse.ArgumentParser()
ap.add_argument('file'); ap.add_argument('--cols', type=int, default=64); ap.add_argument('--rows', type=int, default=30)
ap.add_argument('--crop', default=''); ap.add_argument('--legend', action='store_true')
a = ap.parse_args()
im = Image.open(a.file).convert('RGB')
if a.crop:
    x, y, w, h = map(int, a.crop.split(','))
    im = im.crop((x, y, x + w, y + h))
W, H = im.size
arr = np.asarray(im, dtype=np.float32)
lum = arr @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
print(f'{a.file}  {W}x{H}  亮度均值 {lum.mean():.1f}  标准差 {lum.std():.1f}  范围 {lum.min():.0f}-{lum.max():.0f}')
pal = np.array([p[2] for p in PAL], dtype=np.float32)
cw, ch = W / a.cols, H / a.rows
lines = []
for r in range(a.rows):
    row = ''
    for c in range(a.cols):
        blk = arr[int(r * ch):max(int(r * ch) + 1, int((r + 1) * ch)), int(c * cw):max(int(c * cw) + 1, int((c + 1) * cw))]
        m = blk.reshape(-1, 3).mean(axis=0)
        d = ((pal - m) ** 2).sum(axis=1)
        row += PAL[int(np.argmin(d))][1]
    lines.append(row)
print('\n'.join(lines))
if a.legend:
    print('图例: ' + '  '.join(f'{p[1]}={p[0]}' for p in PAL))
# 纯色块检测（大面积完全相同的像素 = 可能空白/加载失败）
uniq = len(np.unique((arr[::4, ::4].astype(np.uint32) << 8).sum(axis=-1)))
print(f'抽样唯一颜色数 {uniq}；近黑像素占比 {(lum < 10).mean() * 100:.1f}%；近白像素占比 {(lum > 235).mean() * 100:.1f}%')
