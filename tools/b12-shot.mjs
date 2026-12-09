// Build 12: サイズ感・夜の街の動線・キャラ比率のスクリーンショット（Build 11 との比較用）
//   node tools/b12-shot.mjs                 … downloads/dorokei-v12-preview/after/ へ
//   PREFIX=before node tools/b12-shot.mjs   … downloads/dorokei-v12-preview/before/ へ
//
// 同じ構図・同じシードで撮るので、フォルダを並べれば「修正前 → 修正後」がそのまま比べられる。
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

const OUT_DIR = path.resolve(
  fileURLToPath(new URL(`../../../downloads/dorokei-v12-preview/${process.env.PREFIX || 'after'}/`, import.meta.url)),
);
const port = 8912;
const server = await startServer(port);
const base = `http://127.0.0.1:${port}/`;
await mkdir(OUT_DIR, { recursive: true });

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
    '--mute-audio',
  ],
});

// ONLY=01,02,... で一部のシーンだけ撮る（GPU を空けるため分割実行できる）
const ONLY = (process.env.ONLY || '')
  .split(',')
  .map((v) => v.trim())
  .filter(Boolean);
const want = (id) => ONLY.length === 0 || ONLY.includes(id);

const PHONE = { width: 430, height: 932 };
const WIDE = { width: 1280, height: 720 };
const logs = [];

async function openPage(url, viewport, withGame = true) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  // ヘッドレス（SwiftShader）はコンテキストが落ちやすい。落ちたら記録しておく。
  await page.addInitScript(() => {
    window.__ctxLost = false;
    document.addEventListener(
      'webglcontextlost',
      () => {
        window.__ctxLost = true;
      },
      true,
    );
  });
  await page.goto(`${base}${url}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__dorokei, null, { timeout: 45000 });
  await page.evaluate(() => window.__dorokei.dismissSplash?.());
  if (withGame) {
    await page.waitForFunction(() => !!window.__dorokei?.game, null, { timeout: 45000 });
  }
  await page.waitForTimeout(500);
  return page;
}

/** シーン共通の下ごしらえ（game を止め、プレイヤーを置き、カメラを合わせる） */
async function stage(page, opts = {}) {
  await page.evaluate((o) => {
    const D = window.__dorokei;
    D.freeze(true);
    const g = D.game;
    const p = g.player;
    if (o.others) {
      let i = 0;
      for (const a of g.agents) {
        if (a === p) continue;
        const spot = o.others[i++ % o.others.length];
        a.x = spot[0];
        a.z = spot[1];
        a.y = spot[2] || 0;
        a.level = spot[2] ? 1 : 0;
        a.state = 'free';
        a.dir = spot[3] ?? 0;
      }
    }
    if (o.player) {
      p.x = o.player[0];
      p.z = o.player[1];
      p.y = o.player[2] || 0;
      p.level = o.player[2] ? 1 : 0;
      p.dir = o.player[3] ?? 0;
    }
    if (o.treasure != null) {
      const t = g.treasures[o.treasure];
      if (t) {
        t.x = o.player[0];
        t.z = o.player[1] + 1.2;
        t.y = o.player[2] || 0;
        t.state = 'vault';
      }
    }
    D.world.setView('follow');
    if (o.pitch == null) D.world.resetMatchCamera(p, o.yaw ?? 0);
    else D.world.resetMatchCamera(p, o.yaw ?? 0, o.pitch);
    D.world.snapCamera();
  }, opts);
}

async function shoot(page, file, wait = 700) {
  await page.evaluate(() => {
    const w = window.__dorokei?.world;
    if (!w) return;
    w.snapCamera();
    w.render();
  });
  await page.waitForTimeout(wait);
  await page.evaluate(() => {
    const w = window.__dorokei?.world;
    w?.snapCamera();
    w?.render();
  });
  const camState = await page.evaluate(() => {
    const D = window.__dorokei;
    const w = D?.world;
    if (!w) return null;
    const p = D.game?.player;
    return {
      stage: D.game?.stage,
      level: p?.level,
      p: p ? [p.x, p.y, p.z] : null,
      cam: [w.camera.position.x, w.camera.position.y, w.camera.position.z],
      ceil: p ? w.ceilingAt(p) : null,
    };
  });
  console.log('cam', file, JSON.stringify(camState));
  const target = path.join(OUT_DIR, file);
  // ヘッドレス（SwiftShader）では WebGL のコンテキストが落ちて真っ白で撮れることがある。
  // 画面の数点を読み、真っ白なら待って撮り直す。
  for (let attempt = 0; attempt < 4; attempt++) {
    const blank = await page.evaluate(() => {
      const w = window.__dorokei?.world;
      if (!w) return true;
      w.snapCamera();
      w.render();
      const gl = w.renderer.getContext();
      const W = gl.drawingBufferWidth;
      const H = gl.drawingBufferHeight;
      const buf = new Uint8Array(4);
      let white = 0;
      let n = 0;
      for (const fx of [0.2, 0.5, 0.8]) {
        for (const fy of [0.2, 0.5, 0.8]) {
          gl.readPixels(Math.floor(W * fx), Math.floor(H * fy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          n++;
          if (buf[0] > 246 && buf[1] > 246 && buf[2] > 246) white++;
        }
      }
      return white >= n - 1;
    });
    await page.screenshot({ path: target });
    if (!blank) break;
    console.warn(`retake ${file} (blank frame)`);
    await page.waitForTimeout(1200);
  }
  console.log('shot:', target);
}

/** コンテキストを解放してから閉じる（次のシーンのために GPU を空ける） */
async function closePage(page) {
  await page.evaluate(() => {
    try {
      const r = window.__dorokei?.world?.renderer;
      r?.dispose?.();
      r?.forceContextLoss?.();
    } catch {
      /* すでに落ちている */
    }
  });
  await page.waitForTimeout(250);
  await page.close();
}

// ---- 1. 昼の街（HUD あり・実機と同じ縦持ち） --------------------------------
if (want('01')) {
  const page = await openPage('?demo=1&stage=city&seed=7&warp=26&pro=1', PHONE);
  await stage(page, { player: [0, 26, 0, 0] });
  await shoot(page, '01-day-street.png');
  await closePage(page);
}

// ---- 2. 夜の街（HUD あり） --------------------------------------------------
if (want('02')) {
  const page = await openPage('?demo=1&pro=1&stage=night&seed=7&warp=40', PHONE);
  await stage(page, { player: [0, 26, 0, 0] });
  await shoot(page, '02-night-street.png');
  await closePage(page);
}

// ---- 3. 夜の街：歩道橋の入口（西側スロープの前） ----------------------------
if (want('03')) {
  const page = await openPage('?demo=1&pro=1&stage=night&seed=7&warp=40', PHONE);
  // 昇り口の全景（スロープ・BRIDGE 看板・空いた東レーン）
  await stage(page, { player: [-4.4, -40, 0, 0], yaw: -1.9, pitch: 0.92 });
  await shoot(page, '03-night-bridge-entrance.png');
  await closePage(page);
}

// ---- 4. 夜の街：歩道橋の上（デッキ） ----------------------------------------
if (want('04')) {
  const page = await openPage('?demo=1&pro=1&stage=night&seed=7&warp=40', PHONE);
  await stage(page, { player: [0, 12, 2.6, 0] });
  await shoot(page, '04-night-bridge-deck.png');
  await closePage(page);
}

// ---- 5. 夜の街：歩道橋の下（高架下の通り抜け） ------------------------------
if (want('05')) {
  const page = await openPage('?demo=1&pro=1&stage=night&seed=7&warp=40', PHONE);
  await stage(page, { player: [1.6, -24, 0, 0] });
  await shoot(page, '05-night-under-bridge.png');
  await closePage(page);
}

// ---- 6. 夜の街：キャラと歩道橋のクリアランス（真横から） --------------------
if (want('06')) {
  const page = await openPage('?demo=1&pro=1&stage=night&seed=7&warp=40', PHONE);
  await stage(page, { player: [1.2, -18, 0, 0], yaw: Math.PI / 2 });
  await shoot(page, '06-night-clearance-side.png');
  await closePage(page);
}

// ---- 7. キャラクターの大きさ（キャラ図鑑と同じ固定カメラ・昼） --------------
if (want('07')) {
  const page = await openPage('?chars=1&pro=1&stage=city', PHONE);
  await shoot(page, '07-characters-scale.png');
  await closePage(page);
}

// ---- 8. 横持ちの広い画（空間の広がり） -------------------------------------
if (want('08')) {
  const page = await openPage('?demo=1&stage=city&seed=7&warp=26&pro=1', WIDE);
  await stage(page, { player: [0, 26, 0, 0] });
  await shoot(page, '08-day-wide.png');
  await closePage(page);
}

// ---- 9. スパイ発覚バナー（警察視点・泥棒姿の潜入捜査官） --------------------
if (want('09')) {
  const page = await openPage('?demo=1&pro=1&stage=city&seed=4&team=cop&spy=both&warp=20', PHONE);
  await page.evaluate(() => {
    const D = window.__dorokei;
    D.freeze(true);
    const g = D.game;
    const spy = g.agents.find((a) => a.role === 'thiefSpy') || g.agents.find((a) => a.isSpy);
    const witness = g.agents.find((a) => a !== spy && a.looks === 'thief');
    if (spy) {
      spy.x = -2;
      spy.z = 22;
      g.expose(spy, witness);
    }
    const p = g.player;
    p.x = 2;
    p.z = 18;
    D.world.setView('follow');
    D.world.resetMatchCamera(p, 0);
    D.world.snapCamera();
  });
  await page.waitForTimeout(600);
  await shoot(page, '09-spy-expose-banner.png');
  await closePage(page);
}

await browser.close();
server.close();
const errors = logs.filter((l) => l.startsWith('[pageerror]') || l.includes('WebGL'));
console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
