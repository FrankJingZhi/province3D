#!/usr/bin/env node
// 打开构建产物并截图（可带查询参数）。用法: node tools/shot.mjs out.png [--w 1440 --h 900] [--query "sidebar=0"] [--wait 1200] [--eval "js"] [--gpu metal]
import path from 'node:path';
import { launch } from './cdp.mjs';
import { ROOT, parseArgs } from './lib.mjs';
const args = parseArgs(process.argv.slice(2));
const out = path.resolve(ROOT, args._[0] || 'shots/shot.png');
const page = await launch({ width: +(args.w || 1440), height: +(args.h || 900), gpu: args.gpu || 'metal' });
await page.goto(page.fileUrl(path.join(ROOT, 'dist', 'henan-3d-guide.html')) + (args.query ? '?' + args.query : ''), 120000);
await page.waitFor('window.__henan && window.__henan.ready', 120000);
if (args.eval) await page.eval(args.eval);
await new Promise((r) => setTimeout(r, +(args.wait || 1200)));
await page.screenshot(out);
const st = await page.eval('window.__henan.state()');
console.log(JSON.stringify({ out, fps: st.fps, calls: st.drawCalls, tris: st.triangles, sidebar: st.sidebar, cam: st.cam, errors: page.logs.filter((l) => /error|exception/i.test(l)).slice(0, 5) }));
await page.close();
