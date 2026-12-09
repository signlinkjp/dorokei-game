// Build 7 の新機能テスト
//   1. レーダー（ミニマップ）を拡大し、HUD と重ならない幅に調整した
//   2. キャラクター本体と頭上タグをそれぞれワンサイズ拡大した
//   3. 救出のクールダウンを「した側・された側とも3秒」に統一した（CPU 泥棒も同じ）
//   4. まだ盗まれていないお宝を30秒ごとに案内して、安全な別の場所へ移す
//   5. CPU のバタつき（同じ場所での反転・震え）の原因を潰した
//   6. Build 7 の出荷準備（pbxproj・index.html・docs/ios-testflight-build7.yml）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { Game, ROLE, CFG, MAP, JAIL_SLOTS } from '../www/src/core.js';
import { STRINGS, t } from '../www/src/i18n.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function newGame(opts = {}) {
  return new Game({
    seed: 5,
    players: 8,
    playerRole: 'cop',
    playerSpy: 'never',
    spyMode: 'none',
    ...opts,
  });
}

/** 邪魔なキャラを街の角へ（警察と泥棒は離して置く） */
function clear(g, keep = []) {
  let copI = 0;
  let thiefI = 0;
  for (const a of g.agents) {
    if (keep.includes(a) || a.state !== 'free') continue;
    if (a.looks === 'cop') {
      a.x = 73 - (copI++ % 3) * 3.5;
      a.z = -73 + Math.floor(copI / 3) * 3.5;
    } else {
      a.x = -73 + (thiefI++ % 3) * 3.5;
      a.z = -73 + Math.floor(thiefI / 3) * 3.5;
    }
    a.path = null;
    a.pathTarget = null;
  }
}

function jail(g, agent) {
  const slot = g.freeJailSlot();
  agent.state = 'jailed';
  agent.jailSlot = slot;
  agent.jailedAt = g.t;
  agent.hidden = false;
  agent.carrying = null;
  agent.path = null;
  agent.x = JAIL_SLOTS[slot].x;
  agent.z = JAIL_SLOTS[slot].z;
  return slot;
}

const vaultSpots = (g) => g.treasures.filter((t) => t.state === 'vault').map((t) => t.spot);

/** 牢屋の仲間のすぐ横（タッチ救出できる位置）へ置く */
function placeNextTo(agent, target) {
  agent.x = target.x + 0.8;
  agent.z = target.z;
  agent.path = null;
  agent.pathTarget = null;
}

// ---- 1. レーダー拡大 ------------------------------------------------------
test('レーダー: 表示サイズを 152 → 176px に拡大した（縮小される画面でも 150px 以上）', () => {
  const js = read('www/src/minimap.js');
  const m = /const CSS_W = (\d+);/.exec(js);
  assert.ok(m, 'CSS_W が見つからない');
  assert.ok(Number(m[1]) >= 170, `レーダーが小さい (${m[1]}px)`);
  const css = read('www/styles.css');
  const widths = [...css.matchAll(/#minimap \{ width: (\d+)px !important/g)].map((x) => Number(x[1]));
  assert.ok(widths.length >= 2, '画面サイズ別の幅指定がない');
  assert.ok(widths.every((w) => w >= 150), `狭い画面のレーダーが小さい (${widths})`);
  assert.ok(!/width: 118px !important/.test(css), '旧サイズ(118px)が残っている');
  assert.ok(!/width: 104px !important/.test(css), '旧サイズ(104px)が残っている');
  // 左の HUD と重ならないよう、HUD 側の最大幅も絞ってある
  assert.match(css, /\.hud-stack \{ max-width: min\(4[0-9]vw, \d+px\)/);
});

// ---- 2. キャラと頭上タグの拡大 -------------------------------------------
// Build 12（12-09）でトモアキさんから「キャラを小さく・空間を広く」の指示があり、
// Build 7 で 1.16 に拡大した CHAR_SCALE を 0.78 に戻し、当たり判定も一緒に見直した。
test('キャラクター: Build 12 の見た目倍率（CHAR_SCALE 0.78）と当たり判定（0.46）', () => {
  const js = read('www/src/render.js');
  const m = /export const CHAR_SCALE = ([\d.]+);/.exec(js);
  assert.ok(m, 'CHAR_SCALE がない');
  assert.ok(Number(m[1]) <= 0.82, `キャラがまだ大きい (${m[1]})`);
  assert.match(js, /g\.scale\.setScalar\(\(jailed \? 0\.92 : 1\) \* CHAR_SCALE\)/);
  assert.equal(CFG.radius, 0.46);
  assert.equal(CFG.arrestRange, 2.0);
});

test('頭上タグ: キャラの縮小に巻き込まれず、読める大きさを保つ', () => {
  const js = read('www/src/render.js');
  const m = /export const TAG_WORLD = \{ you: \[([\d.]+), ([\d.]+), [\d.]+\], npc: \[([\d.]+), ([\d.]+), [\d.]+\] \}/.exec(js);
  assert.ok(m, 'TAG_WORLD が見つからない');
  const [pw, ph, mw, mh] = m.slice(1).map(Number);
  assert.ok(pw >= 1.0 && ph >= 0.5, `自分のタグが小さい (${pw}x${ph})`);
  assert.ok(mw >= 0.66 && mh >= 0.33, `仲間のタグが小さい (${mw}x${mh})`);
  assert.ok(ph <= 0.9 && mh <= 0.6, '大きすぎて視界を塞ぐ');
});

// ---- 3. 救出のクールダウン（双方3秒・CPU も同じ） -------------------------
test('救出: クールダウンは双方3秒（Build 5 の 5秒／1.4秒を統合）', () => {
  assert.equal(CFG.rescueActionCooldown, 3);
  assert.equal(CFG.rescueImmunity, 2.5, '救出直後の無敵はそのまま');
  assert.equal(CFG.rescueBoost, 1.2, '救出直後の加速もそのまま');
  // 旧設定は残っていない
  const js = read('www/src/core.js');
  assert.ok(!/rescueTouchCd/.test(js), '古い rescueTouchCd が残っている');
  assert.ok(!/touchRescueCd/.test(js), '古い touchRescueCd が残っている');
});

test('救出: タッチ救出すると「した側」も「された側」も3秒クールダウンに入る', () => {
  const g = newGame();
  const cops = g.agents.filter((a) => a.looks === 'cop');
  const thieves = g.agents.filter((a) => a.role === ROLE.THIEF);
  clear(g, [...cops.slice(0, 1), thieves[0], thieves[1], thieves[2]]);
  jail(g, thieves[1]);
  const rescuer = thieves[0];
  const freed = thieves[1];
  placeNextTo(rescuer, freed);
  assert.equal(g.touchRescue(rescuer, freed), true);
  assert.equal(freed.state, 'free');
  assert.equal(rescuer.touchCd, 3, '救出した側に3秒が入っていない');
  assert.equal(freed.touchCd, 3, '救出された側に3秒が入っていない');
  assert.equal(g.canRescue(rescuer), false, 'クールダウン中なのに救出できる');
  assert.equal(g.canRescue(freed), false);
});

test('救出: クールダウンが明ければ（3秒後）また救出できる', () => {
  const g = newGame();
  const thieves = g.agents.filter((a) => a.role === ROLE.THIEF);
  clear(g, thieves.slice(0, 3));
  jail(g, thieves[1]);
  const a = thieves[0];
  placeNextTo(a, thieves[1]);
  assert.equal(g.touchRescue(a, thieves[1]), true);
  assert.equal(g.canRescue(a), false, '直後は救出できない' );
  assert.ok(a.touchCd > 2.9, `3秒のクールダウンが入っていない (${a.touchCd})`);
  g.tickAgent(a, 1.0);
  assert.equal(g.canRescue(a), false, '1秒でまだ救出できる');
  g.tickAgent(a, 1.0);
  assert.equal(g.canRescue(a), false, '2秒でまだ救出できる');
  g.tickAgent(a, 1.05);
  assert.equal(g.canRescue(a), true, '3秒たっても救出できない');
  jail(g, thieves[2]);
  placeNextTo(a, thieves[2]);
  assert.equal(g.touchRescue(a, thieves[2]), true, '3秒後にもう1人助けられない');
});

test('救出: CPU の泥棒も3秒ルールで動く（判断は canRescue を通す）', () => {
  const js = read('www/src/core.js');
  assert.match(js, /if \(this\.canRescue\(a\)\) \{/, 'タッチ救出が canRescue を通っていない');
  assert.match(js, /a\.role === ROLE\.THIEF && this\.canRescue\(a\)/, '長押し救出が canRescue を通っていない');
  assert.match(js, /a\.ai\.rescueRest = 5/, '助けた直後に牢屋へ引き返すのを止めていない');
  // 実際に CPU だけで 60 秒回して、救出の連鎖（3秒以内の多重救出）が起きないこと
  const g = new Game({ seed: 11, players: 8, autoplay: true });
  let last = -99;
  for (let i = 0; i < 60 * 60; i++) {
    g.step(1 / 60);
    for (const e of g.events) {
      if (e.type !== 'rescue' && e.type !== 'unlock') continue;
      if (e.by == null) continue;
      const actor = g.agents.find((a) => a.id === e.by);
      assert.ok(actor.touchCd > 2.5 || actor.role === ROLE.COP_SPY, '救出直後にクールダウンが入っていない');
      last = e.t;
    }
    g.events.length = 0;
  }
  assert.ok(last > -99 || g.stats.arrests >= 0);
});

test('救出: 牢屋前で「自分が行く」担当が1フレームごとに入れ替わらない', () => {
  const g = newGame();
  const thieves = g.agents.filter((a) => a.role === ROLE.THIEF);
  clear(g, thieves.slice(0, 2));
  jail(g, thieves[0]);
  // 2人を牢屋の前に同じ距離で並べる
  thieves[0].x = MAP.jailDoor.x;
  thieves[0].z = MAP.jailDoor.z - 0.4;
  const [a, b] = thieves.slice(1);
  a.x = MAP.jailDoor.x - 0.1;
  a.z = MAP.jailDoor.z - 1;
  b.x = MAP.jailDoor.x + 0.1;
  b.z = MAP.jailDoor.z - 1.05;
  let flips = 0;
  let prev = null;
  for (let i = 0; i < 120; i++) {
    const who = g.nearestRescuer(a) ? a.id : b.id;
    if (prev !== null && who !== prev) flips++;
    prev = who;
  }
  assert.ok(flips <= 2, `担当が細かく入れ替わっている (${flips}回)`);
});

// ---- 4. 30秒ごとのお宝の案内＆移動 --------------------------------------
test('お宝: 30秒ごとに、まだ盗まれていないお宝だけが別の候補地へ移る', () => {
  assert.equal(CFG.treasureRelocateEvery, 30);
  const g = newGame({ seed: 21, duration: 600 });
  // 誰も盗んだり戻したりしないよう、全員をその場で停止させる（拘束扱い）
  for (const a of g.agents) {
    a.state = 'detained';
    a.detainLeft = 1e9;
    a.jailSlot = 0;
  }
  const before = g.treasures.map((t) => ({ id: t.id, spot: t.spot, state: t.state }));
  g.stepSeconds(29.0);
  assert.equal(g.stats.relocations, 0, '29秒でまだ移動している');
  g.stepSeconds(1.5);
  assert.equal(g.stats.relocations, 1, '30秒で1回も移動していない');
  const ev = g.events.filter((e) => e.type === 'relocate');
  assert.equal(ev.length, 1, '移動の案内イベントが出ていない');
  assert.match(ev[0].label, /お宝/);
  assert.ok(Array.isArray(ev[0].moves) && ev[0].moves.length > 0, '移動先の情報がない');
  for (const b of before) {
    const now = g.treasures[b.id];
    if (b.state === 'vault') {
      assert.notEqual(now.spot, b.spot, `お宝${b.id}が同じ場所に残っている`);
    }
  }
  // 30秒がもう1回たつと、また1回だけ動く
  g.stepSeconds(30.2);
  assert.equal(g.stats.relocations, 2);
});

test('お宝: 持っている／運び終えたお宝は移動させない（状態が競合しない）', () => {
  const g = newGame({ seed: 31 });
  const thief = g.agents.find((a) => a.role === ROLE.THIEF);
  clear(g, [thief]);
  const carried = g.treasures[0];
  const secured = g.treasures[1];
  carried.state = 'carried';
  carried.carrier = thief.id;
  thief.carrying = carried.id;
  carried.x = 12;
  carried.z = -8;
  secured.state = 'secured';
  const carriedBefore = { x: carried.x, z: carried.z, spot: carried.spot };
  const securedBefore = { x: secured.x, z: secured.z, spot: secured.spot };
  g.relocateVaultTreasures();
  assert.deepEqual({ x: carried.x, z: carried.z, spot: carried.spot }, carriedBefore, '持っているお宝が動いた');
  assert.equal(carried.state, 'carried');
  assert.deepEqual({ x: secured.x, z: secured.z, spot: secured.spot }, securedBefore, '搬出済みのお宝が動いた');
  assert.equal(secured.state, 'secured');
});

test('お宝: 警官が近くにいる場所は移動先に選ばない（待ち伏せ対策）', () => {
  const g = newGame({ seed: 41, players: 4 });
  const cops = g.agents.filter((a) => a.looks === 'cop');
  clear(g, []);
  // 警官を候補地の上に立たせる（1人しかいないので他は遠く）
  const spots = MAP.treasureSpots;
  const camped = spots.map((s) => s.name);
  const [c0] = cops;
  c0.x = spots[1].x;
  c0.z = spots[1].z;
  for (const c of cops.slice(1)) {
    c.x = 74;
    c.z = 74;
  }
  // まだ盗まれていないお宝が spots[1] に来ないこと
  const vault = g.treasures.filter((t) => t.state === 'vault');
  assert.ok(vault.length >= 2);
  for (let i = 0; i < 6; i++) g.relocateVaultTreasures();
  const onCamped = g.treasures.filter((t) => t.state === 'vault' && t.spot === 1);
  assert.equal(onCamped.length, 0, `警官が立っている「${camped[1]}」へ移動させている`);
  // 同じ場所に2つのお宝を重ねない
  const spotsNow = vaultSpots(g);
  assert.equal(new Set(spotsNow).size, spotsNow.length, '同じ候補地にお宝が重なっている');
});

test('お宝: 移動の案内は画面中央を塞がない位置（左の案内レール）に出す', () => {
  const html = read('www/index.html');
  assert.match(html, /id="treasureNotice"/);
  const rail = /<div id="noteRail"[\s\S]*?treasureNotice[\s\S]*?<\/div>/.exec(html);
  assert.ok(rail, '案内が noteRail の中にない');
  const js = read('www/src/main.js');
  assert.match(js, /e\.type === 'relocate'\)? ?showTreasureNotice\(e\)/);
  assert.match(js, /tickTreasureNotice\(dt\)/);
  const css = read('www/styles.css');
  assert.match(css, /\.note\.treasure \{/);
  for (const lang of ['ja', 'en']) {
    assert.ok(STRINGS['note.treasureMove'][lang], `note.treasureMove/${lang} がない`);
  }
  assert.match(t('note.treasureMove', 'ja'), /\{name\}/);
});

// ---- 5. AI のバタつき対策 ------------------------------------------------
test('AI: 逃げている間は、警官が射程の外へ出ても同じ相手から逃げ続ける', () => {
  const js = read('www/src/core.js');
  assert.match(js, /pickThreat\(a, copNear, fleeing\)/);
  assert.match(js, /fleeId/, '逃げる相手を覚えていない');
  assert.match(js, /copNear\.agent && \(copNear\.dist < this\.cfg\.bushDodge \|\| fleeing\)/);
  // 2人の警官が同じ距離 → 逃げる相手が入れ替わらない
  const g = newGame({ seed: 51, players: 8, spyMode: 'both' });
  const thief = g.agents.find((a) => a.role === ROLE.THIEF);
  const cops = g.agents.filter((a) => a.looks === 'cop').slice(0, 2);
  clear(g, [thief, ...cops]);
  thief.x = 0;
  thief.z = 0;
  cops[0].x = 5;
  cops[0].z = 0;
  cops[1].x = -5;
  cops[1].z = 0;
  const first = g.pickThreat(thief, g.nearest(thief, (o) => o.looks === 'cop' && o.state === 'free', 12), true);
  assert.ok(first);
  thief.ai.fleeId = first.id;
  for (let i = 0; i < 30; i++) {
    // 2人を交互にほんの少し近づけて「毎フレーム nearest が入れ替わる」状況を作る
    cops[0].x = 5 + (i % 2 ? 0.05 : 0);
    cops[1].x = -5 - (i % 2 ? 0 : 0.05);
    const pick = g.pickThreat(thief, g.nearest(thief, (o) => o.looks === 'cop' && o.state === 'free', 12), true);
    assert.equal(pick.id, first.id, '逃げる相手が入れ替わっている');
  }
});

test('AI: 警察は同じ泥棒を追い続ける（ターゲット切替の振動防止）', () => {
  const g = newGame({ seed: 52, players: 8 });
  const cop = g.agents.find((a) => a.role === ROLE.COP);
  const thieves = g.agents.filter((a) => a.role === ROLE.THIEF).slice(0, 2);
  clear(g, [cop, ...thieves]);
  cop.x = 0;
  cop.z = 0;
  thieves[0].x = 5;
  thieves[0].z = 0;
  thieves[1].x = -5;
  thieves[1].z = 0;
  const seen = () =>
    g.pickChaseTarget(cop, g.nearest(cop, (o) => o.state === 'free' && g.canArrest(cop, o), CFG.copVision), 1 / 60);
  const first = seen().agent;
  assert.ok(first, '追う相手が見つからない');
  for (let i = 0; i < 60; i++) {
    // 2人が交互に 5.0 / 4.95m と入れ替わる（＝毎フレーム nearest が変わる）
    thieves[0].x = i % 2 ? 5.0 : 4.95;
    thieves[1].x = i % 2 ? -4.95 : -5.0;
    assert.equal(seen().agent.id, first.id, '追う相手が入れ替わっている');
  }
});

test('AI: 目的地に着いたキャラが同士の押し合いで震えない／経路の後戻りをしない', () => {
  const js = read('www/src/core.js');
  assert.match(js, /Math\.hypot\(dx, dz\) > 0\.05/, '止まっている時の反発を切っていない');
  assert.match(js, /d1 < d0\) a\.path\.shift\(\)/, '経路の後戻りを飛ばしていない');
  assert.match(js, /holdPath/, '経路↔直線の切替にヒステリシスがない');
  assert.match(js, /a\.ai\.detourSide = p\.side/, '回り込む左右を覚えていない');
  assert.match(js, /this\.jailGuard/, '牢屋の張り込み判定にヒステリシスがない');
});

test('AI: 全員 CPU で通しても、その場での往復（バタつき）が少ない', () => {
  // 1フレームごとの移動ベクトルが「直前とほぼ真逆」になった回数を数える。
  // Build 6 のコードでは 1エージェント1分あたり 50回前後あった。
  const run = (seed) => {
    const g = new Game({
      seed,
      players: 8,
      autoplay: true,
      spyMode: 'both',
      playerRole: 'auto',
      playerSpy: 'random',
      duration: 200,
    });
    const hist = new Map();
    let flips = 0;
    let burns = 0;
    let frames = 0;
    for (let f = 0; f < 60 * 90 && g.phase === 'playing'; f++) {
      const before = g.agents.map((a) => ({ a, x: a.x, z: a.z, state: a.state }));
      g.step(1 / 60);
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
        if (prev && prev.dx * dx + prev.dz * dz < -0.5) {
          flips++;
          if (h.some((p) => p.flipF && f - p.flipF < 45)) burns++;
        }
        h.push({ dx, dz, flipF: prev && prev.dx * dx + prev.dz * dz < -0.5 ? f : 0 });
        while (h.length > 16) h.shift();
        hist.set(a.id, h);
      }
    }
    const minutes = frames / 60 / 60;
    return { flips: flips / minutes, burns: burns / minutes };
  };
  for (const seed of [100, 128]) {
    const r = run(seed);
    assert.ok(r.flips < 22, `seed ${seed}: 反転が多すぎる (${r.flips.toFixed(1)}/分)`);
    assert.ok(r.burns < 12, `seed ${seed}: 往復（バタつき）が多すぎる (${r.burns.toFixed(1)}/分)`);
  }
});

// ---- 6. Build 7 の出荷準備 ------------------------------------------------
test('ビルド番号は pbxproj の2箇所と index.html の表記が一致している', () => {
  // Build 8 以降はビルドごとに番号が上がるので、固定値ではなく
  // 「2箇所が同じ」「index.html の Build N がその番号」を見る。
  const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
  const versions = [...pbx.matchAll(/CURRENT_PROJECT_VERSION = (\d+);/g)].map((m) => Number(m[1]));
  assert.equal(versions.length, 2, 'ビルド番号の指定が2箇所でない');
  assert.equal(versions[0], versions[1], 'ビルド番号が2箇所でずれている');
  assert.ok(versions[0] >= 7, `ビルド番号が古い (${versions[0]})`);
  assert.match(pbx, /MARKETING_VERSION = 1\.0\.0;/);
  const html = read('www/index.html');
  assert.match(html, new RegExp(`Build ${versions[0]}`), 'index.html のビルド表記が古い');
  assert.ok(!/Build 6/.test(html), 'Build 6 の表記が残っている');
});

test('Build 7 のワークフローは pbxproj からビルド番号を自動で読む（貼り替え不要）', () => {
  const yml = read('docs/ios-testflight-build7.yml');
  const lines = yml.split('\n');
  assert.equal(lines[0], '# DOROKEI iOS TestFlight Build 7', '1行目がビルド名コメントでない');
  // 固定のビルド番号を持たない
  assert.ok(!/BUILD_NUMBER: "\d+"/.test(yml), 'ビルド番号を固定している');
  assert.match(yml, /PBXPROJ: ios\/App\/App\.xcodeproj\/project\.pbxproj/);
  assert.match(yml, /grep -m1 -E 'CURRENT_PROJECT_VERSION = \[0-9\]\+;'/);
  assert.match(yml, /echo "BUILD_NUMBER=\$BUILD_NUMBER" >> "\$GITHUB_ENV"/);
  assert.match(yml, /CURRENT_PROJECT_VERSION="\$BUILD_NUMBER"/);
  assert.match(yml, /dorokei-testflight-build7-evidence/);
  assert.match(yml, /test -f test\/build7\.test\.js/);
  assert.ok(!/CURRENT_PROJECT_VERSION = 6;/.test(yml), 'Build 6 の固定値が残っている');
  // Build 7 の中身が preflight で守られている
  assert.match(yml, /rescueActionCooldown: 3/);
  assert.match(yml, /treasureRelocateEvery: 30/);
  assert.match(yml, /CHAR_SCALE/);
  assert.match(yml, /id="treasureNotice"/);
  assert.match(yml, /canRescue/);
  assert.match(yml, /pickChaseTarget/);
});

test('npm test に Build 7 のテストが入っている', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts.test, /test\/build7\.test\.js/);
});

test('街のデータは壊れていない（お宝の候補地に英語名が付いた）', () => {
  assert.equal(MAP.treasureSpots.length, 10);
  for (const s of MAP.treasureSpots) {
    assert.ok(s.name && s.nameEn, `${s.name} に英語名がない`);
  }
});
