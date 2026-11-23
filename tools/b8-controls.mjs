// Build 8: 操作方法（固定スティック／画面タッチ）の確認（ヘッドレスChromium）
//   node tools/b8-controls.mjs
//   - 設定と ☰ メニューから切り替えられ、localStorage に残る
//   - 画面タッチでは固定スティックが隠れ、押した場所に浮動スティックが出る
//   - 画面タッチでドラッグするとプレイヤーが動く（スティックでは動かない）
import { createRequire } from 'node:module';
import path from 'node:path';
import { startServer } from './serve.mjs';

const PLAYWRIGHT_DIR = process.env.PLAYWRIGHT_DIR || '/workspace/work/dcd-b17/';
const BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH || '/workspace/work/dcd-b17/browsers';
process.env.PLAYWRIGHT_BROWSERS_PATH = BROWSERS;
const LIB_DIR = path.resolve(new URL('../.browser-libs/usr/lib/x86_64-linux-gnu', import.meta.url).pathname);
process.env.LD_LIBRARY_PATH = [LIB_DIR, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
const require = createRequire(PLAYWRIGHT_DIR);
const { chromium } = require('playwright');

const port = 8923;
const server = await startServer(port);
const base = `http://127.0.0.1:${port}/`;
let failed = 0;
const check = (ok, label, extra = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failed++;
};

const browser = await chromium.launch({
  executablePath: path.join(BROWSERS, 'chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'],
});
const errors = [];
const page = await browser.newPage({ viewport: { width: 932, height: 430 } });
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
await page.goto(`${base}?splash=0&pro=1`, { waitUntil: 'load' });
await page.waitForTimeout(2200);

// 1) 設定から「画面タッチ」へ
await page.click('#settingsBtn');
await page.waitForTimeout(250);
await page.click('#controlPick .seg-btn[data-control="touch"]');
await page.waitForTimeout(250);
const afterSetting = await page.evaluate(() => ({
  mode: window.__dorokei.settings.controlMode,
  saved: JSON.parse(localStorage.getItem('dorokei.settings.v1') || '{}').controlMode,
  active: document.querySelector('#controlPick .seg-btn.active')?.dataset.control,
}));
check(afterSetting.mode === 'touch', '設定で「画面タッチ」に切り替わる', JSON.stringify(afterSetting));
check(afterSetting.saved === 'touch', 'localStorage に保存される', afterSetting.saved);
check(afterSetting.active === 'touch', '設定の選択表示が切り替わる', afterSetting.active);

await page.click('#modalClose');
await page.waitForTimeout(150);
await page.click('#startBtn');
await page.waitForTimeout(900);

const started = await page.evaluate(() => {
  const hud = document.getElementById('hud');
  const stick = document.getElementById('stick');
  return {
    playing: !document.getElementById('hud').classList.contains('hidden'),
    touchClass: hud.classList.contains('touch-mode'),
    stickDisplay: stick ? getComputedStyle(stick).display : 'missing',
    phase: window.__dorokei.game?.phase,
  };
});
check(started.playing && started.phase === 'playing', 'ゲームが始まる', JSON.stringify(started));
check(started.touchClass, 'HUD が touch-mode になる');
check(started.stickDisplay === 'none', '固定スティックが隠れる', started.stickDisplay);

// 2) 画面をドラッグ → プレイヤーが動く
const before = await page.evaluate(() => ({ x: window.__dorokei.game.player.x, z: window.__dorokei.game.player.z }));
await page.mouse.move(420, 300);
await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(420 + i * 9, 300, { steps: 1 });
await page.waitForTimeout(700);
const during = await page.evaluate(() => {
  const pad = document.getElementById('touchPad');
  const p = window.__dorokei.game.player;
  return {
    padVisible: !pad.classList.contains('hidden'),
    pointer: window.__dorokei.touchPointer !== null,
    x: p.x,
    z: p.z,
  };
});
await page.mouse.up();
await page.waitForTimeout(200);
const after = await page.evaluate(() => ({
  x: window.__dorokei.game.player.x,
  z: window.__dorokei.game.player.z,
  padHidden: document.getElementById('touchPad').classList.contains('hidden'),
}));
const moved = Math.hypot(after.x - before.x, after.z - before.z);
check(during.padVisible, '押した場所に浮動スティックが出る');
check(during.pointer, '画面タッチの入力を掴んでいる');
check(moved > 1.0, '画面タッチのドラッグでプレイヤーが動く', `moved=${moved.toFixed(2)}m`);
check(after.padHidden, '指を離すと浮動スティックが消える');

// 3) ☰ メニューから「スティック」へ戻す
await page.click('#menuBtn');
await page.waitForTimeout(300);
await page.click('#pauseControl');
await page.waitForTimeout(250);
const backToStick = await page.evaluate(() => ({
  mode: window.__dorokei.settings.controlMode,
  touchClass: document.getElementById('hud').classList.contains('touch-mode'),
  stickDisplay: getComputedStyle(document.getElementById('stick')).display,
  label: document.getElementById('pauseControlLabel').textContent,
}));
check(backToStick.mode === 'stick', '☰ メニューで「スティック」に戻せる', JSON.stringify(backToStick));
check(!backToStick.touchClass && backToStick.stickDisplay !== 'none', '固定スティックが戻る', JSON.stringify(backToStick));
check(backToStick.label.includes('スティック'), 'メニューの表示が今の操作方法を出す', backToStick.label);

await page.click('#pauseResume');
await page.waitForTimeout(300);

// 4) スティックのときは画面ドラッグで動かない
const b2 = await page.evaluate(() => ({ x: window.__dorokei.game.player.x, z: window.__dorokei.game.player.z }));
await page.mouse.move(420, 300);
await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(420 + i * 9, 300, { steps: 1 });
await page.waitForTimeout(600);
await page.mouse.up();
const a2 = await page.evaluate(() => ({ x: window.__dorokei.game.player.x, z: window.__dorokei.game.player.z }));
const movedStick = Math.hypot(a2.x - b2.x, a2.z - b2.z);
check(movedStick < 0.6, 'スティックのときは画面ドラッグで動かない', `moved=${movedStick.toFixed(2)}m`);

// 5) リロードしても設定が残る
await page.reload({ waitUntil: 'load' });
await page.waitForTimeout(1200);
const persisted = await page.evaluate(() => ({
  mode: window.__dorokei.settings.controlMode,
  class: document.getElementById('hud').classList.contains('touch-mode'),
}));
check(persisted.mode === 'stick', 'リロード後も設定が残る', JSON.stringify(persisted));

check(errors.length === 0, 'コンソール/ページエラーなし', errors.slice(0, 3).join(' | '));
await browser.close();
server.close();
console.log(failed === 0 ? 'CONTROLS CHECK: all ok' : `CONTROLS CHECK: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
