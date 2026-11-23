// Build 8: 起動時オープニングと PRO の鍵の確認（ヘッドレスChromium）
//   node tools/b8-splash.mjs
//   - 起動直後に #splash が出る／約1.8秒で自動で消える
//   - タップで即スキップできる
//   - ?splash=0 と ?demo=1 では最初から出ない
//   - 未購入では4つの街がロック、押すと PRO シート、?pro=1 で全部開く
// 画像: downloads/dorokei-b8-splash.png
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

const port = 8922;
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

async function newPage(browser, q = '', waitUntil = 'load') {
  const page = await browser.newPage({ viewport: PHONE, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(base + q, { waitUntil });
  return page;
}

// ---- 1. 起動直後のオープニング〜自動で消えるまで --------------------------
{
  const browser = await launch();
  try {
    // load は重い3D初期化のあと。オープニングは最初のフレームから1.8秒数える。
    const page = await newPage(browser);
    const early = await page.evaluate(() => {
      const s = document.getElementById('splash');
      const logo = document.querySelector('.splash-logo');
      const cs = logo ? getComputedStyle(logo) : null;
      return {
        visible: !!s && !s.classList.contains('hidden'),
        done: s?.dataset.done,
        logoText: logo?.textContent,
        anim: cs?.animationName,
        tag: document.querySelector('.splash-tag')?.textContent,
        hint: document.querySelector('.splash-hint b')?.textContent,
      };
    });
    check(early.visible, '起動直後にオープニングが出る', JSON.stringify(early));
    check(early.logoText === 'DOROKEI', 'ロゴが DOROKEI');
    check(!!early.tag && early.tag.length > 2, 'タグラインが出る', early.tag);
    check(early.hint === 'TAP TO START', 'TAP TO START が出る');
    check(early.anim === 'splash-pop', 'ロゴのポップインのアニメがある', early.anim);
    await page.screenshot({ path: '/workspace/downloads/dorokei-b8-splash.png' });

    await page.waitForFunction(
      () => document.getElementById('splash').classList.contains('hidden'),
      null,
      { timeout: 15000 },
    ).catch(() => {});
    const later = await page.evaluate(() => {
      const s = document.getElementById('splash');
      return { hidden: s.classList.contains('hidden'), done: s.dataset.done };
    });
    check(later.hidden && later.done === '1', '約1.8秒で自動的に消える', JSON.stringify(later));

    const title = await page.evaluate(() => {
      const t = document.getElementById('title');
      return {
        visible: !t.classList.contains('hidden'),
        stages: document.querySelectorAll('.stage-card').length,
      };
    });
    check(title.visible && title.stages === 5, 'タイトルと5ステージが見えている', JSON.stringify(title));
  } finally {
    await browser.close();
  }
}

// ---- 2. タップで即スキップ -------------------------------------------------
{
  const browser = await launch();
  try {
    const page = await newPage(browser);
    await page.waitForTimeout(300);
    await page.mouse.click(215, 720);
    await page.waitForTimeout(520);
    const skipped = await page.evaluate(() => {
      const s = document.getElementById('splash');
      return { hidden: s.classList.contains('hidden'), done: s.dataset.done };
    });
    check(skipped.done === '1', 'タップで即スキップできる', JSON.stringify(skipped));
  } finally {
    await browser.close();
  }
}

// ---- 3. ?splash=0 / ?demo=1 / ?chars=1 では出ない ------------------------
for (const q of ['?splash=0', '?demo=1&seed=3&warp=2&hud=0', '?chars=1']) {
  const browser = await launch();
  try {
    const page = await newPage(browser, q);
    await page.waitForTimeout(420);
    const st = await page.evaluate(() => {
      const s = document.getElementById('splash');
      return { hidden: s.classList.contains('hidden'), done: s.dataset.done };
    });
    check(st.hidden && st.done === '1', `${q} では最初から出ない`, JSON.stringify(st));
  } catch (e) {
    check(false, `${q} では最初から出ない`, String(e && e.message));
  } finally {
    await browser.close();
  }
}

// ---- 4. PRO の鍵（未購入 → シート / ?pro=1 → 開放） -----------------------
{
  const browser = await launch();
  try {
    const page = await newPage(browser);
    await page.waitForTimeout(2300);
    const locked = await page.evaluate(() =>
      [...document.querySelectorAll('.stage-card')].map((c) => [c.dataset.stage, c.dataset.locked]),
    );
    check(
      JSON.stringify(locked) ===
        JSON.stringify([['city', '0'], ['night', '1'], ['beach', '1'], ['snow', '1'], ['museum', '1']]),
      '未購入では夜・海辺・雪・博物館がロック',
      JSON.stringify(locked),
    );
    await page.click('.stage-card[data-stage="night"]');
    await page.waitForTimeout(300);
    const modal = await page.evaluate(() => {
      const m = document.getElementById('proModal');
      return {
        open: !m.classList.contains('hidden'),
        price: document.getElementById('proPrice')?.textContent,
        stages: document.querySelectorAll('#proStageList li').length,
      };
    });
    check(modal.open && modal.stages === 4, 'ロックを押すと PRO シートが開く', JSON.stringify(modal));
    check(/¥|\$|€/.test(modal.price || ''), '価格が表示される', modal.price);
  } finally {
    await browser.close();
  }

  const proBrowser = await launch();
  try {
    const proPage = await newPage(proBrowser, '?pro=1&splash=0');
    await proPage.waitForTimeout(900);
    const unlocked = await proPage.evaluate(() =>
      [...document.querySelectorAll('.stage-card')].map((c) => c.dataset.locked),
    );
    check(unlocked.length === 5 && unlocked.every((v) => v === '0'), '?pro=1 で全ステージが開く', JSON.stringify(unlocked));
  } finally {
    await proBrowser.close();
  }
}

check(errors.length === 0, 'コンソール/ページエラーなし', errors.slice(0, 4).join(' | '));

server.close();
console.log(failed === 0 ? 'SPLASH CHECK: all ok' : `SPLASH CHECK: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
