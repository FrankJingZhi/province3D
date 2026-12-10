#!/usr/bin/env python3
"""为清单中的每个景点自动遴选“与地点吻合”的实拍照片（Wikimedia Commons 为主，Openverse 兜底）。

无法目视图片时，用多重证据判断“照片拍的就是这个景点”：
  1) 文件位于该景点的 Commons 分类（主分类 / 相关子分类）——人工维护的分类是最强证据
  2) 维基百科条目的主图、维基数据条目的 P18 主图、结构化数据 depicts 该条目
  3) 文件自带地理标签，且距景点坐标很近
  4) 标题/描述命中景点中英文名或标志性看点关键词
并排除地图/示意图/标志/绘画等非实拍；封面还按“建筑/山水/全景优先，人物特写/展品/室内物件靠后”排序，
最后用图像统计（边缘密度、色熵、平坦块占比）做“像不像照片”的校验。

配额策略（Wikimedia 匿名 API 约 10 次/分钟）：分类成员、分类检索、全文检索、英文维基主图都走网页 HTML，
API 只用于批量取文件元数据（titles= 一次 40 个）与必要时的 depicts 检索。

用法: python3 tools/photo_rank.py [--ids a,b] [--force]
输出: data/photos/<id>_{1,2,3}.jpg, data/attractions/<id>.photos.json, data/photos/report.json
"""
import argparse, hashlib, io, json, math, os, re, sys, time, urllib.error, urllib.parse, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
CACHE = os.path.join(ROOT, 'data', 'cache')
RES = os.path.join(ROOT, 'data', 'attractions', 'research')
UA = 'Henan3DGuide/1.0 (personal non-commercial 3D travel map; local build)'
API_GAP = 6.2      # 两次 Wikimedia API 请求之间的最小间隔（秒），确保 ≤10 次/分钟
DL_GAP = 0.35      # 网页/图片下载间隔
os.makedirs(CACHE, exist_ok=True)
os.makedirs(os.path.join(ROOT, 'data', 'photos'), exist_ok=True)
os.makedirs(os.path.join(ROOT, 'data', 'attractions'), exist_ok=True)

_t = {'api': 0.0, 'dl': 0.0}


def _wait(kind, gap):
    dt = time.time() - _t[kind]
    if dt < gap:
        time.sleep(gap - dt)
    _t[kind] = time.time()


def http(url, binary=False, ua=UA, timeout=60, retries=5, kind='api'):
    cp = os.path.join(CACHE, hashlib.sha1((url + '|' + ua).encode()).hexdigest() + ('.bin' if binary else '.json'))
    if os.path.exists(cp):
        try:
            if binary:
                return open(cp, 'rb').read()
            return json.load(open(cp, encoding='utf-8'))['b']
        except Exception:
            pass
    last = None
    for i in range(retries):
        try:
            _wait(kind, DL_GAP if kind == 'dl' else API_GAP)
            req = urllib.request.Request(url, headers={'User-Agent': ua, 'Accept-Language': 'zh-CN,zh;q=0.9'})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = r.read()
            if binary:
                open(cp, 'wb').write(data)
                return data
            txt = data.decode('utf-8', 'ignore')
            json.dump({'t': time.time(), 'b': txt}, open(cp, 'w', encoding='utf-8'), default=float)
            return txt
        except urllib.error.HTTPError as e:  # noqa
            last = e
            if e.code == 429:
                ra = e.headers.get('Retry-After')
                time.sleep(min(60, int(ra) if ra and ra.isdigit() else 20) + 1)
                continue
            if 400 <= e.code < 500:
                break
            time.sleep(2 * (2 ** i))
        except Exception as e:  # noqa
            last = e
            time.sleep(2 * (2 ** i))
    print('  ! 请求失败', url[:120], last, file=sys.stderr)
    return None


def api(host, params):
    params = dict(params)
    params.setdefault('format', 'json')
    params.setdefault('formatversion', '2')
    txt = http(f'https://{host}/w/api.php?' + urllib.parse.urlencode(params))
    try:
        return json.loads(txt) if txt else {}
    except Exception:
        return {}


def strip_html(s=''):
    s = re.sub(r'<[^>]+>', '', s or '')
    for a, b in (('&amp;', '&'), ('&nbsp;', ' '), ('&quot;', '"'), ('&#39;', "'")):
        s = s.replace(a, b)
    return re.sub(r'\s+', ' ', s).strip()


def haversine(a, b, c, d):
    R = 6371.0
    p1, p2 = math.radians(a), math.radians(c)
    dl = math.radians(d - b)
    x = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(x))


BAD_STRONG = re.compile(r'(?i)(\bmaps?\b|\bplans?\b|\bdiagrams?\b|\bschematics?\b|\blogos?\b|flag of|coat of arms|seal of|\bstamps?\b|\bcharts?\b|\bgraphs?\b|\bicons?\b|\bscreenshots?\b|\bblueprints?\b|导览图|平面图|示意图|地图|标志|徽标|印章|邮票|图章|图表|截图|效果图)')
BAD_WEAK = re.compile(r'(?i)(\bpaintings?\b|\bdrawings?\b|\bengravings?\b|\bsketches?\b|\bmodels?\b|\bpostcards?\b|\btickets?\b|\bposters?\b|manuscript|calligraphy|rubbing|画|绘|模型|明信片|门票|海报|拓片|碑帖)')
SCENIC_POS = re.compile(r'(?i)(\bbuildings?\b|\bexterior\b|main building|外观|建筑|\bpanoram\w*\b|\boverview\b|\baerial\b|view of|\bskyline\b|\blandscape\b|\bscenery\b|\bgate\b|\bentrance\b|\bfacade\b|façade|\bhall\b|\btemple\b|\bpagoda\b|\btower\b|\bpavilion\b|\bcourtyard\b|\bsquare\b|\bbridge\b|\bcorridor\b|\bwall\b|\bcity\b|old town|\bancient\b|\bvillage\b|\bmountain\b|\bpeak\b|\bsummit\b|\bcliff\b|\bcanyon\b|\bvalley\b|\bgorge\b|\bwaterfall\b|\blake\b|\briver\b|\bcave\b|\bgrotto\b|\bstatue\b|\bbuddha\b|\bforest\b|\bsunrise\b|\bsunset\b|\bnight\b|\bsnow\b|\bautumn\b|全景|山门|大门|正殿|大殿|塔|寺|庙|湖|瀑布|石窟|大佛|景区|风景|夜景|牌坊|古城|城墙)')
# 人物特写、展品、室内物件、训练表演等：标题命中任何词，或描述命中“硬词”，都不适合当封面
NEG_TITLE = re.compile(r'(?i)(\bshoes?\b|\bmuseum\b|\bexhibit\w*\b|\bartifact\b|\brelic\b|\bportrait\b|\bpainting\b|\bclass\b|\bboxing\b|\bmartial\b|kung fu|\btraining\b|\bperformance\b|\bmonk\b|\bpeople\b|\bperson\b|\bgroup\b|\bstudent\b|\bsifu\b|\bshifu\b|\bmaster\b|\bcombat\b|\bfight\b|\bbook\b|\bbible\b|\btext\b|\bsign\b|\bplaque\b|\bstele\b|\bticket\b|\bmenu\b|\bfood\b|\bdish\b|\bhotel\b|\broom\b|\bbed\b|\btoilet\b|\bbus\b|\bcar\b|\btrain\b|\bplane\b|\bmodel\b|\bdiagram\b|\binterior\b|\bindoor\b|\bshop\b|\bstore\b|\brestaurant\b|\bconference\b|\bmeeting\b|\bceremony\b|\baward\b|\bspeech\b|\bconcert\b|\bmascots?\b|\bfuwa\b|\bolympic\b|\bcapsule\b|\bspacecraft\b|\brocket\b|\bsatellite\b|\bshenzhou\b|\bspace\b|\binside\b|\bceiling\b|\blobby\b|证件|门票|菜单|菜品|酒店|房间|展厅|文物|训练|表演|合影|会议|讲座|证书|鞋|书|碑|匾|模型|内饰|太空|航天|返回舱|飞船|大厅)')
NEG_DESC = re.compile(r'(?i)(\bshoes?\b|\bexhibit\w*\b|\bartifact\b|\brelic\b|\bportrait\b|\bpainting\b|\bdrawing\b|\bengraving\b|\bmodels?\b|\bdiagram\b|\binterior\b|\bindoor\b|\bceiling\b|\blobby\b|展厅|大厅|文物|鞋|模型|内饰|太空|航天|返回舱|飞船)')


def fuzzy_en_hit(en_name, text):
    """英文名与文本的宽松匹配：名称词（≥6 字符）互为前缀即算命中，如 Yingtianmen ↔ “Yingtian Gate”"""
    toks = [t for t in re.split(r'[^a-z0-9]+', (en_name or '').lower()) if len(t) >= 4]
    words = set(re.split(r'[^a-z0-9]+', text))
    for t in toks:
        if len(t) >= 6 and any(w.startswith(t[:6]) and len(w) >= 6 for w in words):
            return True
    return sum(1 for t in toks if t in words) >= 2


OTHER_PLACES_ZH = ['神农架', '北京', '上海', '广州', '深圳', '西安', '南京', '杭州', '成都', '武汉', '重庆', '天津', '苏州', '长沙', '青岛', '厦门', '昆明', '贵阳', '兰州', '银川', '西宁', '乌鲁木齐', '拉萨', '呼和浩特', '哈尔滨', '长春', '沈阳', '济南', '合肥', '南昌', '福州', '太原', '石家庄', '台北', '香港', '澳门', '日本', '韩国', '越南', '泰国', '新加坡', '马来西亚', '陕西', '山西', '湖北', '安徽', '山东', '河北', '江苏', '浙江', '广东', '四川', '湖南', '福建', '江西', '甘肃', '青海', '辽宁', '吉林', '黑龙江', '内蒙古', '广西', '云南', '贵州', '海南', '宁夏', '新疆', '西藏']
OTHER_PLACES_EN = r'(shennongjia|beijing|shanghai|guangzhou|shenzhen|xi.an|nanjing|hangzhou|chengdu|wuhan|chongqing|tianjin|suzhou|changsha|qingdao|xiamen|kunming|guiyang|lanzhou|yinchuan|xining|urumqi|lhasa|hohhot|harbin|changchun|shenyang|jinan|hefei|nanchang|fuzhou|taiyuan|shijiazhuang|taipei|hong kong|macau|japan|korea|vietnam|thailand|singapore|malaysia|shaanxi|shanxi|hubei|anhui|shandong|hebei|jiangsu|zhejiang|guangdong|sichuan|hunan|fujian|jiangxi|gansu|qinghai|liaoning|jilin|heilongjiang|inner mongolia|guangxi|yunnan|guizhou|hainan|ningxia|xinjiang|tibet)'
HENAN_CITIES = {'郑州市': 'zhengzhou', '开封市': 'kaifeng', '洛阳市': 'luoyang', '平顶山市': 'pingdingshan', '安阳市': 'anyang', '鹤壁市': 'hebi', '新乡市': 'xinxiang', '焦作市': 'jiaozuo', '濮阳市': 'puyang', '许昌市': 'xuchang', '漯河市': 'luohe', '三门峡市': 'sanmenxia', '南阳市': 'nanyang', '商丘市': 'shangqiu', '信阳市': 'xinyang', '周口市': 'zhoukou', '驻马店市': 'zhumadian', '济源市': 'jiyuan'}
OTHER_PLACES_EN_RE = re.compile(r'\b(' + OTHER_PLACES_EN + r')\b')


def wrong_place(a, text):
    """文本只提到别处（外省/外国/省内其他地市）而完全没提河南或该市/该县 → 判定为同名异地"""
    county = a.get('county') or ''
    own = [a['city'], a['city'][:-1], HENAN_CITIES.get(a['city'], ''), county, county[:-1], 'henan', '河南']
    if any(o and o in text for o in own):
        return False
    if any(p in text for p in OTHER_PLACES_ZH if p not in own):
        return True
    if OTHER_PLACES_EN_RE.search(text):
        return True
    for c, e in HENAN_CITIES.items():
        if c != a['city'] and (c in text or c[:-1] in text or re.search(r'\b' + e + r'\b', text)):
            return True
    return False


def lic_norm(label):
    s = (label or '').strip()
    low = s.lower()
    m = re.search(r'(by-sa|by-nc-sa|by-nc-nd|by-nc|by-nd|by)\s*([\d.]+)', low)
    if m:
        k, v = m.group(1), m.group(2)
        return f'CC {k.upper()} {v}', f'https://creativecommons.org/licenses/{k}/{v}/'
    if 'cc0' in low or 'cc-zero' in low or 'zero' in low:
        return 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/'
    if 'public domain' in low or low.startswith('pd'):
        return 'Public domain', ''
    return s, ''


def commons_urls(title, width=None):
    """由文件名（不含 File:）计算 Commons 原图/标准缩略图地址（只使用允许的标准尺寸 500/960/1280）"""
    name = title.replace(' ', '_')
    h = hashlib.md5(name.encode('utf-8')).hexdigest()
    q = urllib.parse.quote(name)
    base = f'https://upload.wikimedia.org/wikipedia/commons/{h[0]}/{h[0:2]}/{q}'
    if width:
        width = 500 if width <= 500 else 960 if width <= 960 else 1280
        return base, f'https://upload.wikimedia.org/wikipedia/commons/thumb/{h[0]}/{h[0:2]}/{q}/{width}px-{q}'
    return base, base


def parse_page(p):
    ii = (p.get('imageinfo') or [{}])[0]
    if not ii:
        return None
    em = ii.get('extmetadata', {})
    g = lambda k: (em.get(k) or {}).get('value', '')  # noqa
    exif = {}
    for m in ii.get('metadata') or []:
        if m.get('name') in ('Make', 'Model'):
            exif[m['name']] = strip_html(str(m.get('value', '')))[:40]
    c = (p.get('coordinates') or [{}])[0]
    return {
        'title': (p.get('title') or '').replace('File:', ''),
        'w': ii.get('width') or 0, 'h': ii.get('height') or 0, 'mime': ii.get('mime') or '',
        'lic': strip_html(g('LicenseShortName')) or strip_html(g('License')), 'licurl': g('LicenseUrl'),
        'artist': strip_html(g('Artist')) or strip_html(g('Credit')),
        'desc': strip_html(g('ImageDescription'))[:240], 'date': strip_html(g('DateTimeOriginal'))[:12],
        'lat': c.get('lat'), 'lon': c.get('lon'),
        'cats': [x.get('title', '').replace('Category:', '') for x in (p.get('categories') or [])],
        'exif': exif, 'page': ii.get('descriptionurl') or '',
    }


def api_props():
    return {
        'action': 'query', 'prop': 'imageinfo|categories|coordinates',
        'iiprop': 'url|size|mime|extmetadata|metadata', 'iiurlwidth': '1280',
        'iiextmetadatafilter': 'LicenseShortName|LicenseUrl|Artist|Credit|ImageDescription|DateTimeOriginal',
        'cllimit': '500',
    }


def gen_query(gen):
    j = api('commons.wikimedia.org', dict(api_props(), **gen))
    return [x for x in (parse_page(p) for p in j.get('query', {}).get('pages', []) or []) if x]


def titles_query(titles):
    out = []
    for i in range(0, len(titles), 40):
        j = api('commons.wikimedia.org', dict(api_props(), titles='|'.join(titles[i:i + 40])))
        out += [x for x in (parse_page(p) for p in j.get('query', {}).get('pages', []) or []) if x]
    return out


def cat_html(cat):
    """读取 Commons 分类页 HTML，返回 (文件标题, 子分类, 父分类)。不走 API。"""
    if not cat.startswith('Category:'):
        cat = 'Category:' + cat
    txt = http('https://commons.wikimedia.org/wiki/' + urllib.parse.quote(cat.replace(' ', '_')), kind='dl')
    if not txt:
        return [], [], []
    files, subs, parents = [], [], []
    i = txt.find('id="mw-subcategories"')
    j = txt.find('id="mw-category-media"')
    if i >= 0:
        end = j if j > i else txt.find('id="mw-pages"', i)
        seg = txt[i:end if end > i else i + 60000]
        subs = [urllib.parse.unquote(x).replace('_', ' ') for x in re.findall(r'href="/wiki/Category:([^"#]+)"', seg)]
    if j >= 0:
        seg = txt[j:]
        files = [urllib.parse.unquote(x).replace('_', ' ') for x in re.findall(r'href="/wiki/File:([^"#]+)"', seg)]
    k = txt.find('id="mw-normal-catlinks"')
    if k >= 0:
        parents = [urllib.parse.unquote(x).replace('_', ' ') for x in re.findall(r'href="/wiki/Category:([^"#]+)"', txt[k:k + 30000])]
    return list(dict.fromkeys(files)), list(dict.fromkeys(subs)), list(dict.fromkeys(parents))


def _search_html(q, ns):
    """Special:Search 的 HTML 结果（不占 API 配额）。ns=14 分类，ns=6 文件"""
    url = 'https://commons.wikimedia.org/w/index.php?' + urllib.parse.urlencode({'search': q, 'title': 'Special:Search', 'ns': str(ns), 'limit': '30'})
    txt = http(url, kind='dl')
    if not txt:
        return []
    i = txt.find('mw-search-results')
    seg = txt[i:i + 400000] if i >= 0 else ''
    pat = r'href="/wiki/Category:([^"#]+)"' if ns == 14 else r'href="/wiki/File:([^"#]+)"'
    return list(dict.fromkeys(urllib.parse.unquote(x).replace('_', ' ') for x in re.findall(pat, seg)))


def wiki_lead(lang, title):
    """维基百科条目页 og:image（条目主图）的文件名；条目不存在时返回 None"""
    if not title:
        return None
    txt = http(f'https://{lang}.wikipedia.org/wiki/' + urllib.parse.quote(title.replace(' ', '_')), kind='dl')
    m = re.search(r'<meta property="og:image" content="([^"]+)"', txt or '')
    if not m:
        return None
    m2 = re.search(r'/commons/(?:thumb/)?[0-9a-f]/[0-9a-f]{2}/([^/?#]+)', m.group(1))
    return urllib.parse.unquote(m2.group(1)) if m2 else None


def find_category(a):
    """没有维基数据分类时，用分类检索找一个名称吻合、且属于河南/该市的分类"""
    best = None
    for q in [a['name'].split('·')[0], a['en']] + list(a.get('searchTerms') or []):
        for nm in _search_html(q, 14)[:6]:
            if BAD_STRONG.search(nm):
                continue
            _, _, parents = cat_html(nm)
            txt = (nm + ' ' + ' '.join(parents)).lower()
            sc = 0
            if a['name'].split('·')[0] in nm or a['en'].lower() in nm.lower():
                sc += 4
            if any(k in txt for k in ('henan', '河南', a['city'][:2], a['county'][:2] if a['county'] else 'zz')):
                sc += 2
            if sc >= 6 and (best is None or sc > best[0]):
                best = (sc, nm)
        if best:
            break
    return 'Category:' + best[1] if best else None


def photo_metrics(buf):
    """返回 (像照片的程度 0-1, 细节)。地图/示意图/标志会有大面积纯色块、边缘稀疏。"""
    import numpy as np
    from PIL import Image
    im = Image.open(io.BytesIO(buf)).convert('RGB')
    im.thumbnail((320, 320))
    a = np.asarray(im, dtype=np.float32)
    g = a @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    gx = np.abs(np.diff(g, axis=1)).mean() / 255.0
    gy = np.abs(np.diff(g, axis=0)).mean() / 255.0
    edge = float((gx + gy) / 2)
    hh, ww = (g.shape[0] // 8) * 8, (g.shape[1] // 8) * 8
    blocks = g[:hh, :ww].reshape(hh // 8, 8, ww // 8, 8).transpose(0, 2, 1, 3).reshape(-1, 64)
    flat = float((blocks.std(axis=1) < 1.5).mean())
    q = (a // 64).astype(np.int32)
    idx = q[..., 0] * 16 + q[..., 1] * 4 + q[..., 2]
    hist = np.bincount(idx.ravel(), minlength=64).astype(np.float64)
    hist /= hist.sum()
    ent = float(-(hist[hist > 0] * np.log2(hist[hist > 0])).sum())
    bright = float(g.mean())
    white = float((g > 240).mean())
    like = 0.40 * min(edge / 0.05, 1.0) + 0.40 * (1 - flat) + 0.20 * min(ent / 4.2, 1.0)
    if bright < 28 or bright > 232 or white > 0.55:
        like *= 0.3
    return max(0.0, min(1.0, float(like))), dict(edge=round(edge, 4), flat=round(flat, 3), entropy=round(ent, 2), bright=round(bright, 1))


def score(a, it, ent):
    ev = {}
    s = 0.0
    if it['depth'] is not None:
        if it['depth'] == 0:
            s += 40
        else:
            sub = (it['subcat'] or '').lower()
            rel = any(k.lower() in sub for k in [a['name'].split('·')[0], a['en']] + [x for x in a.get('keywords', '').split() if len(x) >= 2])
            it['subcatRel'] = rel
            s += 30 if rel else 10
        ev['category'] = f"{it['subcat']} (depth {it['depth']})"
    if it['p18']:
        s += 30
        ev['wikidataImage'] = True
    if it['depicts']:
        s += 35
        ev['depicts'] = ent['qid'] if ent else True
    if it['used']:
        s += 22
        ev['usedOn'] = '维基百科条目主图' if it.get('source') == 'lead' else ((ent or {}).get('zh') or True)
    if it['lat'] is not None:
        g = haversine(a['lat'], a['lon'], it['lat'], it['lon'])
        it['geo_km'] = g
        s += 30 if g < 0.5 else 26 if g < 1.5 else 20 if g < 3 else 12 if g < 6 else 6 if g < 10 else 0
        if g < 10:
            ev['geoKm'] = round(g, 2)
    td = (it['title'] + ' ' + it['desc']).lower()
    text = td + ' ' + ' '.join(it['cats']).lower()
    full_names = [a['name'], a['name'].split('·')[0], a['en'].lower()]
    aliases = [x.strip().lower() for x in (a.get('aliases') or '').split(',') if x.strip()]
    names = full_names + aliases
    # 宽松英文名匹配只在文本同时出现“河南/该市/该县”时才算数（否则 “Yellow River …” 之类的外地描述会误命中）
    loc_terms = ['henan', '河南', a['city'][:2], HENAN_CITIES.get(a['city'], ''), (a.get('county') or 'zz')[:2]]
    in_td_full = any(n.lower() in td for n in full_names if len(n) >= 2) or (fuzzy_en_hit(a['en'], td) and any(l in text for l in loc_terms))
    in_td_alias = any(n in td for n in aliases if len(n) >= 2)
    in_td = in_td_full or in_td_alias
    it['name_hit'] = in_td or any(n.lower() in text for n in names if len(n) >= 2)
    if it['name_hit']:
        s += 12 if in_td else 6
        ev['nameInMeta'] = 'title/desc' if in_td else 'category'
    generic = {'henan', 'china', '河南', '中国', a['city'][:2], (a.get('county') or 'zz')[:2]}
    kws = [k for k in a.get('keywords', '').split() if len(k) >= 2 and k != a['name'] and k.lower() != a['en'].lower() and k.lower() not in generic]
    hit = [k for k in kws if k.lower() in text]
    it['kw_hit'] = bool(hit)
    if hit:
        s += 18
        ev['keywords'] = hit[:3]
    if SCENIC_POS.search(td):
        s += 8
        ev['scenic'] = True
    if NEG_TITLE.search(it['title']) or NEG_DESC.search(it['desc']):
        s -= 14
        ev['subject'] = 'people/objects'
    for ex in [x.strip().lower() for x in a.get('exclude', '').split(',') if x.strip()]:
        if ex in text:
            s -= 60
            ev['excluded'] = ex
    if wrong_place(a, text):
        s -= 60
        ev['wrongPlace'] = True
    like = it['like'] if it['like'] is not None else 0.6
    s += 15 * like
    ar = it['w'] / max(it['h'], 1)
    s += 8 if 1.3 <= ar <= 1.95 else 4 if 1.15 <= ar <= 2.3 else -20 if ar < 1.0 else -6
    s += 6 * min(min(it['w'], it['h'] * 1.5), 4000) / 4000
    lic = it['lic'].upper()
    s += 4 if ('CC0' in lic or 'PUBLIC DOMAIN' in lic or lic.startswith('PD')) else 3 if 'CC BY' in lic else 0
    m = re.match(r'(\d{4})', it['date'] or '')
    if m:
        s += 3 if int(m.group(1)) >= 2015 else 1 if int(m.group(1)) >= 2008 else 0
    joined = ' | '.join(it['cats']) + ' | ' + it['title']
    if BAD_STRONG.search(joined):
        s -= 80
        ev['nonPhoto'] = 'map/diagram/logo'
    elif BAD_WEAK.search(joined):
        s -= 25
        ev['nonPhoto'] = 'painting/model/etc'
    if it['exif']:
        s += 3
        cam = ' '.join(it['exif'].values())
        ev['camera'] = cam[:50]
        if re.search(r'(?i)lumia|iphone|phone|huawei|xiaomi|oppo|vivo|samsung|honor|meizu|android', cam):
            s -= 5
        elif re.search(r'(?i)canon|nikon|sony|panasonic|fujifilm|olympus|pentax|leica|hasselblad|ricoh|sigma', cam):
            s += 3
    # 强证据：主分类/相关子分类、条目主图、depicts、标题或描述命中全名；
    # 仅在“分类名命中”或“关键词命中”时，还要求文本里出现河南/该市/该县（否则“青田”“神农架”这类同名异地会误判）
    county = a.get('county') or ''
    own_loc = any(o and o in text for o in [a['city'], a['city'][:-1], HENAN_CITIES.get(a['city'], ''), county, county[:-1], 'henan', '河南'])
    if own_loc:
        ev['ownLoc'] = True
    # 别名（如“陈家沟”“炎黄二帝”）单独出现在标题里时，同样要求文本出现河南/该市/该县
    it['strong'] = (any([it['depth'] == 0, it.get('subcatRel'), it['p18'], it['depicts'], it['used'], in_td_full]) or ((in_td_alias or it['name_hit'] or it['kw_hit']) and own_loc)) and 'wrongPlace' not in ev and 'excluded' not in ev
    it['place'] = it['strong'] or (it['geo_km'] is not None and it['geo_km'] < 3)
    it['score'] = round(s, 1)
    it['evidence'] = ev
    return s


def img_url(it, width):
    if it.get('source') == 'openverse':
        return it.get('url')
    return commons_urls(it['title'], width)[1]


def load_research(a):
    p = os.path.join(RES, a['id'] + '.json')
    if not os.path.exists(p):
        return None, None
    r = json.load(open(p, encoding='utf-8'))
    e = r.get('entity')
    if not e:
        return r, None
    pref = [a['name'], a['name'].split('·')[0], a['en']]
    ok = (r.get('entityDistKm') or 999) < 30 and (e['label'] in pref or e.get('cat') or e.get('img') or e.get('zh'))
    if not ok:
        return r, None
    return r, dict(qid=e['qid'], cat=e['cat'], p18=e['img'], zh=e['zh'], en=e['en'], lat=e['lat'], lon=e['lon'])


def ov_item(r):
    return dict(title=r.get('title') or '', w=r.get('width') or 0, h=r.get('height') or 0, mime='image/jpeg',
                lic='CC ' + str(r.get('license', '')).upper() + ' ' + str(r.get('license_version', '')), licurl=r.get('license_url', ''),
                artist=r.get('creator') or '未署名', desc=', '.join(t.get('name', '') for t in (r.get('tags') or [])[:10]), date='',
                lat=None, lon=None, cats=[], exif={}, page=r.get('foreign_landing_url', ''), url=r.get('url', ''),
                depth=None, subcat=None, p18=False, depicts=False, used=False, like=None, metrics=None, source='openverse', geo_km=None)


def process(a, force=False):
    from PIL import Image
    out_json = os.path.join(ROOT, 'data', 'attractions', a['id'] + '.photos.json')
    if os.path.exists(out_json) and not force:
        print(f"[skip] {a['id']} 已有照片", flush=True)
        return None
    t0 = time.time()
    research, ent = load_research(a)
    cat = ('Category:' + a['commonsCat']) if a.get('commonsCat') else (('Category:' + ent['cat']) if ent and ent['cat'] else None)
    if not cat:
        cat = find_category(a)
    items = {}

    def add(it, **kw):
        it.update(depth=None, subcat=None, p18=False, depicts=False, used=False, like=None, metrics=None, source='api', geo_km=None)
        it.update(kw)
        items[it['title']] = it

    # ---- 条目主图（中文维基 / 英文维基 / 维基数据 P18）：编辑精选的代表性图片，强证据 ----
    lead_names = []

    def push_lead(fn):
        if fn and fn not in lead_names and not BAD_STRONG.search(fn):
            lead_names.append(fn)

    zh_lead = ((research or {}).get('wiki') or {}).get('leadImage')
    if zh_lead:
        m = re.search(r'/commons/(?:thumb/)?[0-9a-f]/[0-9a-f]{2}/([^/?#]+)', zh_lead)
        if m:
            push_lead(urllib.parse.unquote(m.group(1)))
    else:
        push_lead(wiki_lead('zh', a['name'].split('·')[0]))
    push_lead(wiki_lead('en', (ent or {}).get('en') or a['en']))
    if ent and ent.get('p18'):
        push_lead(ent['p18'])

    # ---- 分类树（网页 HTML）：主分类 + 相关子分类（+ 相关子分类的下一层）----
    tree = []
    if cat:
        rel = lambda nm: any(k.lower() in nm.lower() for k in [a['name'].split('·')[0], a['en']] + [x for x in a.get('keywords', '').split() if len(x) >= 2])
        files, subs, _ = cat_html(cat)
        tree.append((cat, 0, files))
        subs = sorted([x for x in subs if not BAD_STRONG.search(x)], key=lambda nm: (0 if rel(nm) else 1))[:9]
        for sc in subs:
            f2, s2, _ = cat_html(sc)
            tree.append((sc, 1, f2))
            if rel(sc):
                for s3 in [x for x in s2 if not BAD_STRONG.search(x)][:4]:
                    f3, _, _ = cat_html(s3)
                    tree.append((s3, 2, f3))
    names = [a['name'].split('·')[0], a['en'].lower()] + [k for k in a.get('keywords', '').split() if len(k) >= 2]
    need_meta = {}
    for c, d, files in tree:
        nm = c.replace('Category:', '')
        for f in files:
            if f in items:
                it = items[f]
                if it['depth'] is None or d < it['depth']:
                    it['depth'], it['subcat'] = d, nm
            else:
                need_meta[f] = (d, nm)
    # ---- 预筛后批量取元数据（每批 40 个，1–2 次 API 调用）----
    pref = [f for f, (d, nm) in need_meta.items() if d == 0][:30]
    rest = sorted([f for f in need_meta if f not in pref], key=lambda f: (0 if any(n.lower() in f.lower() for n in names) else 1, need_meta[f][0]))
    batch = list(dict.fromkeys(pref + [f for f in lead_names if f not in pref] + rest))[:40]
    for f in titles_query(['File:' + x for x in batch]):
        d, nm = need_meta.get(f['title'], (None, None))
        add(f, depth=d, subcat=nm, used=f['title'] in lead_names, source='lead' if f['title'] in lead_names else 'api', p18=bool(ent and ent.get('p18') == f['title']))
    n_ok = lambda: len([1 for it in items.values() if it.get('w', 0) >= 1000])
    # ---- HTML 全文检索（中英文名，不占 API 配额）补候选，再批量取元数据 ----
    extra = []
    for q in [a['name'].split('·')[0], a['en']] + list(a.get('searchTerms') or []):
        extra += _search_html(q + ' filetype:bitmap', 6)[:14]
    extra = [f for f in dict.fromkeys(extra) if f not in items][:24]
    if extra:
        for f in titles_query(['File:' + x for x in extra]):
            add(f, source='search')
    # ---- 仍然不足时用结构化数据 depicts 检索（API）----
    if n_ok() < 8 and ent and ent['qid']:
        for it in gen_query({'generator': 'search', 'gsrsearch': f"haswbstatement:P180={ent['qid']} filetype:bitmap", 'gsrnamespace': '6', 'gsrlimit': '40'}):
            if it['title'] not in items:
                add(it, depicts=True, source='depicts')

    cand = []
    for it in items.values():
        if it['mime'] and it['mime'] not in ('image/jpeg', 'image/png', 'image/webp'):
            continue
        if it['w'] < 1000 or it['h'] < 600 or not (it['lic'] or '').strip():
            continue
        cand.append(it)
    for it in cand:
        score(a, it, ent)
    # ---- Commons 没有可靠候选 → Openverse（聚合 Flickr 等 CC 图库），要求标题/标签命中景点名 ----
    if not any(it['strong'] and it['score'] > 20 for it in cand):
        for q in ([a['name'], a['en']] + list(a.get('searchTerms') or []))[:3]:
            txt = http('https://api.openverse.org/v1/images/?' + urllib.parse.urlencode({'q': q, 'page_size': '20', 'license_type': 'commercial'}), kind='dl')
            try:
                for r in json.loads(txt).get('results', []) if txt else []:
                    if str(r.get('license', '')).lower() not in ('by', 'by-sa', 'cc0', 'pdm'):
                        continue
                    it = ov_item(r)
                    score(a, it, ent)
                    if it['strong'] and it['w'] >= 900 and 'nonPhoto' not in it['evidence']:
                        items['ov:' + it['title']] = it
                        cand.append(it)
            except Exception:
                pass
    cand.sort(key=lambda x: -x['score'])
    top = cand[:7]
    if not top:  # 没有任何候选照片
        json.dump([], open(out_json, 'w', encoding='utf-8'))
        print(f"[none] {a['id']:16s} {a['name']:<10s} 没有找到任何候选照片", flush=True)
        return dict(id=a['id'], name=a['name'], entity=ent, category=cat, nCandidates=0, picked=[], top=[])
    for it in top:
        buf = http(img_url(it, 500), binary=True, ua=UA, kind='dl')
        if not buf:
            it['like'] = 0.3
            continue
        it['_buf500'] = buf
        try:
            it['like'], it['metrics'] = photo_metrics(buf)
        except Exception:
            it['like'] = 0.3
        score(a, it, ent)
    top.sort(key=lambda x: -x['score'])
    good = [it for it in top if it['place'] and it['like'] >= 0.5 and 'nonPhoto' not in it['evidence']]
    ok = [it for it in good if it['strong']]
    weak = False
    if not ok:
        ok = good or [it for it in top if it['place']] or top[:1]
        weak = True

    def hero_score(it):
        h = it['score']
        if 'subject' in it['evidence']:
            h -= 40
        if 'excluded' in it['evidence']:
            h -= 60
        if it['depth'] == 0:
            h += 6
        if a.get('heroRule') == 'depth0' and it['depth'] == 0:
            h += 12
        if a.get('heroRule') == 'depth0' and re.search(r'(?i)building|exterior|外观|建筑', it['title'] + ' ' + (it['subcat'] or '')):
            h += 15
        if it.get('source') == 'lead':
            h += 10
        return h

    picks = [max(ok, key=hero_score)]
    for it in sorted(ok, key=hero_score, reverse=True):
        if len(picks) >= 3:
            break
        if it in picks:
            continue
        if any(it['subcat'] == p['subcat'] and it['artist'] == p['artist'] for p in picks) and hero_score(it) < hero_score(picks[-1]) + 12:
            continue
        picks.append(it)
    if len(picks) < 2:
        for it in sorted(ok, key=hero_score, reverse=True):
            if it not in picks and len(picks) < 3:
                picks.append(it)
    photos = []
    for n, it in enumerate(picks, 1):
        wmax = 1040 if n == 1 else 760
        buf = http(img_url(it, 1280 if n == 1 else 960), binary=True, ua=UA, kind='dl')
        if not buf:
            buf = it.get('_buf500')  # 高清图下载失败时退回已取到的 500px 预览
        if not buf:
            continue
        im = Image.open(io.BytesIO(buf)).convert('RGB')
        if im.width > wmax:
            im = im.resize((wmax, round(im.height * wmax / im.width)), Image.LANCZOS)
        fn = f"{a['id']}_{n}.jpg"
        im.save(os.path.join(ROOT, 'data', 'photos', fn), 'JPEG', quality=80 if n == 1 else 78, optimize=True, progressive=True)
        cap = it['desc'][:44] or it['subcat'] or it['title'][:44]
        photos.append(dict(
            file=f'data/photos/{fn}', caption=cap, author=it['artist'] or '未署名', license=it['lic'],
            licenseUrl=it['licurl'], sourceUrl=it['page'], source=('Openverse / Flickr' if it.get('source') == 'openverse' else 'Wikimedia Commons'), title=it['title'], date=it['date'],
            width=im.width, height=im.height, evidenceWeak=bool(weak),
            evidence=dict(it['evidence'], photoLikeness=round(float(it['like']), 2), **({'metrics': it['metrics']} if it.get('metrics') else {})),
        ))
    json.dump(photos, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1, default=float)
    rep = dict(id=a['id'], name=a['name'], entity=ent, category=cat, nCandidates=len(cand), picked=[p['title'] for p in picks],
               top=[dict(title=it['title'], score=it['score'], like=round(float(it['like']), 2) if it['like'] is not None else None,
                         w=it['w'], h=it['h'], lic=it['lic'], artist=it['artist'][:40], evidence=it['evidence'], page=it['page']) for it in top])
    print(f"[{'ok' if not weak else 'WEAK'}] {a['id']:16s} {a['name']:<10s} {time.time() - t0:4.0f}s 候选 {len(cand):3d}  选 {len(photos)} 张  "
          f"主图: {picks[0]['title'][:40]} | {picks[0]['lic']} | {picks[0]['artist'][:20]} | {picks[0]['evidence']} | 照片度 {picks[0]['like']:.2f}", flush=True)
    return rep


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ids', default='')
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--report', default=os.path.join(ROOT, 'data', 'photos', 'report.json'))
    args = ap.parse_args()
    man = json.load(open(os.path.join(ROOT, 'data', 'attractions', 'manifest.json'), encoding='utf-8'))['attractions']
    ids = [s for s in args.ids.split(',') if s]
    if ids:
        man = [a for a in man if a['id'] in ids]
    rp = args.report
    old = {}
    if os.path.exists(rp):
        try:
            old = {r['id']: r for r in json.load(open(rp, encoding='utf-8'))}
        except Exception:
            old = {}
    n = 0
    for a in man:
        try:
            r = process(a, args.force)
            if r:
                old[r['id']] = r
                n += 1
                json.dump(list(old.values()), open(rp, 'w', encoding='utf-8'), ensure_ascii=False, indent=1, default=float)  # 逐个落盘
        except Exception as e:  # noqa
            import traceback
            traceback.print_exc()
            print(f"[fail] {a['id']}: {e}", file=sys.stderr, flush=True)
    print(f'\n完成 {n} 个景点；报告: data/photos/report.json', flush=True)


if __name__ == '__main__':
    main()
