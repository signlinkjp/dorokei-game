// Build 10 の実ブラウザ検証＋代表スクショ
//   node tools/b10-e2e.mjs
//   - タイトル／3Dプレイ／右ドラッグのオービットカメラ／近接コンテキストボタン
//   - 過半数ルール・4人戦 2vs2・行動目撃型スパイ発覚バナー
//   - 泥棒スパイの元台座ナビ（光る台座）
//   - 全5ステージの読み込みと CPU のもたつき
//   - downloads/dorokei-roblox-preview/ に代表スクショ4枚
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';

const PLAYWRIGHT_DIR = process.env.PLAYWRIGHT_DIR || '/workspace/work/dcd-b17/';
const BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH || '/workspace/.cache/ms-playwright';
const LIB_DIR = path.resolve(fileURLToPath(new URL('../.browser-libs/usr/lib/x86_64-linux-gnu', import.meta.url)));
process.env.PLAYWRIGHT_BROWSERS_PATH = BROWSERS;
process.env.LD_LIBRARY_PATH = [LIB_DIR, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');

const require = createRequire(PLAYWRIGHT_DIR);
const { chromium } = require('playwright');

const OUT_DIR = path.resolve(fileURLToPath(new URL('../../../downloads/dorokei-roblox-preview/', import.meta.url)));
await mkdir(OUT_DIR, { recursive: true });

const port = 8917;
const server = await startServer(port);
const base = `http://127.0.0.1:${port}/`;
const browser = await chromium.launch({
  executablePath: path.join(BROWSERS, 'chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'],
});

const errors = [];
let fails = 0;
function check(ok, msg) {
  if (!ok) {
    fails += 1;
    console.error(`FAIL: ${msg}`);
  } else {
    console.log(`ok: ${msg}`);
  }
}

const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

page.setDefaultTimeout(60000);
await page.goto(`${base}?splash=0&pro=1`, { waitUntil: 'load' });
await page.waitForTimeout(1400);

check(
  (await page.evaluate(() => document.querySelector('.version')?.textContent || '')).match(/Build (1[012])/),
  'タイトルが Build 10〜12 表記',
);
check(await page.evaluate(() => !!document.getElementById('spyBanner')), 'スパイ発覚バナーがある');
check(await page.evaluate(() => !!document.getElementById('rulePick')), 'お宝の勝ち条件の設定がある');

// ---- タイトルのスクショ ----
await page.screenshot({ path: path.join(OUT_DIR, '01-title.png'), animations: 'disabled', timeout: 60000 });

// ---- ゲーム開始（泥棒・3人称）----
await page.evaluate(() => {
  window.__dorokei.startGame({ playerRole: 'thief', playerSpy: 'never', spyMode: 'none', seed: 12, duration: 300 });
});
await page.waitForTimeout(900);
const play = await page.evaluate(() => {
  const g = window.__dorokei.game;
  const w = window.__dorokei.world;
  const p = g.player;
  // 撮影用に、大通り（x=0）で警官と泥棒が向き合う場面を作る
  window.__dorokei.freeze(true);
  p.state = 'free';
  p.x = 0;
  p.z = 28;
  p.dir = 0;
  const cop = g.agents.find((a) => a.role === 'cop');
  const mate = g.agents.find((a) => a.role === 'thief' && a !== p);
  let spot = 0;
  for (const a of g.agents) {
    if (a === p || a === cop || a === mate) continue;
    a.x = -70 + (spot % 3) * 3;
    a.z = 70 - Math.floor(spot / 3) * 3;
    spot++;
  }
  if (cop) {
    cop.state = 'free';
    cop.x = -3.2;
    cop.z = 34;
    cop.dir = Math.PI;
  }
  if (mate) {
    mate.state = 'free';
    mate.x = 3.0;
    mate.z = 33.5;
    mate.dir = 0.4;
  }
  w.camYaw = Math.PI;
  w.camPitch = 0.35;
  w.snapCamera();
  for (let i = 0; i < 40; i++) w.update(g, 1 / 60);
  return {
    role: p.role,
    required: g.cfg.treasureRequired,
    loot: g.treasures.length,
    camDist: +w.camera.position.distanceTo(new (w.camera.position.constructor)(p.x, (p.y || 0) + 1.2, p.z)).toFixed(2),
    charScale: w.chars.get(p.id)?.scale.x,
    studs: !!w.scene.children.find((o) => o.material?.map?.image?.width === 128),
  };
});
check(play.role === 'thief', '泥棒で開始');
check(play.required === 3 && play.loot === 5, `8人戦は5個中3個で泥棒勝ち (${play.required}/${play.loot})`);
check(play.camDist >= 6.2, `カメラが6.2m以上離れている (${play.camDist}m)`);
// Build 12: キャラは ICE WOLF 級まで縮小（0.78）
check(play.charScale > 0.7 && play.charScale <= 0.85, `キャラがブロックトイのスケール (${play.charScale})`);
check(play.studs, 'スタッド床のテクスチャがある');
await page.evaluate(() => window.__dorokei.world.render());
await page.screenshot({ path: path.join(OUT_DIR, '02-play-third-person.png'), animations: 'disabled', timeout: 60000 });
await page.evaluate(() => window.__dorokei.freeze(false));

// ---- 右ドラッグでカメラが回る ----
const camA = await page.evaluate(() => ({
  yaw: window.__dorokei.world.camYaw,
  x: window.__dorokei.world.camera.position.x,
  z: window.__dorokei.world.camera.position.z,
}));
await page.mouse.move(980, 380);
await page.mouse.down();
await page.mouse.move(1120, 430, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(120);
const camB = await page.evaluate(() => {
  const w = window.__dorokei.world;
  const g = window.__dorokei.game;
  const p = g.player;
  for (let i = 0; i < 12; i++) w.update(g, 1 / 60);
  const b = w.map.bounds;
  const d = Math.hypot(w.camera.position.x - p.x, w.camera.position.z - p.z);
  return {
    yaw: w.camYaw,
    dist: +w.camera.position.distanceTo(new (w.camera.position.constructor)(p.x, 1.2, p.z)).toFixed(2),
    inBounds:
      w.camera.position.x > b.minX && w.camera.position.x < b.maxX && w.camera.position.z > b.minZ && w.camera.position.z < b.maxZ,
  };
});
check(Math.abs(camB.yaw - camA.yaw) > 0.15, `右ドラッグでカメラが回る (${camA.yaw.toFixed(2)} → ${camB.yaw.toFixed(2)})`);
check(camB.dist >= 6.2, `回転後もカメラが6.2m以上 (${camB.dist}m)`);
check(camB.inBounds, 'カメラが会場の中に収まっている');

// ---- 画面タッチ操作：右側ドラッグはカメラ、左側は移動 ----
const touchCam = await page.evaluate(() => {
  window.__dorokei.setControlMode('touch');
  return { yaw: window.__dorokei.world.camYaw, mode: window.__dorokei.controlMode };
});
await page.mouse.move(1000, 420);
await page.mouse.down();
await page.mouse.move(1120, 440, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(120);
const touchRight = await page.evaluate(() => window.__dorokei.world.camYaw);
check(Math.abs(touchRight - touchCam.yaw) > 0.1, `画面タッチの右ドラッグでカメラが回る (${touchRight.toFixed(2)})`);
await page.evaluate(() => {
  window.__dorokei.world.camYaw = Math.PI;
});
await page.mouse.move(220, 420);
await page.mouse.down();
await page.mouse.move(300, 420, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(120);
const touchLeft = await page.evaluate(() => ({ yaw: window.__dorokei.world.camYaw, moved: window.__dorokei.game.input.x }));
check(Math.abs(touchLeft.yaw - Math.PI) < 0.05, `画面タッチの左ドラッグではカメラが回らない (${touchLeft.yaw.toFixed(2)})`);
await page.evaluate(() => window.__dorokei.setControlMode('stick'));

// ---- 近接コンテキストボタン ----
const ctx = await page.evaluate(async () => {
  const g = window.__dorokei.game;
  const p = g.player;
  const bush = g.map.bushes[0];
  p.x = bush.x;
  p.z = bush.z;
  p.hideCd = 0;
  for (let i = 0; i < 50; i++) {
    if (!document.getElementById('actionBtn').className.includes('idle')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const nearBush = { text: document.getElementById('actionBtn').textContent, cls: document.getElementById('actionBtn').className };
  p.x = 0;
  p.z = 30;
  for (let i = 0; i < 50; i++) {
    if (document.getElementById('actionBtn').className.includes('idle')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const empty = { text: document.getElementById('actionBtn').textContent, cls: document.getElementById('actionBtn').className };
  return { nearBush, empty };
});
check(!ctx.nearBush.cls.includes('idle') && /かくれる|Hide/.test(ctx.nearBush.text), `茂みでコンテキストボタン（かくれる）が出る (${ctx.nearBush.text})`);
check(ctx.empty.cls.includes('idle'), `何もない所ではボタンが引っ込む (${ctx.empty.cls})`);

// ---- 過半数ルール（3/5で泥棒勝ち）----
const win = await page.evaluate(async () => {
  const g = window.__dorokei.game;
  g.treasures[0].state = 'secured';
  g.treasures[1].state = 'secured';
  g.checkWin();
  const before = g.phase;
  g.treasures[2].state = 'secured';
  g.checkWin();
  for (let i = 0; i < 60; i++) {
    if (!document.getElementById('result').classList.contains('hidden')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    before,
    phase: g.phase,
    winner: g.winner,
    reason: g.reason,
    result: document.getElementById('resultTitle').textContent,
    kicked: document.getElementById('result').classList.contains('hidden'),
  };
});
check(win.before === 'playing', '2/5では決着しない');
check(win.phase === 'ended' && win.winner === 'thieves', '3/5で泥棒の勝ちになる');
check(/過半数/.test(win.reason), `決着理由が過半数 (${win.reason})`);
check(/泥棒|Thieves/.test(win.result) && !win.kicked, 'リザルトに泥棒勝利が出る');

// ---- 4人戦 2vs2 ----
const four = await page.evaluate(() => {
  window.__dorokei.startGame({ players: 4, playerRole: 'cop', playerSpy: 'never', spyMode: 'none', seed: 4 });
  const g = window.__dorokei.game;
  return {
    split: g.split,
    required: g.cfg.treasureRequired,
    loot: g.treasures.length,
    note: document.getElementById('sizeNote').textContent,
  };
});
check(four.split.cops === 2 && four.split.thieves === 2, `4人戦が2vs2 (${JSON.stringify(four.split)})`);
check(four.required === 2 && four.loot === 3, `4人戦が3個中2個 (${four.required}/${four.loot})`);

// ---- 行動目撃型スパイ発覚＋全体バナー ----
const exposed = await page.evaluate(async () => {
  const d = window.__dorokei;
  d.startGame({ players: 8, playerRole: 'cop', playerSpy: 'always', spyMode: 'both', seed: 31 });
  const g = d.game;
  const spy = g.player;
  const realCop = g.agents.find((a) => a.role === 'cop' && !a.isSpy);
  const thief = g.agents.find((a) => a.role === 'thief');
  for (const a of g.agents) {
    if (a !== spy && a !== realCop && a !== thief) {
      a.x = 72;
      a.z = 72;
    }
  }
  const slot = g.freeJailSlot();
  thief.state = 'jailed';
  thief.jailSlot = slot;
  thief.x = g.map.jailSlots[slot].x;
  thief.z = g.map.jailSlots[slot].z;
  spy.x = g.map.jailDoor.x;
  spy.z = g.map.jailDoor.z - 0.6;
  g.setPlayerMove(0, 0);
  g.setAction(true);
  // 0.8秒見られ続ける
  for (let i = 0; i < 55; i++) {
    realCop.x = g.map.jailDoor.x + 2.6;
    realCop.z = g.map.jailDoor.z - 2.6;
    g.step(1 / 60);
  }
  const exposedNow = spy.exposed;
  // HUD がバナーを出すまで待つ（rAF が絞られる環境向けに最大6秒）
  let banner = '';
  for (let i = 0; i < 60; i++) {
    const el = document.getElementById('spyBanner');
    if (!el.classList.contains('hidden') && el.textContent) {
      banner = el.textContent;
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  d.world.camYaw = (spy.dir || 0) + Math.PI;
  d.world.snapCamera();
  for (let i = 0; i < 20; i++) d.world.update(g, 1 / 60);
  return { exposedNow, banner, spyState: spy.state, detain: +spy.detainLeft.toFixed(1) };
});
check(exposed.exposedNow && exposed.spyState === 'detained', '0.6秒見られ続けると発覚する');
check(/スパイ|Spy|発覚|exposed/i.test(exposed.banner), `全体バナーにスパイ発覚が出る (${exposed.banner})`);
await page.evaluate(() => window.__dorokei.world.render());
await page.screenshot({ path: path.join(OUT_DIR, '03-spy-exposed.png'), animations: 'disabled', timeout: 60000 });

// ---- 泥棒スパイ：ゲートのお宝を元の台座へ（光るナビ）----
const pedestal = await page.evaluate(async () => {
  const d = window.__dorokei;
  d.startGame({ players: 8, playerRole: 'thief', playerSpy: 'always', spyMode: 'thieves', seed: 44 });
  const g = d.game;
  const w = d.world;
  const spy = g.player;
  if (spy.role !== 'thiefSpy') return { role: spy.role };
  const t0 = g.treasures[0];
  t0.state = 'secured';
  t0.x = g.map.gate.x;
  t0.z = g.map.gate.z + 1;
  for (const a of g.agents) if (a !== spy) { a.x = 72; a.z = 72; }
  spy.x = g.map.gate.x;
  spy.z = g.map.gate.z + 1;
  g.setPlayerMove(0, 0);
  g.setAction(true);
  g.setAction(false);
  const picked = spy.carrying === t0.id;
  // 台座へ歩く代わりに位置を移して、光るナビと「戻す」ボタンを確認
  spy.x = t0.home.x;
  spy.z = t0.home.z;
  w.camYaw = Math.PI * 0.75;
  w.camPitch = 0.38;
  w.snapCamera();
  for (let i = 0; i < 30; i++) w.update(g, 1 / 60);
  await new Promise((r) => setTimeout(r, 700));
  const nav = { visible: !!w.pedestalNav?.visible, x: +w.pedestalNav?.position.x.toFixed(1) };
  const btn = document.getElementById('actionBtn');
  const label = { text: btn.textContent, cls: btn.className };
  return { role: spy.role, picked, nav, label, home: t0.home, state: t0.state };
});
check(pedestal.role === 'thiefSpy', '泥棒スパイで開始');
check(pedestal.picked, 'ゲートのお宝を拾える');
check(pedestal.nav.visible, '光る台座ナビが出る');
check(/戻す|Put back/.test(pedestal.label.text) && !pedestal.label.cls.includes('idle'), `台座で「戻す」ボタンが出る (${pedestal.label.text})`);
await page.evaluate(() => window.__dorokei.world.render());
await page.screenshot({ path: path.join(OUT_DIR, '04-thief-spy-pedestal.png'), animations: 'disabled', timeout: 60000 });

// ---- あそびかた（新しい条件が全言語で読める）----
const howto = await page.evaluate(() => {
  const d = window.__dorokei;
  d.startGame({ players: 8, playerRole: 'auto', spyMode: 'both', seed: 5 });
  d.openModal('howto');
  const jaText = document.querySelector('[data-panel="howto"]').textContent;
  const out = { ja: /5\.5m/.test(jaText) && /0\.6秒/.test(jaText) && /過半数/.test(jaText) };
  const sel = document.getElementById('langSelect');
  sel.value = 'en';
  sel.dispatchEvent(new Event('change'));
  const enText = document.querySelector('[data-panel="howto"]').textContent;
  out.en = /5\.5m/.test(enText) && /0\.6s/.test(enText) && /more than half/i.test(enText);
  // ハード（全確保）に切り替えると表示が変わる
  document.querySelector('#rulePick .seg-btn[data-rule="all"]').click();
  out.goalHard = document.getElementById('lootGoal').textContent;
  document.querySelector('#rulePick .seg-btn[data-rule="majority"]').click();
  out.goalMajority = document.getElementById('lootGoal').textContent;
  sel.value = 'ja';
  sel.dispatchEvent(new Event('change'));
  d.closeModal();
  return out;
});
check(howto.ja, 'あそびかた（日本語）に5.5m・0.6秒・過半数が出る');
check(howto.en, 'あそびかた（英語）に5.5m・0.6s・more than half が出る');
check(howto.goalHard === '5/5' && howto.goalMajority === '3/5', `勝ち条件の切替で表示が変わる (${howto.goalHard} / ${howto.goalMajority})`);

// ---- 全5ステージ：読み込みとCPU（壁・スロープ）----
const stages = await page.evaluate(async () => {
  const d = window.__dorokei;
  const out = [];
  for (const id of ['city', 'night', 'beach', 'snow', 'museum']) {
    d.startGame({ stage: id, players: 8, playerRole: 'auto', spyMode: 'both', seed: 77, duration: 200, autoplay: true });
    const g = d.game;
    let stuck = 0;
    const prev = new Map(g.agents.map((a) => [a.id, { x: a.x, z: a.z }]));
    for (let i = 0; i < 30 * 4 && g.phase === 'playing'; i++) {
      g.step(1 / 30);
      if (i % 15 !== 0) continue;
      for (const a of g.agents) {
        if (a.state !== 'free') continue;
        if (a.stuckT > 0.8) stuck++;
      }
    }
    const inBounds = g.agents.every(
      (a) => Number.isFinite(a.x) && a.x > g.map.bounds.minX && a.x < g.map.bounds.maxX && a.z > g.map.bounds.minZ && a.z < g.map.bounds.maxZ,
    );
    const moved = g.agents.some((a) => Math.hypot(a.x - prev.get(a.id).x, a.z - prev.get(a.id).z) > 3);
    out.push({ id, map: g.map.id, stuck, inBounds, moved, phase: g.phase, winner: g.winner });
  }
  return out;
});
for (const s of stages) {
  check(s.map === s.id && s.inBounds && s.moved, `${s.id} ステージが破綻なく動く`);
  check(s.stuck <= 4, `${s.id} で CPU が引っかからない (${s.stuck})`);
}

check(errors.length === 0, `ページエラーなし`);

console.log(`\nB10 E2E ${fails === 0 ? 'OK' : `FAIL (${fails})`}`);
console.log(`スクショ: ${OUT_DIR}`);
await browser.close();
server.close();
process.exit(fails === 0 ? 0 : 1);
