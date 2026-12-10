#!/usr/bin/env python3
"""把最终收录的照片统一转成 WebP（主图 780px、附图 500px、列表缩略图 160px），输出 build/photos/ 与 index.json。
只处理 build/attractions.json 里被收录、且未被标记剔除的照片（key = data/photos/<key>.jpg）。
用法: python3 tools/encode_photos.py
"""
import json, os
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'build', 'photos')
os.makedirs(OUT, exist_ok=True)
for f in os.listdir(OUT):
    if f.endswith('.webp'):
        os.remove(os.path.join(OUT, f))
items = json.load(open(os.path.join(ROOT, 'build', 'attractions.json'), encoding='utf-8'))
photos, thumbs = {}, {}
total = 0
for a in items:
    for i, p in enumerate(a['photos']):
        src = os.path.join(ROOT, 'data', 'photos', p['key'] + '.jpg')
        if not os.path.exists(src):
            print('  缺文件', src)
            continue
        try:
            im = Image.open(src).convert('RGB')
        except Exception as e:  # noqa
            print('  跳过', src, e)
            continue
        wmax, q = (780, 74) if i == 0 else (500, 70)
        if im.width > wmax:
            im = im.resize((wmax, round(im.height * wmax / im.width)), Image.LANCZOS)
        fn = p['key'] + '.webp'
        im.save(os.path.join(OUT, fn), 'WEBP', quality=q, method=6)
        photos[p['key']] = fn
        total += os.path.getsize(os.path.join(OUT, fn))
        if i == 0:
            t = im.copy()
            t.thumbnail((160, 160), Image.LANCZOS)
            t.save(os.path.join(OUT, a['id'] + '_t.webp'), 'WEBP', quality=68, method=6)
            thumbs[a['id']] = a['id'] + '_t.webp'
json.dump(dict(photos=photos, thumbs=thumbs), open(os.path.join(OUT, 'index.json'), 'w'), indent=1)
print(f'照片 {len(photos)} 张，缩略图 {len(thumbs)} 张，合计 {total / 1024:.0f} KB → build/photos/')
