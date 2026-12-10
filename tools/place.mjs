#!/usr/bin/env node
// 抓取指定网页的正文纯文本（用于核对官方/权威页面的门票、开放时间等）
// 用法: node tools/place.mjs "https://..." [--len 4000]
import { cachedFetch, stripHtml, parseArgs } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const url = args._[0];
if (!url) {
  console.error('用法: node tools/place.mjs "URL" [--len 4000]');
  process.exit(1);
}
const len = parseInt(args.len || '4000', 10);
const r = await cachedFetch(url, { ttl: 14 * 24 * 3600 * 1000, init: { headers: { Accept: 'text/html,application/xhtml+xml' } } });
if (!r.ok) {
  console.error('抓取失败', r.status, r.error || '');
  process.exit(1);
}
let html = r.text;
const main =
  html.match(/<main[\s\S]*?<\/main>/i)?.[0] ||
  html.match(/<article[\s\S]*?<\/article>/i)?.[0] ||
  html.match(/<div[^>]+(?:id|class)="[^"]*(?:content|article|main|detail)[^"]*"[\s\S]*$/i)?.[0] ||
  html;
const title = stripHtml(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
const desc = stripHtml(html.match(/<meta[^>]+name="description"[^>]+content="([^"]*)"/i)?.[1] || '');
console.log(`# ${title}\n${url}\n${desc ? '摘要: ' + desc + '\n' : ''}---`);
console.log(stripHtml(main).slice(0, len));
