#!/usr/bin/env node
// 无头浏览器冒烟测试：打开构建产物，检查控制台报错、渲染状态，并截图
// 用法: node tools/smoke.mjs [--w 1440 --h 900] [--out shots/smoke.png] [--query "sidebar=0"] [--wait 1500]
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { pathToFileURL } from 'node:url';
import { ROOT, parseArgs } from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const W = +(args.w || 1440), H = +(args.h || 900);
const out = path.resolve(ROOT, args.out || 'shots/smoke.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
const file = path.join(ROOT, 'dist', 'henan-3d-guide.html');
const url = pathToFileURL(file).href + (args.query ? '?' + args.query : '');

export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export async function launch(w = W, h = H) {
  return puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', `--window-size=${w},${h}`, '--hide-scrollbars', '--force-device-scale-factor=1', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
    defaultViewport: { width: w, height: h, deviceScaleFactor: 1 },
  });
}

const browser = await launch();
const page = (await browser.pages())[0] || (await browser.newPage());
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
const t0 = Date.now();
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
try {
  await page.waitForFunction('window.__henan && window.__henan.ready', { timeout: 120000 });
} catch (e) {
  logs.push('[smoke] 等待就绪超时: ' + e.message);
}
const ready = await page.evaluate(() => !!(window.__henan && window.__henan.ready));
await new Promise((r) => setTimeout(r, +(args.wait || 1500)));
const state = ready ? await page.evaluate(() => window.__henan.state()) : null;
const fatal = await page.evaluate(() => document.getElementById('fatal')?.hidden === false ? document.querySelector('#fatal p').textContent : '');
await page.screenshot({ path: out });
console.log(JSON.stringify({ url, ready, ms: Date.now() - t0, fatal, state }, null, 1));
console.log('--- console (' + logs.length + '):\n' + logs.slice(0, 30).join('\n'));
console.log('截图:', out);
await browser.close();
