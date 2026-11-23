// Build 9: 起動時オープニング（パトカーがロゴを連れてくる）の確認（ヘッドレスChromium）
//   node tools/b9-splash.mjs
//   - パトカー（赤青ランプ・SVG）が右から左へ横断し、DOROKEI ロゴを中央に置く
//   - ロゴはアイコン風のポップ3D文字（白＋濃紺の輪郭＋黄色のリム）
//   - タグラインが少し大きくなっている
//   - 約2.1秒で自動で消える／タップ・キーで即スキップ
//   - ?splash=0 / ?demo=1 / ?chars=1 では最初から出ない
// 画像: downloads/dorokei-b9-splash-car.png（横断中）
//       downloads/dorokei-b9-splash-end.png（ロゴが中央に置かれたあと）
import { createRequire } from 'node:module';
import path from 'node:path';
import { startServer } from './serve.mjs';

const PLAYWRIGHT_DIR = process.env.PLAYWRIGHT_DIR || '/workspace/work/dcd-b17/';
const BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH || '/workspace/work/dcd-b17/browsers';
process.env.PLAYWRIGHT_BROWSERS_PATH = BROWSERS;
const LIB_DIR = path.resolve(
  new URL('../.browser-libs/usr/lib/x86_64-linux-gnu', import.meta.url).pathname,
);
process.env.LD_LIBRARY_PATH = [LIB_DIR, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
const require = createRequire(PLAYWRIGHT_DIR);
const { chromium } = require('playwright');

const port = 8925;
const server = await startServer(port);
const base = `http://127.0.0.1:${port}/`;
const PHONE = { width: 430, height: 932 };
const errors = [];
let failed = 0;
const check = (ok, label, extra = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failed++;
};

async function launch() {
  return chromium.launch({
    executablePath: path.join(
      BROWSERS,
      'chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
    ),
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'],
  });
}

// 1ページだけ開いて確かめる（WebGL の重い初期化があるので、確認ごとにブラウザを閉じる）
async function withPage(q, fn) {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: PHONE, deviceScaleFactor: 2 });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.goto(base + q, { waitUntil: 'load' });
    return await fn(page);
  } finally {
    await browser.close();
  }
}

// アニメーションを任意の時刻で止めて、その瞬間を撮る
async function freezeAt(page, ms) {
  await page.evaluate((t) => {
    for (const a of document.getAnimations()) {
      try {
        a.pause();
        a.currentTime = t;
      } catch {}
    }
  }, ms);
  await page.waitForTimeout(150);
}

// ---- 1. 見た目・中央に置かれるロゴ・タグライン -----------------------------
await withPage('', async (page) => {
  // 撮影の間は自動で閉じないようにする（アニメは下で任意の時刻に止める）
  await page.evaluate(() => {
    const s = document.getElementById('splash');
    if (s) s.dataset.done = '1';
  });
  const early = await page.evaluate(() => {
    const s = document.getElementById('splash');
    const logo = document.querySelector('.splash-logo');
    const car = document.querySelector('.splash-car');
    const svg = document.querySelector('.splash-car-svg');
    const tag = document.querySelector('.splash-tag');
    const lampR = document.querySelector('.b9-lamp-r');
    const lampB = document.querySelector('.b9-lamp-b');
    return {
      visible: !!s && !s.classList.contains('hidden'),
      logoText: logo?.textContent?.trim(),
      logoLayers: !!logo && getComputedStyle(logo, '::before').content !== 'none',
      logoStroke: logo ? getComputedStyle(logo, '::before').webkitTextStrokeWidth : null,
      car: !!car,
      carSvg: !!svg,
      carBox: car ? car.getBoundingClientRect().toJSON() : null,
      lamps: !!lampR && !!lampB,
      lampAnim: lampR ? getComputedStyle(lampR).animationName : null,
      tag: tag?.textContent,
      tagSize: tag ? parseFloat(getComputedStyle(tag).fontSize) : 0,
      hint: document.querySelector('.splash-hint b')?.textContent,
    };
  });
  check(early.visible, '起動直後にオープニングが出る');
  check(early.logoText === 'DOROKEI', 'ロゴが DOROKEI', early.logoText);
  check(early.logoLayers && early.logoStroke !== '0px', 'ロゴに3Dの輪郭レイヤーがある', String(early.logoStroke));
  check(early.car && early.carSvg, 'パトカーのSVGがある');
  check(early.lamps && early.lampAnim === 'splash-lamp-r', '赤青のパトランプが点滅する', early.lampAnim);
  check(!!early.tag && early.tag.length > 2, 'タグラインが出る', early.tag);
  check(early.tagSize >= 14, 'タグラインが少し大きい（14px以上）', `${early.tagSize}px`);
  check(early.hint === 'TAP TO START', 'TAP TO START が出る');

  // 横断中（約0.85秒）: 車が画面の中央付近を左へ向かっている
  await freezeAt(page, 850);
  const mid = await page.evaluate(() => {
    const car = document.querySelector('.splash-car').getBoundingClientRect();
    const logo = document.querySelector('.splash-logo').getBoundingClientRect();
    return {
      car: { x: car.x, y: car.y, w: car.width, h: car.height },
      logo: { x: logo.x, y: logo.y, w: logo.width },
    };
  });
  check(mid.car.w >= 200, 'パトカーが大きい（幅200px以上）', `${Math.round(mid.car.w)}px`);
  check(mid.car.x > 0 && mid.car.x + mid.car.w < PHONE.width + 120, '横断中は車が画面の中央付近にある', JSON.stringify(mid.car));
  await page.screenshot({ path: '/workspace/downloads/dorokei-b9-splash-car.png' });
  console.log('shot: /workspace/downloads/dorokei-b9-splash-car.png');

  // 置かれたあと（約1.95秒）: ロゴが中央、車は画面の外、タグラインが読める
  await freezeAt(page, 1950);
  const end = await page.evaluate(() => {
    const car = document.querySelector('.splash-car').getBoundingClientRect();
    const logo = document.querySelector('.splash-logo').getBoundingClientRect();
    const tag = document.querySelector('.splash-tag');
    return {
      carRight: car.x + car.width,
      logoCenter: logo.x + logo.width / 2,
      logoW: logo.width,
      tagOpacity: parseFloat(getComputedStyle(tag).opacity),
      vw: window.innerWidth,
    };
  });
  check(end.carRight < 40, '車は左へ抜けている', `right=${Math.round(end.carRight)}`);
  check(Math.abs(end.logoCenter - end.vw / 2) < 8, 'ロゴが画面の中央で止まる', `${Math.round(end.logoCenter)} / ${end.vw / 2}`);
  check(end.logoW > end.vw * 0.6, 'ロゴが大きい', `${Math.round(end.logoW)}px`);
  check(end.tagOpacity > 0.9, 'タグラインが見えている', String(end.tagOpacity));
  await page.screenshot({ path: '/workspace/downloads/dorokei-b9-splash-end.png' });
  console.log('shot: /workspace/downloads/dorokei-b9-splash-end.png');
});

// ---- 2. 約2.1秒で自動で消える ----------------------------------------------
await withPage('', async (page) => {
  const t0 = Date.now();
  const hidden = await page
    .waitForFunction(() => document.getElementById('splash').classList.contains('hidden'), null, { timeout: 40000 })
    .then(() => true)
    .catch(() => false);
  const dt = Date.now() - t0;
  const later = await page.evaluate(() => {
    const s = document.getElementById('splash');
    return { hidden: s.classList.contains('hidden'), done: s.dataset.done };
  });
  check(hidden && later.hidden && later.done === '1', '約2.1秒で自動的に消える', `${dt}ms（初回は3D初期化のぶん長め）`);
  const title = await page.evaluate(() => {
    const t = document.getElementById('title');
    return { visible: !t.classList.contains('hidden'), stages: document.querySelectorAll('.stage-card').length };
  });
  check(title.visible && title.stages === 5, 'タイトルと5ステージが見えている', JSON.stringify(title));
});

// ---- 3. タップ・キーで即スキップ --------------------------------------------
await withPage('', async (page) => {
  await page.waitForTimeout(300);
  await page.mouse.click(215, 720);
  await page.waitForTimeout(1400); // 3D 初期化中はタイマーが遅れるので少し待つ
  const skipped = await page.evaluate(() => {
    const s = document.getElementById('splash');
    return { hidden: s.classList.contains('hidden'), out: s.classList.contains('out'), done: s.dataset.done };
  });
  check(skipped.done === '1', 'タップで即スキップできる', JSON.stringify(skipped));
});

await withPage('', async (page) => {
  await page.waitForTimeout(250);
  await page.keyboard.press('Space');
  await page.waitForTimeout(900);
  const st = await page.evaluate(() => document.getElementById('splash').dataset.done);
  check(st === '1', 'キー（Space）で即スキップできる', String(st));
});

// ---- 4. ?splash=0 / ?demo=1 / ?chars=1 では出ない --------------------------
for (const q of ['?splash=0', '?demo=1&seed=3&warp=2&hud=0', '?chars=1']) {
  await withPage(q, async (page) => {
    await page.waitForTimeout(420);
    const st = await page.evaluate(() => {
      const s = document.getElementById('splash');
      return { hidden: s.classList.contains('hidden'), done: s.dataset.done };
    });
    check(st.hidden && st.done === '1', `${q} では最初から出ない`, JSON.stringify(st));
  });
}

check(errors.length === 0, 'コンソール/ページエラーなし', errors.slice(0, 4).join(' | '));

server.close();
console.log(failed === 0 ? 'SPLASH 9 CHECK: all ok' : `SPLASH 9 CHECK: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
