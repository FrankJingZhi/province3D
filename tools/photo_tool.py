#!/usr/bin/env python3
"""照片工具：
  sheet  <候选目录> <输出.jpg> [--cols 4] [--w 400]   把候选缩略图拼成带编号的联系表，供人工核对
  pick   --id <景点id> --ids <pageid,pageid,...> [--captions "图注1,图注2"] [--hero <pageid>]
         按编号下载高清图、缩放压缩到 data/photos/，并写出 data/attractions/<id>.photos.json（含作者/许可/来源页）
"""
import argparse, json, os, re, sys, time, urllib.parse, urllib.request, io

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
UA = 'Henan3DGuide/1.0 (personal non-commercial 3D travel map; local build)'
BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'


def http(url, binary=False, ua=UA, timeout=60, retries=3):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': ua, 'Accept-Language': 'zh-CN,zh;q=0.9'})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = r.read()
                return data if binary else data.decode('utf-8', 'ignore')
        except Exception as e:  # noqa
            last = e
            time.sleep(1.2 * (2 ** i))
    raise last


def strip_html(s=''):
    s = re.sub(r'<[^>]+>', '', s or '')
    return re.sub(r'\s+', ' ', s).strip()


def cmd_sheet(a):
    from PIL import Image, ImageDraw, ImageFont
    d = a.dir
    files = sorted([f for f in os.listdir(d) if f.lower().endswith(('.jpg', '.jpeg', '.png', '.webp')) and not f.startswith('sheet')])
    if not files:
        print('候选目录为空')
        return
    cols, cw = a.cols, a.w
    ch = int(cw * 0.68)
    pad, lab = 6, 26
    rows = (len(files) + cols - 1) // cols
    W = cols * (cw + pad) + pad
    H = rows * (ch + lab + pad) + pad
    sheet = Image.new('RGB', (W, H), (24, 26, 32))
    dr = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.load_default(size=20)
    except Exception:
        font = ImageFont.load_default()
    for i, f in enumerate(files):
        try:
            im = Image.open(os.path.join(d, f)).convert('RGB')
        except Exception:
            continue
        im.thumbnail((cw, ch))
        x = pad + (i % cols) * (cw + pad)
        y = pad + (i // cols) * (ch + lab + pad)
        sheet.paste(im, (x + (cw - im.width) // 2, y + lab + (ch - im.height) // 2))
        name = os.path.splitext(f)[0]
        label = f'{i+1:02d} · {name}'
        dr.text((x + 2, y + 2), label, fill=(255, 214, 102), font=font)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    sheet.save(a.out, 'JPEG', quality=82)
    print(f'联系表已生成: {a.out}  ({len(files)} 张, {W}x{H})')
    print('编号对应文件: ' + ', '.join(f'{i+1:02d}={f}' for i, f in enumerate(files)))


def commons_info(pageids):
    ids = '|'.join(str(p) for p in pageids)
    u = ('https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&pageids=' + ids +
         '&prop=imageinfo%7Ccoordinates&iiprop=url%7Csize%7Cextmetadata%7Cmime&iiurlwidth=1280')
    j = json.loads(http(u))
    out = {}
    for p in j.get('query', {}).get('pages', []):
        ii = (p.get('imageinfo') or [{}])[0]
        em = ii.get('extmetadata', {})
        g = lambda k: (em.get(k) or {}).get('value', '')  # noqa
        out[str(p['pageid'])] = dict(
            title=p.get('title', '').replace('File:', ''),
            width=ii.get('width'), height=ii.get('height'),
            author=strip_html(g('Artist')) or strip_html(g('Credit')),
            license=strip_html(g('LicenseShortName')) or strip_html(g('License')),
            licenseUrl=g('LicenseUrl'),
            desc=strip_html(g('ImageDescription'))[:200],
            date=strip_html(g('DateTimeOriginal'))[:20],
            sourceUrl=ii.get('descriptionurl') or ('https://commons.wikimedia.org/wiki/' + urllib.parse.quote(p.get('title', ''))),
            imgUrl=ii.get('thumburl') or ii.get('url'),
            originalUrl=ii.get('url'),
            provider='Wikimedia Commons',
            lat=(p.get('coordinates') or [{}])[0].get('lat'),
            lon=(p.get('coordinates') or [{}])[0].get('lon'),
        )
    return out


def openverse_info(oid):
    j = json.loads(http('https://api.openverse.org/v1/images/' + oid + '/'))
    return dict(
        title=j.get('title', ''),
        width=j.get('width'), height=j.get('height'),
        author=j.get('creator', ''),
        license=f"CC {str(j.get('license','')).upper()} {j.get('license_version','')}".strip(),
        licenseUrl=j.get('license_url', ''),
        desc=', '.join(t.get('name', '') for t in (j.get('tags') or [])[:8]),
        date='',
        sourceUrl=j.get('foreign_landing_url', ''),
        imgUrl=j.get('url', ''),
        originalUrl=j.get('url', ''),
        provider='Openverse / ' + str(j.get('source', '')),
        lat=None, lon=None,
    )


def cmd_pick(a):
    from PIL import Image
    ids = [s.strip() for s in a.ids.split(',') if s.strip()]
    caps = [s.strip() for s in (a.captions or '').split('|') if s.strip()]
    cm_ids = [i for i in ids if not i.startswith('ov:')]
    info = commons_info(cm_ids) if cm_ids else {}
    for i in ids:
        if i.startswith('ov:'):
            try:
                info[i] = openverse_info(i[3:])
            except Exception as e:  # noqa
                print('Openverse 信息获取失败', i, e)
    hero = a.hero or ids[0]
    order = [hero] + [i for i in ids if i != hero]
    outdir = os.path.join(ROOT, 'data', 'photos')
    os.makedirs(outdir, exist_ok=True)
    photos = []
    for n, pid in enumerate(order, 1):
        m = info.get(pid)
        if not m:
            print('未找到候选信息:', pid)
            continue
        url = m['imgUrl']
        try:
            raw = http(url, binary=True, ua=BROWSER_UA)
        except Exception as e:  # noqa
            print('下载失败', pid, url, e)
            continue
        im = Image.open(io.BytesIO(raw)).convert('RGB')
        maxw = 1040 if n == 1 else 760
        if im.width > maxw:
            im = im.resize((maxw, round(im.height * maxw / im.width)), Image.LANCZOS)
        fn = f'{a.id}_{n}.jpg'
        im.save(os.path.join(outdir, fn), 'JPEG', quality=80 if n == 1 else 78, optimize=True, progressive=True)
        cap = caps[n - 1] if n - 1 < len(caps) else (m['desc'][:40] or m['title'][:40])
        photos.append(dict(
            file=f'data/photos/{fn}', caption=cap, author=m['author'] or '未署名',
            license=m['license'], licenseUrl=m['licenseUrl'], sourceUrl=m['sourceUrl'],
            source=m['provider'], title=m['title'], date=m['date'],
            width=im.width, height=im.height, geo=[m['lat'], m['lon']] if m['lat'] else None,
        ))
        print(f'已保存 {fn}  {im.width}x{im.height}  {m["license"]}  {m["author"][:30]}  {m["sourceUrl"]}')
    if not photos:
        sys.exit('没有成功保存任何照片')
    adir = os.path.join(ROOT, 'data', 'attractions')
    os.makedirs(adir, exist_ok=True)
    with open(os.path.join(adir, a.id + '.photos.json'), 'w', encoding='utf-8') as f:
        json.dump(photos, f, ensure_ascii=False, indent=1)
    print(f'已写入 data/attractions/{a.id}.photos.json（{len(photos)} 张）')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('sheet')
    s.add_argument('dir'); s.add_argument('out')
    s.add_argument('--cols', type=int, default=4); s.add_argument('--w', type=int, default=400)
    s.set_defaults(fn=cmd_sheet)
    p = sub.add_parser('pick')
    p.add_argument('--id', required=True); p.add_argument('--ids', required=True)
    p.add_argument('--captions', default=''); p.add_argument('--hero', default='')
    p.set_defaults(fn=cmd_pick)
    a = ap.parse_args()
    a.fn(a)
