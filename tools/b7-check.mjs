// Build 7 の見た目・UI を実ブラウザで確かめる（レーダー拡大・キャラとタグ拡大・お宝移動の案内）
//   node tools/b7-check.mjs
// 出力: downloads/dorokei-b7-*.png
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
const port = 8917;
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

const logs = [];
const problems = [];
const check = (ok, msg) => {
  if (ok) console.log('OK  :', msg);
  else {
    console.log('FAIL:', msg);
    problems.push(msg);
  }
};

async function openPage(viewport, scale = 2) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
  page.on('console', (m) => {
    if (m.type() === 'error') logs.push(`[console] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  return page;
}

/** 画面上の要素の矩形を取る（重なり判定用） */
async function rects(page) {
  return page.evaluate(() => {
    const ids = ['hud', 'minimap', 'treasureNotice', 'eventFeed', 'roleCard'];
    const out = {};
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      out[id] = { x: r.x, y: r.y, w: r.width, h: r.height, hidden: el.classList.contains('hidden') };
    }
    const radar = document.querySelector('.radar')?.getBoundingClientRect();
    if (radar) out.radar = { x: radar.x, y: radar.y, w: radar.width, h: radar.height, hidden: false };
    const stack = document.querySelector('.hud-stack')?.getBoundingClientRect();
    if (stack) out.stack = { x: stack.x, y: stack.y, w: stack.width, h: stack.height, hidden: false };
    return out;
  });
}

const overlap = (a, b) =>
  a && b && !a.hidden && !b.hidden && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ---- 1. 横画面（iPhone 横向き）: レーダー・キャラ・タグ ---------------------
{
  const page = await openPage({ width: 932, height: 430 });
  await page.goto(`${base}?demo=1&team=thief&self=never&spy=both&seed=9&warp=40&hud=1`, {
    waitUntil: 'load',
  });
  await page.waitForTimeout(2200);
  const info = await page.evaluate(() => {
    const { game, world } = window.__dorokei;
    window.__dorokei.freeze(true);
    const p = game.player;
    p.state = 'free';
    p.x = -22;
    p.z = 2;
    p.dir = Math.PI;
    const cop = game.agents.find((a) => a.looks === 'cop' && a.state === 'free');
    if (cop) {
      cop.x = -14.5;
      cop.z = 7;
      cop.dir = Math.atan2(-22 + 14.5, 2 - 7);
    }
    const mate = game.agents.find((a) => a !== p && a.role === 'thief' && a.state === 'free');
    if (mate) {
      mate.x = -27.5;
      mate.z = -3;
      mate.dir = Math.PI * 0.8;
    }
    const t0 = game.treasures.find((t) => t.state === 'vault') || game.treasures[0];
    t0.state = 'carried';
    t0.carrier = p.id;
    p.carrying = t0.id;
    world.setView('follow');
    world.snapCamera();
    // キャラと頭上タグの実サイズ（グループの拡大率とスプライトのスケール）
    const chars = [...world.chars.values()].filter((g) => g.visible);
    // 牢屋に入っているキャラは 0.92 倍なので、自由に動いているキャラで測る
    const free = game.agents.find((a) => a.state === 'free');
    const sample = free ? world.chars.get(free.id) : chars[0];
    const tags = chars.map((g) => ({ text: g.userData.tagText, s: g.userData.tag.scale.toArray() }));
    return {
      roles: { role: p.role, team: p.team },
      charScale: sample ? sample.scale.x : null,
      tags: tags.slice(0, 3),
      minimapCss: document.getElementById('minimap').getBoundingClientRect().width,
      counts: game.counts(),
    };
  });
  // 1フレーム進めて（フリーズ中でも world.update は回る）拡大率を読み直す
  await page.waitForTimeout(200);
  info.charScale = await page.evaluate(() => {
    const { world } = window.__dorokei;
    return Math.max(...[...world.chars.values()].map((g) => g.scale.x));
  });
  console.log('横画面:', JSON.stringify(info));
  check(info.charScale > 1.1, `キャラが拡大されている (${info.charScale})`);
  check(info.tags.every((t) => t.s[0] >= 0.9), '頭上タグが拡大されている');
  check(info.minimapCss >= 150, `レーダーが広い (${info.minimapCss}px)`);

  const r = await rects(page);
  check(!overlap(r.stack, r.radar), '横画面: HUD とレーダーが重ならない');
  await page.screenshot({ path: path.join(OUT_DIR, 'dorokei-b7-play.png') });
  console.log('shot:', path.join(OUT_DIR, 'dorokei-b7-play.png'));
  await page.close();
}

// ---- 2. 縦画面（iPhone 縦向き）: HUD・レーダー・案内の重なり ---------------
{
  const page = await openPage({ width: 430, height: 932 });
  await page.goto(`${base}?demo=1&team=cop&self=never&spy=both&seed=3&warp=25&hud=1`, {
    waitUntil: 'load',
  });
  await page.waitForTimeout(2200);
  const info = await page.evaluate(() => {
    const { game, world } = window.__dorokei;
    // 30秒お宝移動の案内を実際に出して、位置を測る
    game.relocateVaultTreasures();
    world.snapCamera();
    return {
      minimapCss: document.getElementById('minimap').getBoundingClientRect().width,
      relocations: game.stats.relocations,
    };
  });
  await page.waitForTimeout(400);
  const r = await rects(page);
  console.log('縦画面:', JSON.stringify({ ...info, notice: r.treasureNotice || null }));
  check(!overlap(r.stack, r.radar), '縦画面: HUD とレーダーが重ならない');
  check(!overlap(r.stack, r.treasureNotice), '縦画面: 案内が HUD に重ならない（画面中央も塞がない）');
  check(!overlap(r.radar, r.treasureNotice), '縦画面: 案内がレーダーに重ならない');
  check(info.minimapCss >= 160, `縦画面のレーダーが広い (${info.minimapCss}px)`);
  const text = await page.evaluate(() => document.getElementById('treasureNotice').textContent);
  check(/お宝/.test(text), `案内の文言が出ている (${text})`);
  await page.screenshot({ path: path.join(OUT_DIR, 'dorokei-b7-portrait.png') });
  console.log('shot:', path.join(OUT_DIR, 'dorokei-b7-portrait.png'));
  await page.close();
}

// ---- 3. 30秒ごとのお宝移動と案内（実時間で回す） ---------------------------
{
  const page = await openPage({ width: 932, height: 430 });
  await page.goto(`${base}?demo=1&seed=21&duration=900`, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const before = await page.evaluate(() => {
    const g = window.__dorokei.game;
    return { t: g.t, spots: g.treasures.map((t) => t.spot), relocations: g.stats.relocations };
  });
  // 30秒ぶんを早送り（フレームを回す）
  await page.evaluate(() => {
    const g = window.__dorokei.game;
    g.stepSeconds(31);
  });
  const after = await page.evaluate(() => {
    const g = window.__dorokei.game;
    return {
      spots: g.treasures.map((t) => t.spot),
      states: g.treasures.map((t) => t.state),
      relocations: g.stats.relocations,
      notice: document.getElementById('treasureNotice').textContent,
      events: g.events.filter((e) => e.type === 'relocate').length,
    };
  });
  console.log('移動:', JSON.stringify({ before, after }));
  check(after.relocations === before.relocations + 1, '30秒で1回お宝が移動する');
  check(
    after.spots.some((s, i) => s !== before.spots[i] || after.states[i] !== 'vault'),
    'お宝の位置が変わっている（盗まれ中のものは動かさない）',
  );
  await page.waitForTimeout(120);
  check(/お宝/.test(after.notice), `移動の案内が画面に出ている (${after.notice})`);
  await page.screenshot({ path: path.join(OUT_DIR, 'dorokei-b7-move.png') });
  console.log('shot:', path.join(OUT_DIR, 'dorokei-b7-move.png'));
  await page.close();
}

// ---- 4. AI の移動の安定性（ブラウザ上で 40 秒回して反転を数える） ----------
{
  const page = await openPage({ width: 932, height: 430 });
  await page.goto(`${base}?demo=1&seed=31&duration=600`, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const run = await page.evaluate(() => {
    const { game } = window.__dorokei;
    window.__dorokei.freeze(true); // rAF のステップを止めて、自分で1フレームずつ回す
    const hist = new Map();
    let flips = 0;
    let frames = 0;
    for (let f = 0; f < 60 * 40 && game.phase === 'playing'; f++) {
      const before = game.agents.map((a) => ({ a, x: a.x, z: a.z, state: a.state }));
      game.step(1 / 60);
      for (const b of before) {
        const a = b.a;
        const h = hist.get(a.id) || [];
        if (b.state !== 'free' || a.state !== 'free' || a.hidden) {
          hist.set(a.id, []);
          continue;
        }
        frames++;
        const moved = Math.hypot(a.x - b.x, a.z - b.z);
        if (moved < 0.06) {
          hist.set(a.id, []);
          continue;
        }
        const dx = (a.x - b.x) / moved;
        const dz = (a.z - b.z) / moved;
        const prev = h[h.length - 1];
        if (prev && prev.dx * dx + prev.dz * dz < -0.5) flips++;
        h.push({ dx, dz });
        while (h.length > 4) h.shift();
        hist.set(a.id, h);
      }
    }
    return { flips, frames, minutes: frames / 60 / 60, phase: game.phase };
  });
  const perMin = run.flips / Math.max(run.minutes, 1e-9);
  console.log('AI 安定性:', JSON.stringify({ ...run, flipsPerMin: +perMin.toFixed(1) }));
  check(run.frames > 60 * 30, `AI を十分に回せていない (${run.frames})`);
  check(perMin < 22, `CPU の反転が多い (${perMin.toFixed(1)}/分)`);
  await page.screenshot({ path: path.join(OUT_DIR, 'dorokei-b7-ai.png') });
  await page.close();
}

console.log('\n=== ブラウザのエラー ===');
console.log(logs.length ? logs.slice(0, 10).join('\n') : 'なし');
check(logs.length === 0, 'ページエラーがない');

await browser.close();
await server.close?.();
console.log(problems.length ? `\n未解決: ${problems.length}件` : '\nすべて確認できました');
process.exit(problems.length ? 1 : 0);
