// Build 10（2026-12-03 合意）の検証
//   過半数ルール（3個中2・4個中3・5個中3）／4人戦 2vs2／
//   行動目撃型スパイ発覚（5.5m・0.6秒・見られ続けた時だけ）／
//   警察姿のスパイの運搬、泥棒姿のスパイの元台座戻し／
//   全ステージで CPU が壁・スロープで引っかからない／あそびかたの全言語反映。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { Game, ROLE, MAP, CFG, splitTeams, treasureRequiredFor } from '../www/src/core.js';
import { STAGE_MAPS } from '../www/src/stagemaps.js';
import { LANGS, STRINGS, t } from '../www/src/i18n.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const take = (g, pred) => g.agents.find(pred);

function makeGame(opts = {}) {
  return new Game({
    seed: 51,
    players: 8,
    cfg: { arrestRange: 0 },
    ...opts,
  });
}

/** 他のキャラを遠くへ離す（観察したい2人だけ残す） */
function park(g, keep = []) {
  for (const a of g.agents) {
    if (keep.includes(a) || a.state !== 'free') continue;
    a.x = 73;
    a.z = 73;
    a.path = null;
  }
}

/** 牢屋に泥棒を1人入れる */
function jailOne(g) {
  const thief = take(g, (a) => a.role === ROLE.THIEF);
  const slot = g.freeJailSlot();
  thief.state = 'jailed';
  thief.jailSlot = slot;
  thief.jailedAt = g.t;
  thief.hidden = false;
  thief.carrying = null;
  thief.x = g.map.jailSlots[slot].x;
  thief.z = g.map.jailSlots[slot].z;
  return thief;
}

// ---- 勝利条件 -------------------------------------------------------------
test('泥棒はお宝の過半数で勝ち、時間切れは警察（Build 10）', () => {
  assert.equal(treasureRequiredFor(3), 2);
  assert.equal(treasureRequiredFor(4), 3);
  assert.equal(treasureRequiredFor(5), 3);
  for (const n of [4, 6, 8]) {
    const g = new Game({ seed: 3, players: n });
    const loot = g.treasures.length;
    assert.equal(g.cfg.treasureRequired, Math.floor(loot / 2) + 1);
  }
  const g = new Game({ seed: 3, players: 8 });
  assert.equal(g.cfg.treasureRequired, 3);
  g.treasures[0].state = 'secured';
  g.treasures[1].state = 'secured';
  g.checkWin();
  assert.equal(g.phase, 'playing', '2/5 ではまだ');
  g.treasures[2].state = 'secured';
  g.checkWin();
  assert.equal(g.winner, 'thieves');
  assert.match(g.reason, /過半数/);

  // ハード（全確保）に切り替えると全部運ぶまで勝てない
  const hard = new Game({ seed: 3, players: 8, treasureRule: 'all' });
  assert.equal(hard.cfg.treasureRequired, 5);
  for (let i = 0; i < 4; i++) hard.treasures[i].state = 'secured';
  hard.checkWin();
  assert.equal(hard.phase, 'playing');
  hard.treasures[4].state = 'secured';
  hard.checkWin();
  assert.equal(hard.winner, 'thieves');
});

test('4人戦は警察2 vs 泥棒2・お宝3個・2個で泥棒の勝ち（Build 10）', () => {
  const g = new Game({ seed: 4, players: 4 });
  assert.deepEqual(splitTeams(4), { cops: 2, thieves: 2, total: 4 });
  assert.deepEqual(g.split, { cops: 2, thieves: 2, total: 4 });
  assert.equal(g.agents.filter((a) => a.looks === 'cop').length, 2);
  assert.equal(g.agents.filter((a) => a.looks === 'thief').length, 2);
  assert.equal(g.treasures.length, 3);
  assert.equal(g.cfg.treasureRequired, 2);
  g.treasures[0].state = 'secured';
  g.checkWin();
  assert.equal(g.phase, 'playing');
  g.treasures[1].state = 'secured';
  g.checkWin();
  assert.equal(g.winner, 'thieves');
});

// ---- 行動目撃型の発覚 -----------------------------------------------------
test('警察スパイの解錠は「5.5m 以内で 0.6秒見られ続けた時」だけ発覚する', () => {
  // 5.4m で見られ続ける → 発覚
  const g = makeGame({ playerRole: 'cop', playerSpy: 'always', spyMode: 'both' });
  const spy = g.player;
  assert.equal(spy.role, ROLE.COP_SPY);
  jailOne(g);
  const cop = take(g, (a) => a.role === ROLE.COP && !a.isSpy);
  park(g, [spy, cop]);
  cop.x = g.map.jailDoor.x + 3.2;
  cop.z = g.map.jailDoor.z - 3.2; // 約 4.5m
  spy.x = g.map.jailDoor.x;
  spy.z = g.map.jailDoor.z - 0.6;
  g.setPlayerMove(0, 0);
  g.setAction(true);
  for (let i = 0; i < 24 && !spy.exposed; i++) {
    cop.x = g.map.jailDoor.x + 3.2;
    cop.z = g.map.jailDoor.z - 3.2;
    g.step(1 / 60);
  }
  assert.equal(spy.exposed, false, '0.4秒で即バレしている');
  for (let i = 0; i < 30 && !spy.exposed; i++) {
    cop.x = g.map.jailDoor.x + 3.2;
    cop.z = g.map.jailDoor.z - 3.2;
    g.step(1 / 60);
  }
  assert.equal(spy.exposed, true, '0.6秒見られ続けても発覚しない');
  assert.equal(spy.state, 'detained');

  // 5.7m では見られ続けても発覚しない（旧 7.5m 即バレの廃止）
  const g2 = makeGame({ playerRole: 'cop', playerSpy: 'always', spyMode: 'both' });
  const spy2 = g2.player;
  jailOne(g2);
  const cop2 = take(g2, (a) => a.role === ROLE.COP && !a.isSpy);
  park(g2, [spy2, cop2]);
  spy2.x = g2.map.jailDoor.x;
  spy2.z = g2.map.jailDoor.z - 0.6;
  g2.setPlayerMove(0, 0);
  g2.setAction(true);
  for (let i = 0; i < 110; i++) {
    cop2.x = g2.map.jailDoor.x + 5.7;
    cop2.z = g2.map.jailDoor.z - 0.6;
    g2.step(1 / 60);
  }
  assert.equal(spy2.exposed, false, '5.5m の外なのに発覚した');
});

test('見られ続けが途切れたらカウントは0に戻る（すれ違いではバレない）', () => {
  const g = makeGame({ playerRole: 'cop', playerSpy: 'always', spyMode: 'both' });
  const spy = g.player;
  jailOne(g);
  const cop = take(g, (a) => a.role === ROLE.COP && !a.isSpy);
  park(g, [spy, cop]);
  spy.x = g.map.jailDoor.x;
  spy.z = g.map.jailDoor.z - 0.6;
  g.setPlayerMove(0, 0);
  g.setAction(true);
  const near = { x: g.map.jailDoor.x + 1.2, z: g.map.jailDoor.z - 1.2 };
  const far = { x: g.map.jailDoor.x + 9, z: g.map.jailDoor.z };
  for (let i = 0; i < 20; i++) {
    cop.x = near.x;
    cop.z = near.z;
    g.step(1 / 60);
  }
  assert.equal(spy.exposed, false);
  for (let i = 0; i < 20; i++) {
    cop.x = far.x;
    cop.z = far.z;
    g.step(1 / 60);
  }
  assert.equal(spy.exposed, false);
  assert.equal(spy.spySeenT, 0, '見られなくなってもカウントが残っている');
  // 元に戻っても、また0から数え直し（合計0.6秒に届くまでセーフ）
  for (let i = 0; i < 20; i++) {
    cop.x = near.x;
    cop.z = near.z;
    g.step(1 / 60);
  }
  assert.equal(spy.exposed, false, '途切れたのに合計で発覚した');
});

test('警察スパイがゲート付近に居続けると怪しまれて発覚する（脱出ゲート付近も行動）', () => {
  const g = makeGame({ playerRole: 'cop', playerSpy: 'always', spyMode: 'both' });
  const spy = g.player;
  const cop = take(g, (a) => a.role === ROLE.COP && !a.isSpy);
  park(g, [spy, cop]);
  spy.x = MAP.gate.x;
  spy.z = MAP.gate.z + 1;
  spy.carrying = null;
  g.setPlayerMove(0, 0);
  for (let i = 0; i < 130; i++) {
    cop.x = MAP.gate.x + 4;
    cop.z = MAP.gate.z + 1;
    g.step(1 / 60);
  }
  assert.equal(spy.exposed, true, 'ゲートに居続けてもバレない');
  assert.equal(spy.spyAct, null, '拘束されたら怪しい行動は解除');
});

// ---- 警察の姿のスパイ -----------------------------------------------------
test('警察姿のスパイはお宝を運んでゲートへ運べ、泥棒は捕まえられない（Build 10）', () => {
  const g = makeGame({ playerRole: 'cop', playerSpy: 'always', spyMode: 'both' });
  const spy = g.player;
  const realCop = take(g, (a) => a.role === ROLE.COP && !a.isSpy);
  const thief = take(g, (a) => a.role === ROLE.THIEF);
  park(g, [spy, realCop, thief]);
  const tr = g.treasures[0];
  spy.x = tr.x;
  spy.z = tr.z;
  g.setPlayerMove(0, 0);
  g.step(1 / 60);
  assert.equal(tr.state, 'carried', '警察の姿なのにお宝を運べない');
  assert.equal(spy.carrying, tr.id);
  // 運んでいるだけで「怪しい行動」になる
  assert.equal(g.spyActOf(spy), 'carry');
  // ゲートへ運ぶと泥棒陣営の得点になる
  spy.x = MAP.gate.x;
  spy.z = MAP.gate.z;
  g.step(1 / 60);
  assert.equal(tr.state, 'secured');
  assert.equal(g.securedCount, 1);
  // 泥棒は捕まえられない
  thief.x = spy.x + 1;
  thief.z = spy.z;
  assert.equal(g.canArrest(spy, thief), false, 'スパイが泥棒を捕まえられる');
  // 本物の警官は泥棒を捕まえられる
  assert.equal(g.canArrest(realCop, thief), true);
});

// ---- 泥棒の姿のスパイ -----------------------------------------------------
test('泥棒姿のスパイはゲートのお宝を拾って元の台座に戻せる（元の位置以外は不可）', () => {
  const g = makeGame({ playerRole: 'thief', playerSpy: 'always', spyMode: 'thieves' });
  const spy = g.player;
  assert.equal(spy.role, ROLE.THIEF_SPY);
  const t0 = g.treasures[0];
  t0.state = 'secured';
  t0.x = MAP.gate.x;
  t0.z = MAP.gate.z + 1;
  park(g, [spy]);
  spy.x = MAP.gate.x;
  spy.z = MAP.gate.z + 1;
  g.setPlayerMove(0, 0);
  g.setAction(true);
  g.setAction(false);
  assert.equal(spy.carrying, t0.id);
  assert.equal(t0.state, 'returning');
  assert.equal(g.spyActOf(spy), 'return');
  // 元の位置以外では置けない
  spy.x = t0.home.x + 6;
  spy.z = t0.home.z + 6;
  g.setAction(true);
  g.setAction(false);
  assert.equal(t0.state, 'returning');
  // 台座の上で置ける
  spy.x = t0.home.x;
  spy.z = t0.home.z;
  g.setAction(true);
  g.setAction(false);
  assert.equal(t0.state, 'vault');
  assert.equal(t0.x, t0.home.x);
  assert.equal(t0.z, t0.home.z);
  assert.equal(g.securedCount, 0);
  assert.ok(spy.ai.returnCd >= CFG.returnCooldown - 0.01);
  // 泥棒は捕まえられない（スパイ自身）
  const realThief = take(g, (a) => a.role === ROLE.THIEF);
  realThief.x = spy.x + 1;
  assert.equal(g.canArrest(realThief, spy), false);
});

test('泥棒スパイのホイッスル通報は警官に位置を知らせ、直後は怪しまれる（Build 10）', () => {
  const g = makeGame({ playerRole: 'thief', playerSpy: 'always', spyMode: 'thieves' });
  const spy = g.player;
  const mate = take(g, (a) => a.role === ROLE.THIEF && !a.isSpy);
  park(g, [spy, mate]);
  mate.x = spy.x + 2;
  mate.z = spy.z;
  assert.equal(g.whistle(spy), true);
  assert.equal(g.pings.length, 1);
  assert.equal(g.pings[0].type, 'whistle');
  assert.ok(spy.spyWhistleT > 0);
  assert.equal(g.spyActOf(spy), 'whistle');
  // 通報直後を本物の泥棒に 5.5m で見られると発覚する
  mate.x = spy.x + 3;
  mate.z = spy.z;
  for (let i = 0; i < 45 && !spy.exposed; i++) {
    mate.x = spy.x + 3;
    mate.z = spy.z;
    g.step(1 / 60);
  }
  assert.equal(spy.exposed, true, '通報直後を見られてもバレない');
});

// ---- CPU：全ステージで壁・スロープに引っかからない -----------------------
test('全5ステージで CPU が壁・スロープで引っかからず、破綻しない', () => {
  const ids = Object.keys(STAGE_MAPS);
  assert.ok(ids.length >= 5, 'ステージが5つ未満');
  for (const id of ids) {
    const g = new Game({ seed: 91, stage: id, players: 8, autoplay: true, duration: 200 });
    const start = new Map(g.agents.map((a) => [a.id, { x: a.x, z: a.z }]));
    let longestStuck = new Map();
    let moveDist = new Map(g.agents.map((a) => [a.id, 0]));
    let stuckRun = new Map(g.agents.map((a) => [a.id, 0]));
    const DT = 1 / 30;
    for (let i = 0; i < 60 / DT && g.phase === 'playing'; i++) {
      const before = new Map(g.agents.map((a) => [a.id, { x: a.x, z: a.z }]));
      g.step(DT);
      for (const a of g.agents) {
        if (a.state !== 'free') continue;
        const b = before.get(a.id);
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        moveDist.set(a.id, moveDist.get(a.id) + d);
        // 地図の外・建物の中にめり込んでいないか
        assert.ok(Number.isFinite(a.x) && Number.isFinite(a.z), `${id}: ${a.name} が NaN`);
        assert.ok(
          a.x > g.map.bounds.minX && a.x < g.map.bounds.maxX && a.z > g.map.bounds.minZ && a.z < g.map.bounds.maxZ,
          `${id}: ${a.name} が街の外`,
        );
        const inside = g.colliders.some((o) => {
          if (o.levels && !o.levels.includes(a.level || 0)) return false;
          return Math.abs(a.x - o.x) < o.w / 2 - 0.2 && Math.abs(a.z - o.z) < o.d / 2 - 0.2;
        });
        assert.equal(inside, false, `${id}: ${a.name} が建物の中`);
        // 「引っかかり」が続いているフレームを数える
        if (a.stuckT > 0.5) {
          stuckRun.set(a.id, stuckRun.get(a.id) + DT);
          longestStuck.set(a.id, Math.max(longestStuck.get(a.id) || 0, stuckRun.get(a.id)));
        } else {
          stuckRun.set(a.id, 0);
        }
      }
    }
    for (const a of g.agents) {
      const run = longestStuck.get(a.id) || 0;
      assert.ok(run < 4.0, `${id}: ${a.name} が ${run.toFixed(1)}秒引っかかったまま`);
      // 60秒間ずっと自由だった CPU は、ちゃんと動き続けている（壁の前で固まらない）
      if (a.state === 'free') {
        const moved = moveDist.get(a.id);
        assert.ok(moved > 8, `${id}: ${a.name} がほとんど動いていない (${moved.toFixed(1)}m)`);
      }
    }
    assert.ok(['playing', 'ended'].includes(g.phase));
  }
});

// ---- 遊び方（全言語） -----------------------------------------------------
test('あそびかたは全14言語で新しい勝利条件・スパイ仕様を説明している', () => {
  const keys = [
    'rule.cop',
    'rule.thief',
    'rule.spy',
    'howto.goalCopDesc',
    'howto.goalThiefDesc',
    'howto.spyDesc',
    'howto.spyActDesc',
    'howto.betrayDesc',
  ];
  for (const lang of LANGS.map((l) => l.id)) {
    for (const key of keys) {
      const v = STRINGS[key]?.[lang];
      assert.ok(v && v.length > 10, `${key}/${lang} がない`);
      assert.ok(!/[{}]/.test(v.replace(/\{[a-z]+\}/g, '')), `${key}/${lang} に置換ミス`);
    }
    // 数字の条件（5.5m・0.6秒）は言語を問わず数字で伝わる
    assert.match(STRINGS['howto.spyActDesc'][lang], /5[.,]5/, `howto.spyActDesc/${lang} に5.5mがない`);
    assert.match(STRINGS['howto.spyActDesc'][lang], /0[.,]6/, `howto.spyActDesc/${lang} に0.6秒がない`);
  }
  // 「全部運ぶ」の旧文言が残っていない（ja/en）
  assert.ok(!/すべて運べば勝ち|all 5 treasures|all five treasures/.test(t('rule.thief', 'ja') + t('rule.thief', 'en')));
  // 画面側にも新しい行がある
  const html = read('www/index.html');
  assert.match(html, /howto\.spyActDesc/);
  assert.match(html, /id="rulePick"/);
  assert.match(html, /id="spyBanner"/);
  assert.match(html, /Build 10/);
});

test('ビルド番号は10（TestFlight 発火はしていない）', () => {
  const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
  const versions = [...pbx.matchAll(/CURRENT_PROJECT_VERSION = (\d+);/g)].map((m) => Number(m[1]));
  assert.deepEqual(versions, [10, 10]);
  assert.match(read('www/index.html'), /1\.0\.0 · Build 10/);
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts.test, /test\/build10\.test\.js/);
});
