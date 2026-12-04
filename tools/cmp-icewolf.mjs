// Build 11 — DOROKEI のカメラ・操作が『ICE WOLF』と揃っているかを実ブラウザで確かめる。
//
//   node tools/cmp-icewolf.mjs            … 検証＋比較スクショ
//   ONLY=shots node tools/cmp-icewolf.mjs … スクショだけ
//
// 見るもの:
//   1. カメラの数値（FOV・距離・高さ・見下ろし角・注視点）が ICE WOLF と同じか
//   2. 右ドラッグの感度・可動域・効く場所（右55%だけ）
//   3. 画面の上＝画面の奥（カメラ基準の移動）
//   4. 壁を背にしたとき、カメラが体に寄らず上へ抜ける／建物が透ける
//   5. 比較用スクショ（縦 390×844・横 1280×588）
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';

const PLAYWRIGHT_DIR = process.env.PLAYWRIGHT_DIR || '/workspace/work/dcd-b17/';
const BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH || '/workspace/work/dcd-b17/browsers';
const LIB_DIR = path.resolve(fileURLToPath(new URL('../.browser-libs/usr/lib/x86_64-linux-gnu', import.meta.url)));
process.env.PLAYWRIGHT_BROWSERS_PATH = BROWSERS;
process.env.LD_LIBRARY_PATH = [LIB_DIR, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');

const require = createRequire(PLAYWRIGHT_DIR);
const { chromium } = require('playwright');

const OUT_DIR = path.resolve(fileURLToPath(new URL('../../../downloads/dorokei-icewolf-sync/', import.meta.url)));
await mkdir(OUT_DIR, { recursive: true });

const ONLY = process.env.ONLY || '';
const want = (k) => !ONLY || ONLY.split(',').includes(k);

let fails = 0;
function check(ok, msg) {
  if (ok) console.log(`ok: ${msg}`);
  else {
    fails += 1;
    console.error(`FAIL: ${msg}`);
  }
}
const near = (a, b, tol = 0.02) => Math.abs(a - b) <= tol;

const port = 8937;
const server = await startServer(port);
const LAUNCH = {
  executablePath: path.join(BROWSERS, 'chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'],
};
// SwiftShader は 1 プロセスで何枚も大きな 3D ページを開くと落ちるので、
// セクションごとにブラウザを起動し直す。
let browser = await chromium.launch(LAUNCH);

/** ICE WOLF 1.2.0 Build 44 (src/config.js) の値 — ここが基準。 */
const ICE = {
  fov: { portrait: 76, landscape: 72 },
  distance: 13,
  minimal: 6.2,
  pitch: 0.64,
  pitchMin: 0.28,
  pitchMax: 0.95,
  wallPitchMax: 1.16,
  wallInset: 2.0,
  lookHeight: 0.85,
  orbitSensitivity: 0.0062,
  pitchSensitivity: 0.0042,
  lead: 0.9,
  autoAlignMs: 1300,
  followRate: 9,
  collisionPad: 0.42,
  occludedOpacity: 0.26,
  liftRange: 7,
  lift: 2.2,
  deadZone: 0.16,
  stickRadius: 48,
  lookSlop: 3,
  portraitPull: 1.2,
};

async function freshBrowser() {
  try {
    await browser.close();
  } catch {
    /* already gone */
  }
  browser = await chromium.launch(LAUNCH);
}

async function open(viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/?splash=0&pro=1`, { waitUntil: 'load' });
  await page.waitForTimeout(1100);
  await page.evaluate(() => {
    const D = window.__dorokei;
    D.startGame({ playerRole: 'thief', playerSpy: 'never', spyMode: 'none', seed: 12, duration: 300 });
    const g = D.game;
    const p = g.player;
    p.state = 'free';
    p.x = 0;
    p.z = 28;
    p.dir = 0;
    // 仲間と警官は遠くへ（撮影の邪魔をしない）
    let spot = 0;
    for (const a of g.agents) {
      if (a === p) continue;
      a.x = -70 + (spot % 3) * 3;
      a.z = 70 - Math.floor(spot / 3) * 3;
      a.state = 'free';
      spot++;
    }
    const w = D.world;
    w.resetMatchCamera(p, 0);
    for (let i = 0; i < 90; i++) w.update(g, 1 / 60);
    w.render();
  });
  return { page, errors };
}

const camInfo = (page) => page.evaluate(() => {
  const w = window.__dorokei.world;
  const p = window.__dorokei.game.player;
  const c = w.camera;
  const pivotY = (p.y || 0) + 0.85;
  return {
    fov: c.fov,
    aspect: +c.aspect.toFixed(3),
    camDist: +w.camDist.toFixed(2),
    flat: +Math.hypot(c.position.x - p.x, c.position.z - p.z).toFixed(2),
    camY: +c.position.y.toFixed(2),
    pivotY: +pivotY.toFixed(2),
    pitchDeg: +((Math.atan2(c.position.y - pivotY, Math.hypot(c.position.x - p.x, c.position.z - p.z)) * 180) / Math.PI).toFixed(1),
    camPitch: +w.camPitch.toFixed(3),
    camYaw: +w.camYaw.toFixed(3),
    lookY: +w.camTarget.y.toFixed(2),
  };
});

// --------------------------------------------------------------- 1. 数値
for (const [name, viewport] of Object.entries({ portrait: { width: 390, height: 844 }, landscape: { width: 1280, height: 588 } })) {
  const { page, errors } = await open(viewport);
  const info = await camInfo(page);
  const fov = ICE.fov[name];
  const wantDist = ICE.distance * (name === 'portrait' ? ICE.portraitPull : 1);
  console.log(name, JSON.stringify(info));
  check(info.fov === fov, `${name}: FOV ${info.fov} (=ICE WOLF ${fov})`);
  check(near(info.camDist, wantDist, 0.05), `${name}: ブーム ${info.camDist}m (=ICE WOLF ${wantDist})`);
  check(near(info.camPitch, ICE.pitch, 0.001), `${name}: 見下ろし角 ${info.camPitch}rad`);
  const iceCamY = name === 'portrait' ? 10.16 : 8.61; // ICE WOLF を同じ条件で測った実測値
  check(near(info.camY, iceCamY, 0.06), `${name}: カメラ高さ ${info.camY}m (=ICE WOLF ${iceCamY})`);
  check(near(info.lookY, 0.75, 0.01), `${name}: 注視点の高さ ${info.lookY}m`);
  check(errors.length === 0, `${name}: JS エラーなし${errors.length ? ` (${errors[0]})` : ''}`);

  if (want('shots')) {
    await page.screenshot({ path: path.join(OUT_DIR, `dorokei-b11-${name}-chase.png`) });
    // 90 度回した横からの画
    await page.evaluate(() => {
      const w = window.__dorokei.world;
      w.camYaw += Math.PI / 2;
      for (let i = 0; i < 60; i++) w.update(window.__dorokei.game, 1 / 60);
      w.render();
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(OUT_DIR, `dorokei-b11-${name}-side.png`) });
  }
  await page.close();
  await freshBrowser();
}

// ------------------------------------------------- 2. ドラッグの感度・範囲
{
  const { page } = await open({ width: 390, height: 844 });
  const before = await page.evaluate(() => window.__dorokei.world.camYaw);
  // 右側（88% 位置）で 100px 右へ
  await page.mouse.move(344, 420);
  await page.mouse.down();
  await page.mouse.move(444, 420, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  const after = await page.evaluate(() => window.__dorokei.world.camYaw);
  check(near(Math.abs(after - before), 100 * ICE.orbitSensitivity, 0.02), `右ドラッグ 100px で ${Math.abs(after - before).toFixed(3)}rad (=ICE WOLF 0.62)`);
  check(after < before, '右へドラッグすると視点が右へ回る（camYaw が減る）');

  // 左側（20% 位置）では回らない（ICE WOLF は左半分＝移動）
  const b2 = await page.evaluate(() => window.__dorokei.world.camYaw);
  await page.mouse.move(78, 420);
  await page.mouse.down();
  await page.mouse.move(178, 420, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  const a2 = await page.evaluate(() => window.__dorokei.world.camYaw);
  check(near(a2, b2, 0.001), '左半分のドラッグではカメラは回らない');

  // 3px 未満は動かさない（lookSlop）
  const b3 = await page.evaluate(() => window.__dorokei.world.camYaw);
  await page.mouse.move(344, 300);
  await page.mouse.down();
  await page.mouse.move(346, 300);
  await page.mouse.up();
  await page.waitForTimeout(80);
  const a3 = await page.evaluate(() => window.__dorokei.world.camYaw);
  check(near(a3, b3, 0.001), '2px のブレではカメラは動かない（lookSlop 3px）');

  // 上下の可動域
  const clamp = await page.evaluate(() => {
    const w = window.__dorokei.world;
    w.orbit(0, 5000);
    const hi = w.camPitch;
    w.orbit(0, -9000);
    const lo = w.camPitch;
    return { hi, lo };
  });
  check(near(clamp.hi, ICE.pitchMax, 0.001) && near(clamp.lo, ICE.pitchMin, 0.001), `見下ろし角の範囲 ${clamp.lo}..${clamp.hi}rad (=ICE WOLF 0.28..0.95)`);
  await page.close();
  await freshBrowser();
}

// ------------------------------------------------- 3. カメラ基準の移動
{
  const { page } = await open({ width: 390, height: 844 });
  const res = await page.evaluate(() => {
    const w = window.__dorokei.world;
    const g = window.__dorokei.game;
    const p = g.player;
    w.camYaw = Math.PI / 2; // カメラはキャラの +X 側 → 画面の奥は −X
    // スティックを上いっぱい（クライアント座標で中心より 48px 上）
    const rect = document.getElementById('stick').getBoundingClientRect();
    return { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2, x0: p.x, z0: p.z };
  });
  await page.mouse.move(res.cx, res.cy - 48);
  await page.mouse.down();
  await page.waitForTimeout(900);
  const moved = await page.evaluate(() => {
    const g = window.__dorokei.game;
    const p = g.player;
    return { x: p.x, z: p.z, ix: g.input.x, iz: g.input.z };
  });
  await page.mouse.up();
  const dx = moved.x - res.x0;
  const dz = moved.z - res.z0;
  check(dx < -1.2 && Math.abs(dz) < 0.6, `カメラを 90° 回して上へ：画面の奥（−X）へ歩く (dx=${dx.toFixed(2)}, dz=${dz.toFixed(2)})`);
  check(moved.ix < -0.9 && Math.abs(moved.iz) < 0.2, `ゲームへ渡る入力もカメラ基準 (${moved.ix.toFixed(2)}, ${moved.iz.toFixed(2)})`);

  // 下いっぱい → 逆（+X）
  await page.mouse.move(res.cx, res.cy + 48);
  await page.mouse.down();
  await page.waitForTimeout(900);
  const back = await page.evaluate(() => {
    const p = window.__dorokei.game.player;
    return { x: p.x, z: p.z, ix: window.__dorokei.game.input.x };
  });
  await page.mouse.up();
  check(back.ix > 0.9, `下へ倒すと入力が +X になる (${back.ix.toFixed(2)})`);
  check(back.x - moved.x > 0.2, `下へ倒すと手前（+X）へ歩く (${(back.x - moved.x).toFixed(2)}m)`);

  // 遊び：中心から 4px では止まったまま（48px × 0.16 = 7.7px）
  const idle = await page.evaluate(() => {
    const g = window.__dorokei.game;
    const p = g.player;
    return { x: p.x, z: p.z };
  });
  await page.mouse.move(res.cx + 4, res.cy);
  await page.mouse.down();
  await page.waitForTimeout(300);
  const still = await page.evaluate(() => {
    const p = window.__dorokei.game.player;
    return { x: p.x, z: p.z };
  });
  await page.mouse.up();
  check(near(still.x, idle.x, 0.05) && near(still.z, idle.z, 0.05), '中心 4px のブレでは歩き出さない（遊び 16%）');
  await page.close();
  await freshBrowser();
}

// ------------------------------------------------- 4. 壁際のカメラ
{
  const { page } = await open({ width: 1280, height: 588 });
  const wall = await page.evaluate(async () => {
    const D = window.__dorokei;
    const w = D.world;
    const g = D.game;
    const p = g.player;
    // 銀行（x=-62,z=-62, 20x14, h=10.5）の南側に立ち、カメラを建物の中へ向ける
    p.x = -62;
    p.z = -50;
    p.y = 0;
    p.dir = Math.PI; // +Z を向く
    p.state = 'free';
    w.camYaw = 0; // カメラは +Z 側…ではなく建物側（−Z）へ置きたいので PI 寄り
    w.camYaw = Math.PI; // カメラは −Z（建物）側
    w.camPitch = 0.64;
    w.wallPitch = 0.64;
    w.camDist = 13;
    w.manualAt = performance.now();
    for (let i = 0; i < 120; i++) w.update(g, 1 / 60);
    w.render();
    const c = w.camera;
    const flat = Math.hypot(c.position.x - p.x, c.position.z - p.z);
    const pivotY = (p.y || 0) + 0.85;
    const dist3d = Math.hypot(flat, c.position.y - pivotY);
    // プレイヤーが画面に入っているか（NDC）
    const v = new (c.position.constructor)(p.x, (p.y || 0) + 0.9, p.z).project(c);
    const bank = w.buildings.find((b) => b.h > 9);
    return {
      flat: +flat.toFixed(2),
      dist3d: +dist3d.toFixed(2),
      camY: +c.position.y.toFixed(2),
      camPitch: +w.camPitch.toFixed(3),
      wallPitch: +w.wallPitch.toFixed(3),
      ndc: { x: +v.x.toFixed(2), y: +v.y.toFixed(2), z: +v.z.toFixed(3) },
      bankFade: bank ? +bank.fade.toFixed(2) : null,
    };
  });
  console.log('wall', JSON.stringify(wall));
  // 建物が背中にあると、寄る代わりに角度が上がる（ICE WOLF の wallPitchMax まで）
  check(wall.wallPitch >= ICE.pitch - 0.001, `壁を背にすると見下ろし角が上がる (${wall.wallPitch}rad)`);
  check(wall.wallPitch <= ICE.wallPitchMax + 0.001, `角度の上限は ${ICE.wallPitchMax}rad まで`);
  // ICE WOLF も壁際では距離を削って高さで買い戻すので、3D の距離で見る
  check(wall.dist3d >= ICE.minimal * 0.95, `体に寄りすぎない（注視点から ${wall.dist3d}m ≥ ${ICE.minimal}m）`);
  check(wall.camY - 0.85 >= 6.5, `壁越しに高い位置から見ている (${wall.camY}m)`);
  check(Math.abs(wall.ndc.x) <= 1 && Math.abs(wall.ndc.y) <= 1, `壁際でも自キャラが画面内 (${wall.ndc.x}, ${wall.ndc.y})`);
  if (want('shots')) await page.screenshot({ path: path.join(OUT_DIR, 'dorokei-b11-landscape-wall.png') });
  await page.close();
}

// ------------------------------------------------- 5. 比較シート
if (want('shots')) {
  console.log('shots →', OUT_DIR);
}

await browser.close();
console.log(fails ? `\n${fails} FAIL` : '\nall camera/control checks passed');
process.exit(fails ? 1 : 0);
