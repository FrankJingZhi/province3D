// 极简 Chrome DevTools Protocol 客户端（不依赖 puppeteer；本机 Chrome 158 与 puppeteer-core 26 的页面生命周期不兼容）
// 提供：启动无头 Chrome、打开页面、执行脚本、截图、鼠标/滚轮/键盘事件、控制台与异常收集
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ width = 1440, height = 900, dpr = 1, gpu = 'swiftshader' } = {}) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'henan-chrome-'));
  const args = [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${userDir}`, `--window-size=${width},${height}`,
    '--hide-scrollbars', `--force-device-scale-factor=${dpr}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--allow-file-access-from-files', '--mute-audio',
    // 本机运行环境限制了 Chrome 自身沙箱所需的系统调用，渲染进程会在默认沙箱下崩溃；仅用于本地测试的浏览器关闭沙箱
    '--no-sandbox',
  ];
  if (gpu === 'swiftshader') args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist');
  else if (gpu === 'metal') args.push('--use-angle=metal', '--ignore-gpu-blocklist');
  else if (gpu === 'off') args.push('--disable-gpu');
  args.push('about:blank');
  // 启动前清理上次可能遗留的测试浏览器（只匹配本工具创建的 user-data-dir）
  try {
    spawnSync('pkill', ['-f', 'user-data-dir=/var/folders/.*henan-chrome-'], { stdio: 'ignore' });
  } catch {}
  const proc = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let killed = false;
  const kill = () => {
    if (killed) return;
    killed = true;
    try {
      proc.kill('SIGKILL');
    } catch {}
    try {
      fs.rmSync(userDir, { recursive: true, force: true });
    } catch {}
  };
  // 无论脚本正常结束还是报错退出，都确保浏览器进程被关闭
  process.once('exit', kill);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { kill(); process.exit(130); });
  process.once('uncaughtException', (e) => { console.error(e); kill(); process.exit(1); });
  process.once('unhandledRejection', (e) => { console.error(e); kill(); process.exit(1); });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const to = setTimeout(() => reject(new Error('Chrome 启动超时\n' + buf.slice(-800))), 30000);
    proc.stderr.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(to);
        resolve(m[1]);
      }
    });
    proc.on('exit', (c) => reject(new Error('Chrome 提前退出 ' + c + '\n' + buf.slice(-800))));
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', () => rej(new Error('CDP WebSocket 连接失败')), { once: true });
  });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('close', () => {
    for (const p of pending.values()) p.reject(new Error(`${p.method}: CDP 连接已关闭（浏览器或页面进程退出）`));
    pending.clear();
  });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (p) (m.error ? p.reject(new Error(`${p.method}: ${m.error.message}`)) : p.resolve(m.result));
    } else for (const l of listeners) l(m);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject, method });
      ws.send(JSON.stringify({ id: i, method, params, sessionId }));
    });
  const { targetInfos } = await send('Target.getTargets');
  let target = targetInfos.find((t) => t.type === 'page');
  if (!target) target = (await send('Target.createTarget', { url: 'about:blank' })).targetInfo;
  const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  const logs = [];
  listeners.push((m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.consoleAPICalled') logs.push(`[${m.params.type}] ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    else if (m.method === 'Runtime.exceptionThrown') logs.push('[exception] ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    else if (m.method === 'Log.entryAdded') logs.push(`[log:${m.params.entry.level}] ${m.params.entry.text}`);
  });
  await S('Page.enable');
  await S('Runtime.enable');
  await S('Log.enable');
  await S('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });

  const page = {
    logs,
    send: S,
    async goto(url, timeout = 120000) {
      await S('Page.navigate', { url });
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        const r = await page.eval('document.readyState');
        if (r === 'complete') return;
        await sleep(100);
      }
      throw new Error('页面加载超时');
    },
    async eval(expr, awaitPromise = true) {
      const r = await S('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise });
      if (r.exceptionDetails) throw new Error('页面脚本出错: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    async waitFor(expr, timeout = 60000, step = 100) {
      const t0 = Date.now();
      for (;;) {
        if (await page.eval(expr)) return true;
        if (Date.now() - t0 > timeout) throw new Error('等待超时: ' + expr);
        await sleep(step);
      }
    },
    async screenshot(file, clip) {
      const p = { format: 'png', captureBeyondViewport: false };
      if (clip) p.clip = { ...clip, scale: 1 };
      const { data } = await S('Page.captureScreenshot', p);
      const buf = Buffer.from(data, 'base64');
      if (file) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, buf);
      }
      return buf;
    },
    mouse: {
      move: (x, y) => S('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }),
      down: (x, y, button = 'left', modifiers = 0) => S('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1, modifiers }),
      up: (x, y, button = 'left', modifiers = 0) => S('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1, modifiers }),
      async click(x, y) {
        await page.mouse.move(x, y);
        await page.mouse.down(x, y);
        await sleep(40);
        await page.mouse.up(x, y);
      },
      async drag(x0, y0, x1, y1, steps = 12, button = 'left') {
        await page.mouse.move(x0, y0);
        await page.mouse.down(x0, y0, button);
        for (let i = 1; i <= steps; i++) {
          await page.mouse.move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, button);
          await sleep(16);
        }
        await page.mouse.up(x1, y1, button);
      },
      wheel: (x, y, deltaY, deltaX = 0) => S('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY }),
    },
    async key(key, code = key, keyCode = 0) {
      const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
      await S('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: key.length === 1 ? key : undefined });
      await S('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    async setViewport(w, h, d = 1) {
      await S('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: d, mobile: false });
    },
    fileUrl: (f) => pathToFileURL(f).href,
    async close() {
      try {
        ws.close();
      } catch {}
      kill();
      await sleep(150);
    },
  };
  return page;
}
