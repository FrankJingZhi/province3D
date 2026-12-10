#!/usr/bin/env node
// 读取维基百科/维基导游条目的纯文本摘要，用于核对景点事实
// 用法: node tools/wiki.mjs "龙门石窟" [--lang zh] [--full] [--voyage]
import { getJSON, stripHtml, parseArgs } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const title = args._[0];
if (!title) {
  console.error('用法: node tools/wiki.mjs "条目名" [--lang zh|en] [--full] [--voyage]');
  process.exit(1);
}
const lang = args.lang || 'zh';
const host = args.voyage ? `${lang}.wikivoyage.org` : `${lang}.wikipedia.org`;

const u = `https://${host}/w/api.php?action=query&prop=extracts|coordinates|pageimages&titles=${encodeURIComponent(title)}&redirects=1&explaintext=1&exsectionformat=wiki&${
  args.full ? 'exlimit=1' : 'exintro=1'
}&piprop=original&format=json&formatversion=2&variant=zh-cn&origin=*`;
const j = await getJSON(u);
const p = j?.query?.pages?.[0];
if (!p || p.missing) {
  console.log(`未找到条目：${title}（${host}）`);
  process.exit(0);
}
console.log(`# ${p.title}  <${host}/wiki/${encodeURIComponent(p.title)}>`);
if (p.coordinates?.[0]) console.log(`坐标: ${p.coordinates[0].lat}, ${p.coordinates[0].lon}`);
if (p.original?.source) console.log(`主图: ${p.original.source}`);
console.log('---');
const text = p.extract || '';
console.log(args.full ? text.slice(0, 9000) : text.slice(0, 2600));
