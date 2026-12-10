// 共享工具：带缓存与重试的 HTTP 请求、文本清洗
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CACHE_DIR = path.join(ROOT, 'data', 'cache');
export const UA = 'Henan3DGuide/1.0 (personal non-commercial 3D travel map; local build)';
// 搜索引擎（搜狗等）会拒绝非浏览器 UA，检索类请求使用浏览器 UA
export const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

fs.mkdirSync(CACHE_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cachePath(url) {
  const h = crypto.createHash('sha1').update(url).digest('hex');
  return path.join(CACHE_DIR, h + '.json');
}

/** 带磁盘缓存的 fetch（返回 {ok, status, text, fromCache}）。默认缓存 30 天。 */
export async function cachedFetch(url, { ttl = 30 * 24 * 3600 * 1000, retries = 4, init = {}, tag = '' } = {}) {
  const cp = cachePath(url + '|' + tag);
  if (fs.existsSync(cp)) {
    try {
      const c = JSON.parse(fs.readFileSync(cp, 'utf8'));
      if (Date.now() - c.t < ttl) return { ok: true, status: c.s, text: c.b, fromCache: true };
    } catch {}
  }
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6', ...(init.headers || {}) },
        signal: AbortSignal.timeout(45000),
      });
      const text = await res.text();
      if (res.ok) {
        fs.writeFileSync(cp, JSON.stringify({ t: Date.now(), s: res.status, b: text }));
        return { ok: true, status: res.status, text, fromCache: false };
      }
      lastErr = new Error(`HTTP ${res.status}`);
      if (res.status === 429 || res.status >= 500) {
        await sleep(1500 * Math.pow(2, i) + Math.random() * 500);
        continue;
      }
      return { ok: false, status: res.status, text, fromCache: false };
    } catch (e) {
      lastErr = e;
      await sleep(1500 * Math.pow(2, i) + Math.random() * 500);
    }
  }
  return { ok: false, status: 0, text: '', fromCache: false, error: String(lastErr) };
}

export async function getJSON(url, opts) {
  const r = await cachedFetch(url, opts);
  if (!r.ok) return null;
  try {
    return JSON.parse(r.text);
  } catch {
    return null;
  }
}

/** 下载二进制文件（不走文本缓存），返回 Buffer 或 null */
export async function download(url, { retries = 3, referer } = {}) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) },
        signal: AbortSignal.timeout(60000),
      });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status === 429 || res.status >= 500) {
        await sleep(1200 * Math.pow(2, i));
        continue;
      }
      return null;
    } catch {
      await sleep(1200 * Math.pow(2, i));
    }
  }
  return null;
}

export function stripHtml(s = '') {
  return String(s)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t ]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      out[k] = v;
    } else out._.push(a);
  }
  return out;
}
