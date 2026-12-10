#!/usr/bin/env python3
"""集中拉取每个景点的“事实底座”（尽量少占 Wikimedia API 配额：匿名 UA 约 10 次/分钟）：
  1) Wikidata SPARQL：按中英文名解析条目 → QID、坐标、Commons 分类(P373)、主图(P18)、中英文维基条目名
  2) 中文维基百科：导语纯文本、条目坐标、条目主图（每 20 个条目 1 次请求）
  3) OpenStreetMap Nominatim：同名地点坐标，用于与 Wikidata 交叉核对
输出 data/attractions/research/<id>.json（供采集代理直接引用，避免各自再打 API）
"""
import json, os, re, sys, time, urllib.parse

sys.path.insert(0, os.path.dirname(__file__))
import photo_rank as pr  # noqa

ROOT = pr.ROOT
RES = os.path.join(ROOT, 'data', 'attractions', 'research')
os.makedirs(RES, exist_ok=True)

ALIAS = {
    'zz-shaolin': ['少林寺', '嵩山', 'Shaolin Monastery'],
    'zz-guangxingtai': ['观星台', '嵩阳书院'],
    'zz-yellowriver': ['黄河文化公园', '郑州黄河游览区', '炎黄二帝巨塑'],
    'zz-onlyhenan': ['只有河南', '只有河南·戏剧幻城'],
    'ly-yingtianmen': ['应天门', '隋唐洛阳城'],
    'ly-ertou': ['二里头夏都遗址博物馆', '二里头遗址'],
    'ly-xiaolangdi': ['小浪底水利枢纽', '黄河小浪底'],
    'ly-laojunshan': ['老君山', 'Laojun Mountain (Luoyang)'],
    'ly-baiyunshan': ['白云山', 'Baiyun Mountain (Henan)'],
    'jz-yuntaishan': ['云台山', 'Yuntai Mountain (Henan)'],
    'ay-taihang': ['太行大峡谷', '林州太行大峡谷'],
    'ay-yuefei': ['岳飞庙', '汤阴岳飞庙'],
    'py-qicheng': ['戚城', '戚城遗址'],
    'smx-hanguguan': ['函谷关', '灵宝函谷关'],
    'ny-laojieling': ['老界岭', '伏牛山'],
    'ny-konglong': ['西峡恐龙蛋化石博物馆', '恐龙遗址园', '西峡恐龙遗址园'],
    'ny-wuhouci': ['南阳武侯祠', '卧龙岗'],
    'ny-danjiang': ['丹江口水库', '丹江大观苑'],
    'zk-taihaoling': ['太昊陵', '太昊伏羲陵'],
    'zk-taiqinggong': ['太清宫', '老子故里'],
    'pds-yaoshan': ['尧山', '中原大佛'],
    'xc-sanguo': ['春秋楼', '曹丞相府'],
    'xc-pangdonglai': ['胖东来'],
    'lh-shalihe': ['沙澧河', '许慎文化园'],
    'kf-tieita': ['开封铁塔', '铁塔 (开封)'],
    'hb-xunxian': ['浚县古城', '大伾山'],
    'xx-guoliang': ['郭亮村', '万仙山'],
    'sq-gucheng': ['商丘古城'],
}


def sparql(query):
    url = 'https://query.wikidata.org/sparql?' + urllib.parse.urlencode({'query': query, 'format': 'json'})
    txt = pr.http(url)
    return json.loads(txt)['results']['bindings'] if txt else []


def parse_point(s):
    m = re.match(r'Point\(([-\d.]+) ([-\d.]+)\)', s or '')
    return (float(m.group(2)), float(m.group(1))) if m else (None, None)


def main():
    man = json.load(open(os.path.join(ROOT, 'data', 'attractions', 'manifest.json'), encoding='utf-8'))['attractions']
    labels = {}
    for a in man:
        names = [a['name']] + a['name'].split('·') + ALIAS.get(a['id'], []) + [a['en']]
        for n in names:
            key = n if re.search(r'[\u4e00-\u9fff]', n) else n + '@en'
            labels.setdefault(key, set()).add(a['id'])
    rows = []
    keys = list(labels)
    for i in range(0, len(keys), 70):
        vals = ' '.join(('"%s"@%s' % (k[:-3], 'en')) if k.endswith('@en') else ('"%s"@zh' % k) for k in keys[i:i + 70])
        q = '''SELECT ?label ?item ?itemLabel ?coord ?cat ?img ?zh ?en WHERE {
          VALUES ?label { %s }
          ?item rdfs:label ?label .
          OPTIONAL { ?item wdt:P625 ?coord }
          OPTIONAL { ?item wdt:P373 ?cat }
          OPTIONAL { ?item wdt:P18 ?img }
          OPTIONAL { ?zh schema:about ?item ; schema:isPartOf <https://zh.wikipedia.org/> }
          OPTIONAL { ?en schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> }
          SERVICE wikibase:label { bd:serviceParam wikibase:language "zh,en". }
        }''' % vals
        rows += sparql(q)
        print(f'SPARQL 批次 {i // 70 + 1}: {len(rows)} 行')
    # 为每个景点挑选最合适的条目
    cands = {a['id']: [] for a in man}
    for r in rows:
        lab = r['label']['value']
        key = lab if re.search(r'[\u4e00-\u9fff]', lab) else lab + '@en'
        lat, lon = parse_point(r.get('coord', {}).get('value'))
        for aid in labels.get(key, ()):
            cands[aid].append(dict(
                qid=r['item']['value'].split('/')[-1], label=lab, itemLabel=r.get('itemLabel', {}).get('value', ''),
                lat=lat, lon=lon, cat=r.get('cat', {}).get('value', ''),
                img=urllib.parse.unquote(r.get('img', {}).get('value', '').split('Special:FilePath/')[-1]) if r.get('img') else '',
                zh=urllib.parse.unquote(r.get('zh', {}).get('value', '').split('/wiki/')[-1]) if r.get('zh') else '',
                en=urllib.parse.unquote(r.get('en', {}).get('value', '').split('/wiki/')[-1]) if r.get('en') else '',
            ))
    chosen = {}
    for a in man:
        best = None
        pref = [a['name'], a['name'].split('·')[0]] + ALIAS.get(a['id'], []) + [a['en']]
        for c in cands[a['id']]:
            if c['lat'] is None:
                continue
            d = pr.haversine(a['lat'], a['lon'], c['lat'], c['lon'])
            sc = (0 if d < 40 else 1000 + d)
            sc -= 30 if c['label'] in pref else 0
            sc -= 20 if c['cat'] else 0
            sc -= 12 if c['img'] else 0
            sc -= 6 if c['zh'] else 0
            if best is None or sc < best[0]:
                best = (sc, c, d)
        chosen[a['id']] = best
    # 中文维基导语（每批 20 个）
    zh_titles = {}
    for a in man:
        b = chosen[a['id']]
        if b and b[1]['zh']:
            zh_titles[a['id']] = b[1]['zh']
    wiki = {}
    tids = list(zh_titles)
    for i in range(0, len(tids), 20):
        titles = '|'.join(zh_titles[k] for k in tids[i:i + 20])
        j = pr.api('zh.wikipedia.org', {'action': 'query', 'prop': 'extracts|pageimages|coordinates', 'titles': titles, 'redirects': '1',
                                        'exintro': '1', 'explaintext': '1', 'exlimit': '20', 'piprop': 'original', 'variant': 'zh-cn'})
        norm = {n['to']: n['from'] for n in j.get('query', {}).get('normalized', [])}
        redir = {r['to']: r['from'] for r in j.get('query', {}).get('redirects', [])}
        for p in j.get('query', {}).get('pages', []) or []:
            t = p.get('title', '')
            t = redir.get(t, t)
            t = norm.get(t, t)
            ids = [k for k, v in zh_titles.items() if v == t]
            for aid in ids:
                c = (p.get('coordinates') or [{}])[0]
                wiki[aid] = dict(title=p.get('title', ''), intro=(p.get('extract') or '')[:1800], lat=c.get('lat'), lon=c.get('lon'),
                                 leadImage=(p.get('original') or {}).get('source', ''))
        print(f'维基导语批次 {i // 20 + 1}: 累计 {len(wiki)}')
    # OSM Nominatim 交叉核对
    print('Nominatim 交叉核对…')
    summary = []
    for a in man:
        b = chosen[a['id']]
        ent = b[1] if b else None
        osm = []
        for q in (a['name'].split('·')[0], a['en'] + ' China'):
            u = 'https://nominatim.openstreetmap.org/search?' + urllib.parse.urlencode({'q': q, 'format': 'json', 'limit': '3', 'accept-language': 'zh-CN', 'addressdetails': '1'})
            txt = pr.http(u)
            try:
                for r in json.loads(txt) if txt else []:
                    osm.append(dict(q=q, lat=float(r['lat']), lon=float(r['lon']), type=r.get('class', '') + '/' + r.get('type', ''),
                                    name=r.get('display_name', '')[:90], url='https://www.openstreetmap.org/' + r.get('osm_type', '') + '/' + str(r.get('osm_id', ''))))
            except Exception:
                pass
            time.sleep(1.1)
        rec = dict(id=a['id'], name=a['name'], en=a['en'], city=a['city'], county=a['county'], manifest=[a['lat'], a['lon']],
                   entity=ent, entityDistKm=round(b[2], 2) if b else None, wiki=wiki.get(a['id']), osm=osm)
        if ent:
            rec['wikidataUrl'] = 'https://www.wikidata.org/wiki/' + ent['qid']
            rec['coordSources'] = [s for s in [
                f"wikidata:{ent['qid']}" + (f" ({ent['lat']:.5f},{ent['lon']:.5f})" if ent['lat'] else ''),
                (f"zh.wikipedia:{wiki[a['id']]['title']} ({wiki[a['id']]['lat']:.5f},{wiki[a['id']]['lon']:.5f})" if wiki.get(a['id'], {}).get('lat') else None),
            ] if s]
        json.dump(rec, open(os.path.join(RES, a['id'] + '.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        near = [o for o in osm if pr.haversine(a['lat'], a['lon'], o['lat'], o['lon']) < 15]
        summary.append((a['id'], a['name'], ent['qid'] if ent else '-', ent['cat'] if ent else '-', round(b[2], 1) if b else None,
                        (wiki.get(a['id'], {}).get('title') or '-'), len(osm), len(near)))
    print('\nid | 名称 | QID | Commons分类 | 维基数据距初值km | 中文维基条目 | OSM结果/15km内')
    for s in summary:
        print(' | '.join(str(x) for x in s))


if __name__ == '__main__':
    main()
