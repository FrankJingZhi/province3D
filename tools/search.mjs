#!/usr/bin/env node
// 联网搜索（搜狗网页搜索为主，360 搜索兜底），解析标题/摘要/链接，结果按查询缓存到 data/cache。
// 用法: node tools/search.mjs "龙门石窟 开放时间 门票" [--n 8]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { stripHtml, parseArgs, ROOT, BROWSER_UA } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const q = args._.join(' ');
if (!q) {
  console.error('用法: node tools/search.mjs "关键词" [--n 8]');
  process.exit(1);
}
const n = parseInt(args.n || '8', 10);
const CACHE = path.join(ROOT, 'data', 'cache');
fs.mkdirSync(CACHE, { recursive: true });
const cp = path.join(CACHE, 'search-' + crypto.createHash('sha1').update(q).digest('hex') + '.json');

function curl(url) {
  const r = spawnSync(
    'curl',
    ['-s', '-L', '-m', '25', '-A', BROWSER_UA, '-H', 'Accept-Language: zh-CN,zh;q=0.9', '-H', 'Accept: text/html,application/xhtml+xml', url],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
  return r.stdout || '';
}

function parseSogou(html) {
  const out = [];
  const re = /<h3[^>]*class="vr-title[^"]*"[^>]*>([\s\S]*?)<\/h3>([\s\S]{0,3000}?)(?=<h3[^>]*class="vr-title|<div class="vrwrap"|<div class="r-sech|$)/g;
  let m;
  while ((m = re.exec(html))) {
    const title = stripHtml(m[1]).replace(/\s+/g, ' ');
    const href = (m[1].match(/href="([^"]+)"/) || [])[1] || '';
    const body = m[2];
    let snippet = '';
    const sm = body.match(/class="[^"]*summary[^"]*"[^>]*>([\s\S]*?)<\/(?:div|p|span)>/);
    if (sm) snippet = stripHtml(sm[1]);
    if (!snippet) {
      const txt = stripHtml(body);
      snippet = txt.length > 12 ? txt : '';
    }
    snippet = snippet.replace(/\s+/g, ' ').slice(0, 260);
    const site = (body.match(/class="[^"]*site[^"]*"[^>]*>([\s\S]*?)<\/span>/) || [])[1];
    if (title) out.push({ title, href, snippet, site: site ? stripHtml(site) : '' });
  }
  return out;
}

function parse360(html) {
  const out = [];
  const re = /<h3[^>]*class="res-title[^"]*"[^>]*>([\s\S]*?)<\/h3>([\s\S]{0,3000}?)(?=<h3[^>]*class="res-title|$)/g;
  let m;
  while ((m = re.exec(html))) {
    const title = stripHtml(m[1]).replace(/\s+/g, ' ');
    let href = (m[1].match(/href="([^"]+)"/) || [])[1] || '';
    if (href.startsWith('//')) href = 'https:' + href;
    const body = m[2];
    const sm = body.match(/class="[^"]*(?:res-desc|res-rich|res-list)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|p)>/);
    const snippet = (sm ? stripHtml(sm[1]) : stripHtml(body)).replace(/\s+/g, ' ').slice(0, 260);
    if (title) out.push({ title, href, snippet, site: '' });
  }
  return out;
}

let results;
let engine = '搜狗';
if (fs.existsSync(cp) && !args.fresh) {
  try {
    results = JSON.parse(fs.readFileSync(cp, 'utf8')).results;
  } catch {}
}
if (!results) {
  await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
  let html = curl(`https://www.sogou.com/web?query=${encodeURIComponent(q)}`);
  if (html.includes('antispider') || html.length < 20000) {
    await new Promise((r) => setTimeout(r, 2500));
    html = curl(`https://www.sogou.com/web?query=${encodeURIComponent(q)}`);
  }
  results = parseSogou(html);
  if (!results.length) {
    engine = '360';
    html = curl(`https://www.so.com/s?q=${encodeURIComponent(q)}`);
    results = parse360(html);
  }
  if (results.length) fs.writeFileSync(cp, JSON.stringify({ q, engine, t: Date.now(), results })); // 空结果不缓存，避免把一次被拦截当成“已查过”
}
console.log(`# 搜索（${engine}）：${q}`);
if (!results.length) console.log('（无结果，可换关键词或稍后重试）');
for (const [i, o] of results.slice(0, n).entries()) {
  console.log(`${i + 1}. ${o.title}${o.site ? '  [' + o.site + ']' : ''}\n   ${o.href}\n   ${o.snippet}`);
}
