// Build 12: 効果音の音源が実際に読み込まれ、鳴り、音OFFに連動するかをヘッドレスで確かめる
//   node tools/audio-check.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';

const PLAYWRIGHT_DIR = process.env.PLAYWRIGHT_DIR || '/workspace/work/dcd-b17/';
const BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH || '/workspace/work/dcd-b17/browsers';
process.env.PLAYWRIGHT_BROWSERS_PATH = BROWSERS;
const LIB_DIR = path.resolve(
  fileURLToPath(new URL('../.browser-libs/usr/lib/x86_64-linux-gnu', import.meta.url)),
);
process.env.LD_LIBRARY_PATH = [LIB_DIR, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');

const require = createRequire(PLAYWRIGHT_DIR);
const { chromium } = require('playwright');

const port = 8917;
const server = await startServer(port);
const browser = await chromium.launch({
  executablePath: path.join(
    BROWSERS,
    'chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  ),
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const page = await browser.newPage({ viewport: { width: 430, height: 932 } });
const fails = [];
const check = (ok, label) => {
  console.log(`${ok ? 'ok' : 'FAIL'}: ${label}`);
  if (!ok) fails.push(label);
};
page.on('pageerror', (e) => fails.push(`pageerror: ${e.message}`));
page.on('response', (r) => {
  if (r.status() >= 400) fails.push(`${r.status()} ${r.url()}`);
});

await page.goto(`http://127.0.0.1:${port}/?demo=1&splash=0`, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__dorokei, null, { timeout: 30000 });
await page.waitForTimeout(600);

const out = await page.evaluate(async () => {
  const a = window.__dorokei.audio;
  a.unlock();
  const t0 = performance.now();
  while (!a._samplesReady && performance.now() - t0 < 20000) {
    await new Promise((r) => setTimeout(r, 100));
  }
  const names = Object.keys((await import('./src/audio.js')).SAMPLE_FILES);
  const missing = names.filter((n) => !a.samples.has(n));
  // 実際に鳴るか（_playSample が true を返すか）
  const played = {};
  for (const n of names) played[n] = a._playSample(n);
  // 音OFF → master gain 0
  a.setEnabled(false);
  const gainOff = a.master.gain.value;
  const playsWhenOff = a.play('start');
  a.setEnabled(true);
  const gainOn = a.master.gain.value;
  return {
    ready: a._samplesReady,
    loaded: a.samples.size,
    total: names.length,
    missing,
    played,
    gainOff,
    gainOn,
    playsWhenOff,
    ctxState: a.ctx?.state,
  };
});

console.log(JSON.stringify(out, null, 1));
check(out.ready, '音源の読み込みが終わる');
check(out.loaded === out.total, `音源がすべて読み込まれる (${out.loaded}/${out.total})`);
check(out.missing.length === 0, `欠けている音源がない (${out.missing.join(',') || 'なし'})`);
check(Object.values(out.played).every(Boolean), 'すべての音源が再生できる');
check(out.gainOff === 0 && out.gainOn > 0, `音OFFで消音・ONで戻る (${out.gainOff} → ${out.gainOn})`);
check(out.playsWhenOff === false, '音OFF中は play() が鳴らさない');

await browser.close();
server.close();
if (fails.length) {
  console.log(`AUDIO FAIL (${fails.length})`);
  for (const f of fails) console.log(' -', f);
  process.exit(1);
}
console.log('AUDIO OK');
