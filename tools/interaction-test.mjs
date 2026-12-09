// ブラウザ上の操作系をヘッドレスで確認する（Build 2）
//   タイトル／ステージ／モーダル／設定／移動／視点／ミニマップ／
//   茂みの5秒制限とクールタイム／警察の捜索／サウンド切替／言語切替／リザルト
// 使い方: node tools/interaction-test.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLAYWRIGHT_DIR = process.env.PLAYWRIGHT_DIR || '/workspace/work/dcd-b17/';
const BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH || '/workspace/work/dcd-b17/browsers';
const LIB_DIR = path.resolve(
  fileURLToPath(new URL('../.browser-libs/usr/lib/x86_64-linux-gnu', import.meta.url)),
);
process.env.PLAYWRIGHT_BROWSERS_PATH = BROWSERS;
process.env.LD_LIBRARY_PATH = [LIB_DIR, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');

const require = createRequire(PLAYWRIGHT_DIR);
const { chromium } = require('playwright');
const { startServer } = await import('./serve.mjs');

const port = 8905;
const server = await startServer(port);
const browser = await chromium.launch({
  executablePath: path.join(
    BROWSERS,
    'chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  ),
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(`http://127.0.0.1:${port}/?splash=0`, { waitUntil: "load" });
await page.waitForTimeout(1400);

// Build 6: 退避用ヘルパー。警察と泥棒を同じ座標にまとめて置くと、その場で確保が起きて
// 「本物の泥棒が全員牢屋」になり試合が終わってしまう（＝テストの前提が崩れる）。
// 警察と泥棒は別の角に分けて退避させる。
await page.evaluate(() => {
  window.__parkApart = (g, keep = []) => {
    let copI = 0;
    let thiefI = 0;
    for (const a of g.agents) {
      if (keep.includes(a) || a.state !== 'free') continue;
      if (a.looks === 'cop') {
        a.x = 73 - (copI % 3) * 4;
        a.z = -73 + Math.floor(copI / 3) * 4;
        copI += 1;
      } else {
        a.x = -73 + (thiefI % 3) * 4;
        a.z = -73 + Math.floor(thiefI / 3) * 4;
        thiefI += 1;
      }
      a.path = null;
      a.pathTarget = null;
    }
  };
});

const out = {};
let fail = 0;
const check = (ok, msg) => {
  if (!ok) {
    console.log('FAIL:', msg);
    fail++;
  }
};

// ---- タイトル -------------------------------------------------------------
out.title = await page.evaluate(() => ({
  logo: document.querySelector('.logo .logo-in')?.textContent,
  start: !!document.getElementById('startBtn'),
  minimapVisible: !!document.getElementById('minimap'),
  stages: [...document.querySelectorAll('#stageGrid .stage-card')].map((b) => ({
    id: b.dataset.stage,
    active: b.classList.contains('active'),
    coming: b.classList.contains('coming'),
    locked: b.dataset.locked === '1',
    label: b.querySelector('b')?.textContent,
  })),
  lang: document.documentElement.lang,
}));
check(out.title.logo === 'DOROKEI', 'ロゴが DOROKEI でない');
check(out.title.start, 'スタートボタンがない');
check(out.title.stages.length === 5, 'ステージ選択枠が足りない');
check(out.title.stages.find((s) => s.id === 'city')?.active, 'City が選択されていない');
check(
  out.title.stages.filter((s) => s.locked).length === 4,
  'PRO のステージがロックされていない',
);

// ---- ステージ（ロック中を押すと PRO のシートが出る） ----------------------
await page.click('#stageGrid .stage-card.locked');
await page.waitForTimeout(250);
out.proSheet = await page.evaluate(() => ({
  open: !document.getElementById('proModal').classList.contains('hidden'),
  stages: document.querySelectorAll('#proStageList li').length,
  price: document.getElementById('proPrice')?.textContent,
}));
check(out.proSheet.open && out.proSheet.stages === 4, 'PRO のシートが開かない');
check(/¥|\$|€/.test(out.proSheet.price || ''), 'PRO の価格が出ない');
await page.click('#proClose');
await page.waitForTimeout(200);

// ---- あそびかたモーダル ---------------------------------------------------
await page.click('#howtoBtn');
await page.waitForTimeout(250);
out.howto = await page.evaluate(() => ({
  open: !document.getElementById('modal').classList.contains('hidden'),
  active: document.querySelector('.panel.active')?.dataset.panel,
  flow: document.querySelectorAll('.howto-flow .flow-step').length,
  items: document.querySelectorAll('.howto-list li').length,
}));
check(out.howto.open && out.howto.active === 'howto', 'あそびかたが開かない');
check(out.howto.flow >= 4 && out.howto.items >= 6, 'あそびかたの図解・説明が足りない');
await page.click('#modalClose');
await page.waitForTimeout(200);

// ---- 設定（3分・サウンドOFF） -------------------------------------------
await page.click('#settingsBtn');
await page.waitForTimeout(250);
await page.click('#timePick .seg-btn[data-duration="180"]');
await page.click('#soundPick .seg-btn[data-sound="off"]');
out.settings = await page.evaluate(() => ({
  active: document.querySelector('.panel.active')?.dataset.panel,
  duration: window.__dorokei.settings.duration,
  sound: window.__dorokei.audio.enabled,
  langs: document.querySelectorAll('#langSelect option').length,
  activeTime: document.querySelector('#timePick .seg-btn.active')?.dataset.duration,
}));
check(out.settings.duration === 180, '制限時間の設定が保存されない');
check(out.settings.sound === false, 'サウンドOFFが効かない');
check(out.settings.langs === 14, `言語が14件でない (${out.settings.langs})`);
await page.click('#modalClose');
await page.waitForTimeout(200);

// ---- ゲーム開始（泥棒・スパイなし） ------------------------------------
await page.click('#rolePick .seg-btn[data-role="thief"]');
await page.click('#selfSpyPick .seg-btn[data-self="never"]');
await page.click('#spyPick .seg-btn[data-spy="none"]');
await page.click('#startBtn');
await page.waitForTimeout(900);
// ヘッドレスは rAF が絞られるので、HUD のタイマーが追いつくまで待つ
await page
  .waitForFunction(() => /^3:00|2:5\d/.test(document.getElementById('timerValue').textContent), { timeout: 6000 })
  .catch(() => {});

out.p0 = await page.evaluate(() => {
  const g = window.__dorokei.game;
  const p = g.player;
  return {
    role: p.role,
    x: +p.x.toFixed(2),
    z: +p.z.toFixed(2),
    hud: !document.getElementById('hud').classList.contains('hidden'),
    action: document.getElementById('actionBtn').textContent,
    timer: document.getElementById('timerValue').textContent,
    duration: g.cfg.duration,
  };
});
check(out.p0.hud, 'HUDが出ない');
check(out.p0.role === 'thief', '泥棒で始まらない');
check(out.p0.duration === 180, '選んだ制限時間がゲームに反映されない');
check(/^3:00|2:5\d/.test(out.p0.timer), `タイマー表示がおかしい (${out.p0.timer})`);

// ---- キーボード移動（Build 11: 画面の上＝カメラの奥）-----------------------
const camBefore = await page.evaluate(() => window.__dorokei.world.camYaw);
await page.keyboard.down('ArrowUp');
// ヘッドレスは rAF が絞られることがあるので、実際に動くまで待つ（最大6秒）
await page
  .waitForFunction(
    ({ x0, z0 }) => {
      const p = window.__dorokei.game.player;
      return Math.hypot(p.x - x0, p.z - z0) > 0.5;
    },
    { x0: out.p0.x, z0: out.p0.z },
    { timeout: 6000 },
  )
  .catch(() => {});
await page.keyboard.up('ArrowUp');
out.p1 = await page.evaluate(() => {
  const p = window.__dorokei.game.player;
  return { x: +p.x.toFixed(2), z: +p.z.toFixed(2) };
});
// カメラの奥（カメラからキャラへの向き）へ歩いているか
const fwd = { x: -Math.sin(camBefore), z: -Math.cos(camBefore) };
const dx = out.p1.x - out.p0.x;
const dz = out.p1.z - out.p0.z;
const len = Math.hypot(dx, dz);
const dot = len > 0.1 ? (dx * fwd.x + dz * fwd.z) / len : 0;
out.keyMove = { camYaw: +camBefore.toFixed(2), dx: +dx.toFixed(2), dz: +dz.toFixed(2), dot: +dot.toFixed(2) };
check(len > 0.3, `キーボードで動かない (${len.toFixed(2)}m)`);
check(dot > 0.95, `キーボードの「上」が画面の奥になっていない (dot=${dot.toFixed(2)})`);

// ---- 視点切替 -------------------------------------------------------------
await page.keyboard.press('KeyV');
await page.waitForTimeout(400);
out.view = await page.evaluate(() => ({
  view: window.__dorokei.world.view,
  btn: document.getElementById('viewBtn').textContent,
}));
check(out.view.view === 'top' && out.view.btn === '通常', '視点切替が動かない');

// ---- ミニマップ -----------------------------------------------------------
out.radar = await page.evaluate(() => {
  const c = document.getElementById('minimap');
  const g = c.getContext('2d');
  const data = g.getImageData(0, 0, c.width, c.height).data;
  let painted = 0;
  for (let i = 3; i < data.length; i += 4 * 37) if (data[i] > 0) painted++;
  return { w: c.width, h: c.height, painted };
});
check(out.radar.painted > 100, 'ミニマップが描かれていない');

// ---- 茂み：5秒で解除 → 3秒クールタイム ---------------------------------
await page.evaluate(() => {
  const { game } = window.__dorokei;
  const p = game.player;
  for (const a of game.agents) {
    if (a !== p && a.state === 'free') {
      a.x = 73;
      a.z = 73;
    }
  }
  p.x = -30;
  p.z = 10; // MAP.bushes[0]
  game.setAction(true);
  game.setAction(false);
});
await page.waitForTimeout(120);
out.hide0 = await page.evaluate(() => {
  const g = window.__dorokei.game;
  const p = g.player;
  return {
    hidden: p.hidden,
    left: +p.hideLeft.toFixed(2),
    gauge: !document.getElementById('hideGauge').classList.contains('hidden'),
    label: document.getElementById('hideLabel').textContent,
    note: !document.getElementById('hiddenNote').classList.contains('hidden'),
  };
});
check(out.hide0.hidden, '茂みで隠れられない');
check(
  out.hide0.gauge && parseFloat(out.hide0.label.replace(/[^\d.]/g, '')) > 4.5,
  `残り秒数ゲージが出ない (${out.hide0.label})`,
);

// 実時間ではなくゲーム内時間を進めて秒数を確かめる（ヘッドレスのrAF対策）
await page.evaluate(() => window.__dorokei.game.stepSeconds(1.0));
await page.waitForTimeout(80);
out.hide1 = await page.evaluate(() => {
  const p = window.__dorokei.game.player;
  return { left: +p.hideLeft.toFixed(2), label: document.getElementById('hideLabel').textContent };
});
check(out.hide1.left < 4.3, `隠れの残り秒数が減らない (${out.hide1.left})`);

// 5秒経過で自動解除 → クールタイム3秒
await page.evaluate(() => window.__dorokei.game.stepSeconds(4.2));
await page.waitForTimeout(120);
out.hide2 = await page.evaluate(() => {
  const g = window.__dorokei.game;
  const p = g.player;
  return {
    hidden: p.hidden,
    cd: +p.hideCd.toFixed(2),
    gauge: !document.getElementById('hideGauge').classList.contains('hidden'),
    label: document.getElementById('hideLabel').textContent,
    action: document.getElementById('actionBtn').textContent,
    event: g.events.some((e) => e.type === 'unhide'),
  };
});
check(!out.hide2.hidden && out.hide2.cd > 0, '5秒で自動的に出ない／クールタイムが入らない');
check(out.hide2.event, '自動解除のイベントが出ない');
check(out.hide2.gauge && /隠れ直しまで/.test(out.hide2.label), 'クールタイム表示が出ない');
check(/隠れ待ち/.test(out.hide2.action), `ボタンがクールタイム表示にならない (${out.hide2.action})`);

// ---- 警察の捜索 -----------------------------------------------------------
await page.evaluate(() => {
  const { startGame } = window.__dorokei;
  startGame({ playerRole: 'cop', playerSpy: 'never', spyMode: 'none', seed: 11, duration: 300 });
});
await page.waitForTimeout(700);
await page.evaluate(() => {
  const { game, freeze } = window.__dorokei;
  const p = game.player;
  const thief = game.agents.find((a) => a.role === 'thief');
  for (const a of game.agents) {
    if (a !== p && a !== thief && a.state === 'free') {
      a.x = 73;
      a.z = 73;
    }
  }
  const bush = { x: -30, z: 10 };
  p.x = bush.x + 2.4;
  p.z = bush.z;
  thief.x = bush.x;
  thief.z = bush.z;
  thief.hidden = true;
  thief.hideLeft = 5;
  freeze(true); // AIに動かされないよう時計を止める
});
await page
  .waitForFunction(() => /search/.test(document.getElementById('actionBtn').className), { timeout: 6000 })
  .catch(() => {});
out.search0 = await page.evaluate(() => ({
  searchable: window.__dorokei.game.canSearch(window.__dorokei.game.player),
  label: document.getElementById('actionBtn').textContent,
  cls: document.getElementById('actionBtn').className,
}));
check(out.search0.searchable, '茂みの近くで捜索できない');
check(/捜索/.test(out.search0.label) && /search/.test(out.search0.cls), 'ボタンが「🔍 捜索」に光らない');

await page.evaluate(() => {
  window.__dorokei.game.setAction(true);
  window.__dorokei.game.setAction(false);
});
await page.waitForTimeout(300);
out.search1 = await page.evaluate(() => {
  const g = window.__dorokei.game;
  return {
    jailed: g.counts().jailed,
    searches: g.stats.searches,
    effects: g.effects.length,
    event: g.events.slice(-2).map((e) => e.label),
  };
});
check(out.search1.jailed === 1 && out.search1.searches === 1, '捜索で隠れた泥棒を確保できない');
check(out.search1.effects > 0, 'サーチ波紋が出ない');

// ---- サウンド切替（HUD） -------------------------------------------------
await page.click('#soundBtn');
await page.waitForTimeout(200);
out.sound = await page.evaluate(() => ({
  enabled: window.__dorokei.audio.enabled,
  icon: document.getElementById('soundBtn').textContent,
  saved: JSON.parse(localStorage.getItem('dorokei.settings.v1') || '{}').sound,
}));
check(out.sound.enabled === true && out.sound.saved === true, 'HUDのサウンドONが効かない');

// ---- Build 3: 自分の役とミッションの常時表示 -----------------------------
const roleOf = () =>
  page.evaluate(() => ({
    tag: document.getElementById('roleTag').textContent,
    mission: document.getElementById('roleText').textContent,
    chip: document.getElementById('roleChip').textContent,
    chipShown: !document.getElementById('roleChip').classList.contains('hidden'),
    cls: document.getElementById('roleCard').className,
    role: window.__dorokei.game?.player?.role,
    state: window.__dorokei.game?.player?.state,
  }));

await page.evaluate(() => {
  window.__dorokei.freeze(false);
  window.__dorokei.startGame({
    playerRole: 'cop',
    playerSpy: 'always',
    spyMode: 'both',
    autoplay: true,
    seed: 21,
    duration: 300,
  });
});
await page.waitForTimeout(400);
out.roleBothCopSpy = await roleOf();
check(out.roleBothCopSpy.tag === '🐺 人狼警察', `双方設定の警察側スパイが「人狼警察」でない (${out.roleBothCopSpy.tag})`);
check(/牢屋を解錠/.test(out.roleBothCopSpy.mission), `警察側スパイのミッションが違う (${out.roleBothCopSpy.mission})`);

await page.evaluate(() => {
  window.__dorokei.startGame({
    playerRole: 'thief',
    playerSpy: 'always',
    spyMode: 'both',
    autoplay: true,
    seed: 22,
  });
});
await page.waitForTimeout(350);
out.roleBothThiefSpy = await roleOf();
check(
  /潜入捜査官/.test(out.roleBothThiefSpy.tag) && /FBI/.test(out.roleBothThiefSpy.tag),
  `泥棒側スパイが「潜入捜査官（FBI）」でない (${out.roleBothThiefSpy.tag})`,
);

await page.evaluate(() => {
  window.__dorokei.startGame({
    playerRole: 'thief',
    playerSpy: 'always',
    spyMode: 'thieves',
    autoplay: true,
    seed: 23,
  });
});
await page.waitForTimeout(350);
out.roleSingleSpy = await roleOf();
check(
  out.roleSingleSpy.tag === '🐺 人狼（スパイ）',
  `片側スパイは「人狼（スパイ）」に統一されていない (${out.roleSingleSpy.tag})`,
);

// ---- Build 3: 発覚→15秒拘束（スティックで俯瞰）→寝返りの即時切替 -------
out.detainStart = await page.evaluate(() => {
  const { game, world } = window.__dorokei;
  const p = game.player;
  const witness = game.agents.find((a) => a !== p && a.state === 'free' && a.team !== p.team);
  game.expose(p, witness);
  return {
    state: p.state,
    detainLeft: +p.detainLeft.toFixed(1),
    jailedSlot: p.jailSlot,
    jailPos: [p.x, p.z],
    jail: world.cameraPose(p).jail === true,
    spyNoteHidden: document.getElementById('spyNote').classList.contains('hidden'),
  };
});
await page.waitForTimeout(250);
// ヘッドレスではrAFが遅いので、カードが切り替わるまで待ってから読む
try {
  await page.waitForFunction(() => /拘束/.test(document.getElementById('roleTag').textContent), null, {
    timeout: 5000,
  });
} catch {
  /* 下のチェックで失敗として報告する */
}
out.detainCard = await roleOf();
check(out.detainStart.state === 'detained', '発覚しても拘束状態にならない');
check(out.detainStart.jail, '拘束中のカメラが俯瞰にならない');
check(/10秒拘束中/.test(out.detainCard.tag), `拘束中バッジが出ない (${out.detainCard.tag})`);
check(
  /あと\d+秒後に泥棒へ転向/.test(out.detainCard.mission),
  `転向カウントダウンが読めない (${out.detainCard.mission})`,
);
check(/スティックで周りを見渡せる/.test(out.detainCard.chip), '拘束中のカメラ操作の案内がない');

// スティックでカメラがパンし、キャラは動かない
await page
  .waitForFunction(() => Math.abs(window.__dorokei.world.lookPan.z - 58) < 0.01, null, { timeout: 5000 })
  .catch(() => {});
out.jailPanBefore = await page.evaluate(() => {
  const { game, world } = window.__dorokei;
  const p = game.player;
  return { x: p.x, z: p.z, pan: { ...world.lookPan } };
});
const stickBox = await page.locator('#stick').boundingBox();
await page.mouse.move(stickBox.x + stickBox.width / 2, stickBox.y + stickBox.height / 2);
await page.mouse.down();
await page.mouse.move(
  stickBox.x + stickBox.width / 2 + 42,
  stickBox.y + stickBox.height / 2,
  { steps: 4 },
);
await page.waitForTimeout(450);
out.jailPanMid = await page.evaluate(() => {
  const { game, world } = window.__dorokei;
  const p = game.player;
  return { x: p.x, z: p.z, pan: { ...world.lookPan } };
});
await page.mouse.up();
check(
  out.jailPanMid.pan.x > out.jailPanBefore.pan.x + 1,
  `拘束中にスティックでカメラが動かない (${JSON.stringify({ a: out.jailPanBefore, b: out.jailPanMid })})`,
);
check(
  Math.abs(out.jailPanMid.x - out.jailPanBefore.x) < 0.01 &&
    Math.abs(out.jailPanMid.z - out.jailPanBefore.z) < 0.01,
  '拘束中なのにキャラが動いてしまう',
);

// 15秒経過 → 見た目どおりの陣営へ寝返り、カードが即切り替わる
await page.evaluate(() => window.__dorokei.game.stepSeconds(16));
try {
  await page.waitForFunction(() => /泥棒/.test(document.getElementById('roleTag').textContent), null, {
    timeout: 5000,
  });
} catch {
  /* 下のチェックで失敗として報告する */
}
await page.waitForTimeout(300);
out.defect = await roleOf();
out.defectInfo = await page.evaluate(() => {
  const { game, world } = window.__dorokei;
  const p = game.player;
  return {
    team: p.team,
    role: p.role,
    isSpy: p.isSpy,
    defections: game.stats.defections,
    jailCam: world.cameraPose(p).jail === true,
    events: game.events.map((e) => e.type),
  };
});
check(out.defectInfo.role === 'thief' && out.defectInfo.team === 'thief', '15秒後に泥棒へ寝返らない');
check(out.defectInfo.defections === 1, '寝返りの記録がない');
check(!out.defectInfo.jailCam, '寝返り後もカメラが牢屋のまま');
check(out.defect.tag === '🎭 泥棒', `寝返り後のバッジが切り替わらない (${out.defect.tag})`);
check(/お宝をゲートへ運べ/.test(out.defect.mission), `寝返り後のミッションが違う (${out.defect.mission})`);

// ---- Build 3: 画面中央に何も浮いていない ---------------------------------
out.center = await page.evaluate(() => {
  const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
  return { tag: el?.tagName, id: el?.id, cls: el?.className };
});
check(
  out.center.id === 'scene' || /canvas/i.test(out.center.tag || ''),
  `画面中央がふさがっている (${JSON.stringify(out.center)})`,
);

// ---- Build 3: MENU（つづける／ホームへ） ---------------------------------
out.menu = await page.evaluate(async () => {
  const { game } = window.__dorokei;
  const t0 = game.time;
  document.getElementById('menuBtn').click();
  await new Promise((r) => setTimeout(r, 450));
  const open = !document.getElementById('pause').classList.contains('hidden');
  const t1 = game.time;
  document.getElementById('pauseResume').click();
  await new Promise((r) => setTimeout(r, 350));
  const closed = document.getElementById('pause').classList.contains('hidden');
  const t2 = game.time;
  return { open, closed, pausedTime: +(t0 - t1).toFixed(2), resumedTime: +(t1 - t2).toFixed(2) };
});
check(out.menu.open, 'MENU ボタンでメニューが開かない');
check(out.menu.closed, '「つづける」でメニューが閉じない');
check(out.menu.pausedTime === 0, `メニュー中も試合が進んでしまう (${out.menu.pausedTime})`);
check(out.menu.resumedTime > 0, '「つづける」で試合が再開しない');

out.homeFlow = await page.evaluate(async () => {
  document.getElementById('menuBtn').click();
  await new Promise((r) => setTimeout(r, 200));
  document.getElementById('pauseHome').click();
  await new Promise((r) => setTimeout(r, 200));
  const confirm = !document.getElementById('pauseConfirm').classList.contains('hidden');
  document.getElementById('pauseHomeNo').click();
  await new Promise((r) => setTimeout(r, 150));
  const cancelled = document.getElementById('pauseConfirm').classList.contains('hidden');
  document.getElementById('pauseHome').click();
  await new Promise((r) => setTimeout(r, 150));
  document.getElementById('pauseHomeYes').click();
  await new Promise((r) => setTimeout(r, 350));
  return {
    confirm,
    cancelled,
    titleShown: !document.getElementById('title').classList.contains('hidden'),
    hudHidden: document.getElementById('hud').classList.contains('hidden'),
    pauseHidden: document.getElementById('pause').classList.contains('hidden'),
  };
});
check(out.homeFlow.confirm, 'ホームへ の確認が出ない');
check(out.homeFlow.cancelled, '確認をキャンセルできない');
check(
  out.homeFlow.titleShown && out.homeFlow.hudHidden && out.homeFlow.pauseHidden,
  `ホームへ戻れない (${JSON.stringify(out.homeFlow)})`,
);

// ---- Build 3: iPhone 縦・横でHUDが重ならない ---------------------------
out.layout = {};
for (const [name, viewport] of [
  ['portrait', { width: 430, height: 932 }],
  ['landscape', { width: 932, height: 430 }],
]) {
  await page.setViewportSize(viewport);
  await page.evaluate(() => {
    window.__dorokei.startGame({
      playerRole: 'thief',
      playerSpy: 'never',
      spyMode: 'none',
      autoplay: true,
      seed: 31,
    });
  });
  await page.waitForTimeout(500);
  out.layout[name] = await page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    };
    const overlap = (a, b) =>
      !!a && !!b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const stack = rect('.hud-stack');
    const radar = rect('.radar');
    const role = rect('#roleCard');
    const stick = rect('#stick');
    const action = rect('#actionBtn');
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return {
      vw,
      vh,
      stackRadar: overlap(stack, radar),
      roleRadar: overlap(role, radar),
      roleStick: overlap(role, stick),
      roleAction: overlap(role, action),
      roleRight: role ? +(role.x + role.w).toFixed(0) : null,
      roleBottom: role ? +(role.y + role.h).toFixed(0) : null,
      center: (() => {
        const el = document.elementFromPoint(vw / 2, vh / 2);
        return el?.id || el?.tagName;
      })(),
    };
  });
  const L = out.layout[name];
  check(!L.stackRadar && !L.roleRadar, `${name}: HUDとミニマップが重なる`);
  check(!L.roleStick && !L.roleAction, `${name}: 役カードが操作ボタンと重なる`);
  check(L.roleRight < L.vw * 0.6, `${name}: 役カードが画面中央に食い込む (${L.roleRight}/${L.vw})`);
  check(L.center === 'scene' || L.center === 'CANVAS', `${name}: 中央が ${L.center} でふさがれている`);
}
await page.setViewportSize({ width: 900, height: 600 });
await page.waitForTimeout(200);

// ---- Build 4: iOS のコピー・長押し選択の無効化 -------------------------
out.copyGuard = await page.evaluate(async () => {
  const btn = document.getElementById('actionBtn');
  const ctx = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  btn.dispatchEvent(ctx);
  const sel = new Event('selectstart', { bubbles: true, cancelable: true });
  document.body.dispatchEvent(sel);
  const dbl = new MouseEvent('dblclick', { bubbles: true, cancelable: true });
  btn.dispatchEvent(dbl);
  const css = getComputedStyle(document.body);
  const btnCss = getComputedStyle(btn);
  const inputCss = getComputedStyle(document.getElementById('langSelect'));
  return {
    context: ctx.defaultPrevented,
    select: sel.defaultPrevented,
    dbl: dbl.defaultPrevented,
    bodySelect: css.webkitUserSelect || css.userSelect,
    btnSelect: btnCss.webkitUserSelect || btnCss.userSelect,
    callout: css.webkitTouchCallout || '',
    // Chromium は -webkit-touch-callout を CSSOM から落とすので、配信中のCSSを直接読んで確認する
    calloutCss: await fetch('/styles.css')
      .then((r) => r.text())
      .then((txt) => /-webkit-touch-callout:\s*none/.test(txt) && /-webkit-user-select:\s*none/.test(txt)),
    inputSelect: inputCss.webkitUserSelect || inputCss.userSelect,
  };
});
check(out.copyGuard.context && out.copyGuard.select, '長押しのコピー・選択が抑止されない');
check(out.copyGuard.bodySelect === 'none' && out.copyGuard.btnSelect === 'none', 'user-select が無効化されていない');
check(out.copyGuard.callout === 'none' || out.copyGuard.calloutCss, 'iOS のコールアウトが無効化されていない');
check(out.copyGuard.inputSelect === 'text', '入力欄まで選択できなくなっている');

// ---- Build 4: 人数選択（4〜10人）と内訳・お宝数 ----------------------
await page.evaluate(() => document.getElementById('homeBtn')?.click());
await page.waitForTimeout(300);
await page.click('#sizePick .seg-btn[data-size="10"]');
await page.waitForTimeout(200);
out.size10 = await page.evaluate(() => ({
  note: document.getElementById('sizeNote').textContent,
  active: document.querySelector('#sizePick .seg-btn.active')?.dataset.size,
  saved: window.__dorokei.settings.players,
  rule: document.getElementById('ruleThief').textContent,
  goal: document.getElementById('lootGoal').textContent,
  buttons: [...document.querySelectorAll('#sizePick .seg-btn')].map((b) => b.dataset.size),
}));
check(out.size10.buttons.length === 7, '人数の選択肢が7段階でない');
check(out.size10.active === '10' && Number(out.size10.saved) === 10, '10人の選択が保存されない');
check(/10人/.test(out.size10.note) && /警察4/.test(out.size10.note) && /泥棒6/.test(out.size10.note), `人数の内訳表示が違う (${out.size10.note})`);
check(/お宝5個/.test(out.size10.note) && out.size10.goal === '3/5', 'お宝数の表示が合わない');

await page.click('#sizePick .seg-btn[data-size="4"]');
await page.waitForTimeout(200);
out.size4 = await page.evaluate(() => ({
  note: document.getElementById('sizeNote').textContent,
  rule: document.getElementById('ruleThief').textContent,
  goal: document.getElementById('lootGoal').textContent,
}));
check(/お宝3個/.test(out.size4.note) && out.size4.goal === '2/3', '4人でお宝3個にならない');
check(/過半/.test(out.size4.rule), `ルール説明が新しい勝ち条件になっていない (${out.size4.rule})`);

// 10人で実際に始めて、HUD・識別タグ・牢屋まで破綻しない
await page.evaluate(() => {
  document.querySelector('#sizePick .seg-btn[data-size="10"]').click();
});
await page.click('#startBtn');
await page.waitForTimeout(900);
out.ten = await page.evaluate(() => {
  const g = window.__dorokei.game;
  const tags = [...window.__dorokei.world.chars.values()].map((c) => c.userData.tagText);
  return {
    players: g.players,
    agents: g.agents.length,
    thieves: g.counts().thieves,
    cops: g.counts().cops,
    required: g.cfg.treasureRequired,
    hudCop: document.getElementById('copCount').textContent,
    hudThief: document.getElementById('thiefCount').textContent,
    hudLoot: document.getElementById('lootCount').textContent,
    tags,
    jailSlots: g.freeJailSlot() >= 0,
  };
});
check(out.ten.players === 10 && out.ten.agents === 10, `10人で始まらない (${out.ten.agents})`);
check(out.ten.thieves + out.ten.cops === 10, '10人のHUDの人数が合わない');
check(out.ten.hudLoot === `0/${out.ten.required}`, `お宝の目標数がHUDと合わない (${out.ten.hudLoot})`);
check(new Set(out.ten.tags).size === 10 && out.ten.tags.includes('YOU'), `識別タグが10人分ない (${out.ten.tags.join(',')})`);

// ---- Build 4: ビルのオクルージョン透過 + ゲート運搬ガイド ------------
out.occlusion = await page.evaluate(() => {
  const { game, world, freeze } = window.__dorokei;
  freeze(true);
  const p = game.player;
  window.__parkApart(game, [p]);
  // 美術館（62,-16）のすぐ南に立ち、カメラは美術館の向こう（北）になる
  p.state = 'free';
  p.x = 62;
  p.z = -8.6;
  p.carrying = null;
  world.setView('follow');
  // カメラを美術館の南側（キャラの後ろ）に置き、建物越しにキャラを見る
  world.camYaw = Math.PI;
  world.camPitch = 0.32;
  world.manualAt = performance.now();
  world.snapCamera();
  for (let i = 0; i < 40; i++) world.update(game, 1 / 60);
  const museum = world.buildings.find((b) => Math.abs(b.x - 62) < 1 && Math.abs(b.z + 16) < 1);
  const faded = { occluded: world.occluded, fade: museum ? +museum.fade.toFixed(2) : null, lift: +world.camLift.toFixed(1) };

  // お宝を運ぶと足元のガイド矢印が出る
  const t0 = game.treasures[0];
  t0.state = 'carried';
  t0.carrier = p.id;
  p.carrying = t0.id;
  p.x = 10;
  p.z = 40;
  world.update(game, 1 / 60);
  const guide = {
    visible: !!world.carryGuide?.visible,
    z: +world.carryGuide.position.z.toFixed(1),
    rot: +world.carryGuide.rotation.y.toFixed(2),
  };
  p.carrying = null;
  t0.state = 'vault';
  return { faded, guide };
});
check(out.occlusion.faded.occluded > 0, 'ビルが透けない');
check(out.occlusion.faded.fade !== null && out.occlusion.faded.fade < 0.6, `透過が進まない (${out.occlusion.faded.fade})`);
check(out.occlusion.guide.visible, 'お宝運搬中のガイド矢印が出ない');
check(out.occlusion.guide.z > 40.5, 'ガイド矢印がゲート方向を向いていない');

// ---- Build 4: タッチ救出と「⚠ 接近！」アラート -----------------------
out.rescue = await page.evaluate(async () => {
  const { game, startGame, world } = window.__dorokei;
  startGame({ players: 8, playerRole: 'thief', playerSpy: 'never', spyMode: 'none', seed: 44 });
  await new Promise((r) => setTimeout(r, 300));
  const g = window.__dorokei.game;
  const p = g.player;
  window.__parkApart(g, [p]);
  const mate = g.agents.find((a) => a.role === 'thief' && a !== p);
  const slot = g.freeJailSlot();
  mate.state = 'jailed';
  mate.jailSlot = slot;
  mate.jailedAt = g.t;
  mate.x = g.agents.length ? 0 : 0;
  mate.x = -68 + (slot % 3) * 6;
  mate.z = slot < 3 ? 58 : 65;
  p.x = mate.x + 1.0;
  p.z = mate.z;
  g.stepSeconds(0.2);
  const afterRescue = { mateState: mate.state, immune: +mate.immune.toFixed(1), boost: +mate.escapeT.toFixed(1), stats: g.stats.touchRescues };

  // ⚠ 接近！アラート（スパイで相手が近づいた時）
  startGame({ players: 8, playerRole: 'cop', playerSpy: 'always', spyMode: 'both', seed: 45 });
  await new Promise((r) => setTimeout(r, 250));
  const g2 = window.__dorokei.game;
  const spy = g2.player;
  const opp = g2.agents.find((a) => a.role === 'cop' && a !== spy);
  window.__parkApart(g2, [spy, opp]);
  spy.x = 0;
  spy.z = 0;
  opp.x = 12;
  opp.z = 0;
  window.__dorokei.freeze(true);
  world.update(g2, 1 / 60);
  return { afterRescue, alert: g2.spyAlert(spy) };
});
check(out.rescue.afterRescue.mateState === 'free', 'タッチで救出できない');
check(out.rescue.afterRescue.immune > 2 && out.rescue.afterRescue.boost > 0, '救出後の無敵＋加速がない');
check(out.rescue.alert && out.rescue.alert.dist < 13, '接近アラートが出ない');

const alertDom = await page.evaluate(async () => {
  const g = window.__dorokei.game;
  const spy = g.player;
  g.step(1 / 60);
  const el = document.getElementById('spyAlert');
  for (let i = 0; i < 50; i++) {
    if (!el.classList.contains('hidden')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return { hidden: el.classList.contains('hidden'), text: el.textContent };
});
check(!alertDom.hidden && /接近/.test(alertDom.text), `⚠ 接近！の表示が出ない (${alertDom.text})`);
await page.evaluate(() => window.__dorokei.freeze(false));

// ---- Build 5: 音の復帰・識別タグの大きさ・救出まわり -------------------
out.build5 = await page.evaluate(async () => {
  const { audio, startGame, world } = window.__dorokei;
  // 1) AudioContext をわざと止める（iOS の interrupted / 2回目プレイ相当）
  audio.unlock();
  audio.startMusic();
  const ctx0 = audio.ctx;
  const stateBefore = (await ctx0.suspend(), ctx0.state);
  audio.tick(performance.now());
  await new Promise((r) => setTimeout(r, 250));
  audio.tick(performance.now() + 1000);
  const stateAfter = audio.ctx.state;
  const rebuilt = audio.ctx !== ctx0 ? 'new' : 'same';

  // 2) 2回目のゲームでも BGM が鳴り続ける（音符が積まれているか）
  startGame({ players: 8, playerRole: 'thief', playerSpy: 'never', spyMode: 'none', seed: 5 });
  await new Promise((r) => setTimeout(r, 400));
  audio.startMusic();
  const running = audio.ctx.state;

  // 3) 頭上の識別タグの大きさ（自分と仲間）
  const g = window.__dorokei.game;
  const p = g.player;
  const mate = g.agents.find((a) => a !== p);
  const tagOf = (a) => {
    const grp = world.chars.get(a.id);
    const tag = grp && grp.userData && grp.userData.tag;
    return tag ? { w: +tag.scale.x.toFixed(2), h: +tag.scale.y.toFixed(2), y: +tag.position.y.toFixed(2) } : null;
  };
  const tags = { me: tagOf(p), mate: tagOf(mate) };

  // 4) 人狼警察の解錠で救出された泥棒が震えずに逃げる（Build 5 のバグ修正）
  startGame({ players: 8, playerRole: 'cop', playerSpy: 'always', spyMode: 'both', seed: 4 });
  await new Promise((r) => setTimeout(r, 350));
  const g2 = window.__dorokei.game;
  const spy = g2.player;
  const thieves = g2.agents.filter((a) => a.role === 'thief');
  window.__parkApart(g2, [spy]);
  thieves.slice(0, 2).forEach((t, i) => {
    t.state = 'jailed';
    t.jailSlot = i;
    t.jailedAt = 0;
    t.x = -68 + i * 6;
    t.z = 58;
  });
  spy.x = -62;
  spy.z = 52.6;
  g2.setPlayerMove(0, 0);
  g2.setAction(true);
  let freed = null;
  for (let i = 0; i < 60 * 4 && !freed; i++) {
    g2.step(1 / 60);
    freed = thieves.slice(0, 2).find((t) => t.state === 'free') || null;
  }
  g2.setAction(false);
  const start = freed ? { x: freed.x, z: freed.z } : null;
  const touchCdAtRescue = freed ? freed.touchCd : null;
  // 0.25秒ごとの位置で「動いた距離」と「その場での震え（向きの反転）」を見る
  const pts = [];
  for (let i = 0; i < 60 * 6; i++) {
    g2.step(1 / 60);
    if (i % 15 === 0) pts.push({ x: freed.x, z: freed.z });
  }
  let moved = 0;
  let reverses = 0;
  for (let i = 1; i < pts.length; i++) {
    moved += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    if (i >= 2) {
      const v1 = { x: pts[i - 1].x - pts[i - 2].x, z: pts[i - 1].z - pts[i - 2].z };
      const v2 = { x: pts[i].x - pts[i - 1].x, z: pts[i].z - pts[i - 1].z };
      const m1 = Math.hypot(v1.x, v1.z);
      const m2 = Math.hypot(v2.x, v2.z);
      if (m1 > 0.05 && m2 > 0.05 && (v1.x * v2.x + v1.z * v2.z) / (m1 * m2) < -0.5) reverses += 1;
    }
  }
  const rescue = {
    freed: !!freed,
    touchCd: touchCdAtRescue == null ? null : +touchCdAtRescue.toFixed(1),
    moved: +moved.toFixed(1),
    reverses,
  };

  // 5) 拘束は10秒・お宝戻しは5秒・救出クールダウンは3秒（Build 7 で双方3秒）
  const cfg = {
    detainTime: g2.cfg.detainTime,
    returnCooldown: g2.cfg.returnCooldown,
    rescueCooldown: g2.cfg.rescueActionCooldown,
  };
  return { stateBefore, stateAfter, rebuilt, running, tags, rescue, cfg };
});
check(out.build5.stateBefore === 'suspended', 'AudioContext を止められない');
check(
  out.build5.stateAfter === 'running' || out.build5.rebuilt === 'new',
  `止まった音が復帰しない (${out.build5.stateBefore} → ${out.build5.stateAfter})`,
);
check(out.build5.running === 'running', '2回目のプレイで AudioContext が鳴らない');
check(out.build5.tags.me && out.build5.tags.me.w >= 1.2, `自分のタグが小さい (${JSON.stringify(out.build5.tags.me)})`);
check(out.build5.tags.mate && out.build5.tags.mate.w >= 0.8, `仲間のタグが小さい (${JSON.stringify(out.build5.tags.mate)})`);
check(out.build5.rescue.freed, '解錠で救出できない');
check(out.build5.rescue.touchCd >= 2.5, `救出された側に3秒のクールタイムがない (${out.build5.rescue.touchCd})`);
check(out.build5.rescue.moved > 8, `救出された泥棒が動かない (${out.build5.rescue.moved}m)`);
check(out.build5.rescue.reverses <= 6, `救出された泥棒が震えている (${out.build5.rescue.reverses})`);
check(out.build5.cfg.detainTime === 10, `拘束が10秒でない (${out.build5.cfg.detainTime})`);
check(out.build5.cfg.returnCooldown === 5, `お宝戻しのクールタイムが5秒でない (${out.build5.cfg.returnCooldown})`);
check(out.build5.cfg.rescueCooldown === 3, `救出後のクールタイムが3秒でない (${out.build5.cfg.rescueCooldown})`);
await page.evaluate(() => window.__dorokei.freeze(false));

// ---- Build 6: 役ヒント ON/OFF・確保の手触り・スパイだけ残った時の決着・音の時計 ---
out.build6 = await page.evaluate(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const { startGame, audio } = window.__dorokei;

  // 1) スパイで始めると紫の説明バナーが出る → MENU から OFF にすると消えて保存される
  startGame({ players: 8, playerRole: 'thief', playerSpy: 'always', spyMode: 'both', seed: 21 });
  await wait(320);
  const note = document.getElementById('spyNote');
  const noteOn = { hidden: note.classList.contains('hidden'), text: note.textContent.slice(0, 12) };
  document.getElementById('menuBtn').click();
  await wait(120);
  const pauseLabel = document.getElementById('pauseHint').textContent.trim();
  document.getElementById('pauseHint').click();
  await wait(120);
  document.getElementById('pauseClose').click();
  await wait(200);
  const noteOff = { hidden: note.classList.contains('hidden'), saved: window.__dorokei.settings.spyHint };
  const rawOff = localStorage.getItem('dorokei.settings.v1') || '';
  // タイトル設定（設定パネル）の ON/OFF でも戻せる
  window.__dorokei.openModal('settings');
  await wait(80);
  document.querySelector('#hintPick .seg-btn[data-hint="on"]').click();
  await wait(150);
  window.__dorokei.closeModal();
  await wait(150);
  const noteBack = { hidden: note.classList.contains('hidden'), saved: window.__dorokei.settings.spyHint };
  const rawOn = localStorage.getItem('dorokei.settings.v1') || '';

  // 2) 泥棒に触れていれば1フレームで確保できる（Build 12: 確保距離2.0m。1.9mで届く）
  startGame({ players: 8, playerRole: 'cop', playerSpy: 'never', spyMode: 'none', seed: 12 });
  await wait(320);
  const g2 = window.__dorokei.game;
  const cop = g2.player;
  const thief = g2.agents.find((a) => a.role === 'thief');
  window.__parkApart(g2, [cop, thief]);
  cop.x = 0;
  cop.z = 0;
  cop.arrestCd = 0;
  thief.x = 1.9;
  thief.z = 0;
  thief.path = null;
  const before = g2.stats.arrests;
  g2.resolveArrests();
  const arrest = {
    range: g2.cfg.arrestRange,
    cooldown: g2.cfg.arrestCooldown,
    jailed: thief.state === 'jailed',
    gained: g2.stats.arrests - before,
    cdNow: +cop.arrestCd.toFixed(1),
  };

  // 3) 本物の泥棒が全員牢屋で残りが未発覚のスパイだけ → その場で警察の勝利
  startGame({ players: 8, playerRole: 'cop', playerSpy: 'never', spyMode: 'cops', seed: 9 });
  await wait(320);
  const g3 = window.__dorokei.game;
  const mole = g3.agents.find((a) => a.role === 'copSpy');
  window.__parkApart(g3, [mole]);
  let n = 0;
  for (const a of g3.agents) {
    if (a.role !== 'thief' || a.state !== 'free') continue;
    a.state = 'jailed';
    a.jailSlot = n;
    a.x = -68 + (n % 3) * 6;
    a.z = n < 3 ? 58 : 65;
    n += 1;
  }
  g3.step(1 / 60);
  const win = { phase: g3.phase, winner: g3.winner, reason: g3.reason, jailed: n };

  // 4) タイトルの表記が Build 6 になっている
  const versionEl = document.querySelector('.version');
  const versionLabel = versionEl ? versionEl.textContent : '';

  // 5) state が running のまま currentTime だけ止まる（WKWebView の症状）→ 作り直す
  audio.unlock();
  audio.startMusic();
  const ctx0 = audio.ctx;
  Object.defineProperty(ctx0, 'currentTime', { value: 10, configurable: true, writable: true });
  const t0 = performance.now() + 100000;
  audio.tick(t0);
  audio.tick(t0 + 900);
  const audioRebuilt = audio.ctx !== ctx0;
  const ctxState = audio.ctx.state;
  audio.stopMusic();

  return { noteOn, pauseLabel, noteOff, rawOff, noteBack, rawOn, arrest, win, versionLabel, audioRebuilt, ctxState };
});
check(!out.build6.noteOn.hidden && out.build6.noteOn.text.length > 0, 'スパイの紫バナーが出ない');
check(/役ヒント/.test(out.build6.pauseLabel), `MENU の役ヒント切替がない (${out.build6.pauseLabel})`);
check(out.build6.noteOff.hidden === true, '役ヒント OFF でバナーが消えない');
check(out.build6.noteOff.saved === false && /"spyHint":false/.test(out.build6.rawOff), '役ヒント OFF が保存されない');
check(out.build6.noteBack.hidden === false, '役ヒントを ON に戻してもバナーが出ない');
check(out.build6.noteBack.saved === true && /"spyHint":true/.test(out.build6.rawOn), '役ヒント ON が保存されない');
check(out.build6.arrest.range >= 1.95, `確保距離が狭い (${out.build6.arrest.range})`);
check(out.build6.arrest.jailed && out.build6.arrest.gained === 1, '触れているのに確保できない');
check(Math.abs(out.build6.arrest.cooldown - 2) < 0.01, `確保クールタイムが2秒でない (${out.build6.arrest.cooldown})`);
check(out.build6.win.phase === 'ended' && out.build6.win.winner === 'cops', 'スパイだけ残っても試合が終わらない');
check(/スパイ/.test(out.build6.win.reason), `決着の理由が分からない (${out.build6.win.reason})`);
check(/Build \d+/.test(out.build6.versionLabel), `タイトルのビルド表記がない (${out.build6.versionLabel})`);
check(out.build6.audioRebuilt && out.build6.ctxState === 'running', '時計が止まったままの音を作り直せない');
await page.evaluate(() => window.__dorokei.freeze(false));

// ---- Build 7: レーダー拡大・キャラとタグ拡大・30秒のお宝移動の案内 -------------
out.build7 = await page.evaluate(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__dorokei.startGame({ playerRole: 'cop', playerSpy: 'never', spyMode: 'none', autoplay: true, seed: 8, duration: 600 });
  const g = window.__dorokei.game;
  g.stepSeconds(30.2); // 30秒ぶんを早送り（お宝の移動と案内）
  // rAF が絞られる環境でも HUD が追いつくよう、案内が出るまで待つ
  for (let i = 0; i < 60; i++) {
    if (!document.getElementById('treasureNotice').classList.contains('hidden')) break;
    await wait(80);
  }
  window.__dorokei.world.update(g, 1 / 60);
  const notice = document.getElementById('treasureNotice');
  const canvas = document.getElementById('minimap').getBoundingClientRect();
  const groups = [...window.__dorokei.world.chars.values()];
  const anyTag = groups[0]?.userData?.tag;
  return {
    relocate: g.stats.relocations,
    noticeText: notice.textContent,
    noticeHidden: notice.classList.contains('hidden'),
    noticeTop: Math.round(notice.getBoundingClientRect().top),
    radarW: Math.round(canvas.width),
    charScale: Math.max(...groups.map((c) => c.scale.x)),
    tagScale: anyTag ? anyTag.scale.toArray() : null,
    rescueCooldown: g.cfg.rescueActionCooldown,
  };
});
check(out.build7.relocate >= 1, '30秒たってもお宝が移動しない');
check(!out.build7.noticeHidden && /お宝/.test(out.build7.noticeText), `お宝移動の案内が出ない (${out.build7.noticeText})`);
check(out.build7.radarW >= 150, `レーダーが小さい (${out.build7.radarW}px)`);
// Build 12: キャラは ICE WOLF 級まで縮小（1.16 → 0.78）
check(out.build7.charScale > 0.7 && out.build7.charScale <= 0.85, `キャラの大きさが想定外 (${out.build7.charScale})`);
check(out.build7.tagScale && out.build7.tagScale[0] >= 0.9, `頭上タグが拡大されていない (${JSON.stringify(out.build7.tagScale)})`);
check(out.build7.rescueCooldown === 3, `救出クールダウンが3秒でない (${out.build7.rescueCooldown})`);
await page.evaluate(() => window.__dorokei.freeze(false));

// ---- リザルト -------------------------------------------------------------
await page.evaluate(() => {
  window.__dorokei.freeze(false);
  window.__dorokei.game.time = 0.05;
});
await page.waitForTimeout(700);
out.end = await page.evaluate(() => ({
  phase: window.__dorokei.game.phase,
  winner: window.__dorokei.game.winner,
  resultShown: !document.getElementById('result').classList.contains('hidden'),
  title: document.getElementById('resultTitle').textContent,
  stats: document.getElementById('resultStats').textContent,
}));
check(out.end.resultShown, 'リザルトが出ない');
check(/捜索/.test(out.end.stats), 'リザルトに捜索の成績がない');

// ---- 言語切替（英語） ----------------------------------------------------
out.lang = await page.evaluate(() => {
  window.__dorokei.setLang('en');
  document.getElementById('homeBtn').click();
  return {
    start: document.getElementById('startBtn').textContent,
    stage: document.getElementById('stageGrid .stage-card b')?.textContent,
    privacy: document.getElementById('privacyBtn').textContent,
    htmlLang: document.documentElement.lang,
  };
});
await page.waitForTimeout(300);
check(out.lang.start === 'Start game', '英語に切り替わらない');
check(out.lang.htmlLang === 'en', 'html lang が en にならない');

check(errors.length === 0, `JSエラー: ${errors.join(' / ')}`);
console.log(JSON.stringify(out, null, 1));
console.log(fail === 0 ? 'INTERACTION OK' : `INTERACTION FAIL (${fail})`);

await browser.close();
server.close();
process.exit(fail === 0 ? 0 : 1);
