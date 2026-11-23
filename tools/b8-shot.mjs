// Build 8: 5ステージ＋PRO の見た目をヘッドレスChromiumで撮る
//   node tools/b8-shot.mjs
// 出力: downloads/dorokei-b8-{title,night,beach,snow,museum}.png
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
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

const OUT_DIR = path.resolve(fileURLToPath(new URL('../../../downloads/', import.meta.url)));
const port = 8912;
const server = await startServer(port);
const base = `http://127.0.0.1:${port}/`;
await mkdir(OUT_DIR, { recursive: true });

const browser = await chromium.launch({
  executablePath: path.join(
    BROWSERS,
    'chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  ),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'],
});

const logs = [];
async function openPage(viewport, scale = 1) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
  // エラーだけを集める（AudioContext の autoplay 警告はヘッドレスでは通常に出る）
  page.on('console', (m) => {
    if (m.type() === 'error') logs.push(`[error] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message} ${e.stack || ''}`));
  return page;
}

async function shoot(page, file, waitMs = 900) {
  await page.waitForTimeout(waitMs);
  await page.evaluate(() => {
    const w = window.__dorokei?.world;
    if (!w) return;
    w.snapCamera();
    w.render();
  });
  await page.waitForTimeout(200);
  const target = path.join(OUT_DIR, file);
  await page.screenshot({ path: target });
  console.log('shot:', target);
}

const WIDE = { width: 1280, height: 720 };
const PHONE = { width: 430, height: 932 };
const errorsBefore = () => logs.length;

// タイトル（PRO のロック表示）
{
  const page = await openPage(PHONE, 2);
  const before = errorsBefore();
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForTimeout(2400);
  await shoot(page, 'dorokei-b8-title.png', 300);
  const info = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.stage-card')].map((c) => ({
      stage: c.dataset.stage,
      locked: c.dataset.locked,
      text: c.textContent,
    }));
    return { cards, entitled: window.__dorokei?.proEntitled };
  });
  console.log('title:', JSON.stringify(info));
  console.log('title errors:', logs.slice(before));
  await page.close();
}

// 各ステージのプレイ画面
const stages = [
  ['night', 30],
  ['beach', 2],
  ['snow', 30],
  ['museum', 30],
];
for (const [stage, warp] of stages) {
  const page = await openPage(WIDE, 1);
  const before = errorsBefore();
  await page.goto(`${base}?pro=1&stage=${stage}&demo=1&seed=11&warp=${warp}&hud=1`, {
    waitUntil: 'load',
  });
  await page.waitForTimeout(2600);
  const info = await page.evaluate(() => {
    const g = window.__dorokei?.game;
    const w = window.__dorokei?.world;
    return {
      stage: g?.stage,
      mapId: g?.map?.id,
      phase: g?.phase,
      agents: g?.agents?.length,
      levels: g?.agents?.map((a) => a.level).join(''),
      blackout: g?.blackout,
      airplane: g?.airplane ? { x: Math.round(g.airplane.x), y: g.airplane.y } : null,
      lasers: w?.laserMeshes?.length,
      snow: !!w?.snowPoints,
      planes: !!w?.airplaneGroup,
    };
  });
  console.log(stage, JSON.stringify(info), 'errors:', logs.slice(before));
  await shoot(page, `dorokei-b8-${stage}.png`, 600);
  await page.close();
}

await browser.close();
server.close();
console.log('CONSOLE ISSUES:', logs.length ? JSON.stringify(logs, null, 1) : 'none');
