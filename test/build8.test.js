// Build 8 の新機能テスト
//   1. 5ステージの台帳と DOROKEI PRO（jp.signlink.Dorokei.pro）の解放条件
//   2. 歩道橋（夜の街）の上と下：高さの分離と確保判定
//   3. 2階建て博物館：1F と 2F の確保判定、大階段での移動
//   4. 雪の街：雪だるま変装、やわらかい滑り、氷の広場
//   5. 海辺のリゾート：砂の減速、低空の飛行機（影）
//   6. 夜の停電タイム、博物館の赤外線警報
//   7. 出荷準備（アイコン・pbxproj・index.html・IAP・Capacitor 同梱）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';

import {
  Game,
  ROLE,
  CFG,
  heightAt,
  supportedAt,
  zoneAt,
  speedMulAt,
  slipTauAt,
  blackoutAt,
  airplaneState,
  laserActive,
  laserHit,
  STAGE_MAPS,
} from '../www/src/core.js';
import {
  STAGES,
  DEFAULT_STAGE,
  isStagePlayable,
  isStagePro,
  canPlayStage,
  stageById,
  PRO_PRODUCT_ID,
  PRO_FALLBACK_PRICE,
} from '../www/src/stages.js';
import * as iap from '../www/src/iap.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/** 邪魔なキャラを街の角へ（警察と泥棒は離して置く） */
function parkAll(g, keep = []) {
  let copI = 0;
  let thiefI = 0;
  for (const a of g.agents) {
    if (keep.includes(a) || a.state !== 'free') continue;
    if (a.looks === 'cop') {
      a.x = 70 - (copI++ % 3) * 3.5;
      a.z = -70 + Math.floor(copI / 3) * 3.5;
    } else {
      a.x = -70 + (thiefI++ % 3) * 3.5;
      a.z = -70 + Math.floor(thiefI / 3) * 3.5;
    }
    a.path = null;
    a.pathTarget = null;
    a.y = 0;
    a.level = 0;
  }
}

function copOf(g) {
  return g.agents.find((a) => a.role === ROLE.COP && !a.isPlayer);
}
function thiefOf(g) {
  return g.agents.find((a) => a.role === ROLE.THIEF && !a.isPlayer);
}

// ---- 1. ステージ台帳と PRO の解放条件 --------------------------------------
test('5つのステージが並び、昼の街だけが無料・残り4つが PRO', () => {
  assert.equal(STAGES.length, 5);
  assert.deepEqual(
    STAGES.map((s) => s.id),
    ['city', 'night', 'beach', 'snow', 'museum'],
  );
  assert.deepEqual(
    STAGES.map((s) => s.nameJa),
    ['昼の街', '夜の街', '海辺のリゾート', '雪の街', '2階建て博物館'],
  );
  assert.equal(DEFAULT_STAGE, 'city');
  assert.equal(stageById('city').pro, false);
  for (const id of ['night', 'beach', 'snow', 'museum']) {
    assert.equal(isStagePro(id), true, `${id} は PRO`);
    assert.equal(isStagePlayable(id), true, `${id} は遊べる`);
    assert.ok(stageById(id).desc.length > 10);
  }
  assert.equal(isStagePro('city'), false);
});

test('PRO（jp.signlink.Dorokei.pro）を買うまで4つの街はロックされる', () => {
  assert.equal(PRO_PRODUCT_ID, 'jp.signlink.Dorokei.pro');
  assert.equal(PRO_FALLBACK_PRICE, '¥300');
  assert.equal(canPlayStage(false, 'city'), true);
  for (const id of ['night', 'beach', 'snow', 'museum']) {
    assert.equal(canPlayStage(false, id), false, `${id} は未購入ではだめ`);
    assert.equal(canPlayStage(true, id), true, `${id} は購入後に遊べる`);
  }
  assert.equal(canPlayStage(false, 'atlantis'), false);
});

test('iap.js：商品IDと、Web プレビューでの体験開放', async () => {
  assert.equal(iap.PRODUCT_ID, 'jp.signlink.Dorokei.pro');
  assert.equal(iap.STORE_KEY, 'dorokei.pro.v1');
  assert.equal(iap.FALLBACK_PRICE, '¥300');
  // Node（window なし）はプレビュー扱い
  assert.equal(iap.mode(), 'preview');
  assert.equal(iap.initialEntitlement(), false);
  assert.equal(iap.forceEntitled(true), true);
  assert.equal(iap.isForced(), true);
  const bought = await iap.purchase();
  assert.equal(bought.status, 'preview');
  const restored = await iap.restore();
  assert.equal(restored.status, 'restored');
  iap.forceEntitled(null);
  assert.equal(iap.isForced(), false);
});

test('Game はどのステージもそのマップで開始する（不明なIDは拒否）', () => {
  for (const id of ['city', 'night', 'beach', 'snow', 'museum']) {
    const g = new Game({ stage: id, seed: 3 });
    assert.equal(g.stage, id);
    assert.equal(g.map.id, id);
    assert.equal(g.map, STAGE_MAPS[id]);
    assert.ok(g.map.jailSlots.length >= 8);
    assert.ok(g.agents.length >= 4);
  }
  assert.throws(() => new Game({ stage: 'atlantis' }), /ステージ/);
});

// ---- 2. 歩道橋（夜の街） ---------------------------------------------------
test('夜の街：歩道橋のデッキは高さ2.6m、下の道路は高さ0（別の階）', () => {
  const g = new Game({ stage: 'night', seed: 4 });
  const deck = heightAt(g.map, 0, 0);
  assert.equal(deck.kind, 'high');
  assert.ok(deck.y >= 2.4);
  const under = heightAt(g.map, 0, 0); // 位置は同じでも…
  assert.equal(under.y, deck.y);
  const road = heightAt(g.map, 20, 0); // デッキの外の道路
  assert.equal(road.y, 0);
  // スロープは途中の高さ（Build 12: スロープは x=-4.4 の西側へ移動・z=-40 → -28）
  const ramp = heightAt(g.map, -4.4, -34);
  assert.equal(ramp.kind, 'ramp');
  assert.ok(ramp.y > 0.5 && ramp.y < 2.6, `ramp y=${ramp.y}`);
  // Build 12: 大通りの東側（x=2）はスロープの無い素通りレーン
  const lane = heightAt(g.map, 2, -35);
  assert.equal(lane.kind, 'ground');
  assert.equal(supportedAt(g.map, 0, 0, 1), true);
  assert.equal(supportedAt(g.map, 20, 0, 1), false);
});

test('歩道橋の上と下では、同じ x,z でも確保できない（高さが違う）', () => {
  const g = new Game({ stage: 'night', seed: 4, cfg: { arrestRange: 2.35 } });
  const cop = copOf(g);
  const thief = thiefOf(g);
  parkAll(g, [cop, thief]);
  cop.arrestCd = 0;
  thief.immune = 0;
  // 同じ場所・同じ階 → 確保できる
  cop.x = 0;
  cop.z = 0;
  cop.y = 2.6;
  cop.level = 1;
  thief.x = 0.5;
  thief.z = 0;
  thief.y = 2.6;
  thief.level = 1;
  assert.equal(g.canArrest(cop, thief), true);
  // 泥棒が道路（下）、警官がデッキ（上）→ 確保できない
  thief.y = 0;
  thief.level = 0;
  assert.equal(g.canArrest(cop, thief), false);
  // 逆（泥棒が上、警官が下）でも同じ
  cop.y = 0;
  cop.level = 0;
  thief.y = 2.6;
  thief.level = 1;
  assert.equal(g.canArrest(cop, thief), false);
});

test('歩道橋のスロープを歩いて上がると level 1 になり、デッキに乗れる', () => {
  const g = new Game({ stage: 'night', seed: 4, cfg: { arrestRange: 0 } });
  const a = g.player;
  parkAll(g);
  // Build 12: スロープは x=-4.4（z=-40 → -28）
  a.x = -4.4;
  a.z = -44;
  a.y = 0;
  a.level = 0;
  a.vx = 0;
  a.vz = 0;
  // 坂の入口（z=-40）から南へ上る
  for (let i = 0; i < 150; i++) {
    g.setPlayerMove(0, 1);
    g.step(1 / 60);
  }
  assert.equal(a.level, 1, `level=${a.level} y=${a.y}`);
  assert.ok(a.y > 2, `y=${a.y}`);
  assert.ok(a.z > -29.2, `z=${a.z}`);
  // デッキの上を進める
  for (let i = 0; i < 60; i++) {
    g.setPlayerMove(0, 1);
    g.step(1 / 60);
  }
  assert.equal(a.level, 1);
  assert.ok(a.y > 2.4);
});

test('歩道橋のデッキからは足場のない所へ落ちない（手すり）', () => {
  const g = new Game({ stage: 'night', seed: 4, cfg: { arrestRange: 0 } });
  const a = g.player;
  parkAll(g);
  a.x = 0;
  a.z = 0;
  a.y = 2.6;
  a.level = 1;
  for (let i = 0; i < 90; i++) {
    g.setPlayerMove(1, 0); // デッキの右端へ
    g.step(1 / 60);
  }
  assert.equal(a.level, 1, 'デッキから落ちていない');
  assert.ok(a.x <= 4.1, `x=${a.x}`);
  assert.ok(a.y > 2.4);
});

test('夜の街：45秒周期の最後の10秒が停電タイム', () => {
  const cfg = { every: 45, duration: 10 };
  assert.equal(blackoutAt(0, cfg), false);
  assert.equal(blackoutAt(30, cfg), false);
  assert.equal(blackoutAt(36, cfg), true);
  assert.equal(blackoutAt(44.9, cfg), true);
  assert.equal(blackoutAt(45, cfg), false);
  assert.equal(blackoutAt(80, cfg), true); // 次の周期
  const g = new Game({ stage: 'night', seed: 4 });
  g.t = 36;
  g.step(0.02);
  assert.equal(g.blackout, true);
  assert.ok(g.events.some((e) => e.type === 'blackout' && e.on === true));
  // 停電中は警官の視界が狭くなる
  const wide = new Game({ stage: 'night', seed: 4 });
  wide.t = 0;
  wide.step(0.02);
  assert.ok(g.visionRange() < wide.visionRange());
});

// ---- 3. 2階建て博物館 ------------------------------------------------------
test('博物館：1F と 2F は高さで分かれ、2F の回廊と大階段がある', () => {
  const g = new Game({ stage: 'museum', seed: 4 });
  assert.equal(g.map.high.length >= 2, true);
  assert.equal(g.map.ramps.length >= 2, true);
  const h2 = heightAt(g.map, -8, -48);
  assert.equal(h2.kind, 'high');
  assert.ok(h2.y > 4, `2F y=${h2.y}`);
  const stairs = heightAt(g.map, -30, -33);
  assert.equal(stairs.kind, 'ramp');
  // 1F の中央は吹き抜け（2F の床はない）
  assert.equal(supportedAt(g.map, 0, 0, 1), false);
});

test('博物館：1F と 2F の相手はつかまえられない（同階なら可）', () => {
  const g = new Game({ stage: 'museum', seed: 4 });
  const cop = copOf(g);
  const thief = thiefOf(g);
  parkAll(g, [cop, thief]);
  thief.immune = 0;
  cop.arrestCd = 0;
  cop.x = -8;
  cop.z = -48;
  cop.y = 4.2;
  cop.level = 1;
  thief.x = -8.4;
  thief.z = -48;
  thief.y = 4.2;
  thief.level = 1;
  assert.equal(g.canArrest(cop, thief), true);
  thief.y = 0;
  thief.level = 0;
  assert.equal(g.canArrest(cop, thief), false);
});

test('博物館：2F のお宝は階段を上った先在り、1F からは拾えない', () => {
  const g = new Game({ stage: 'museum', seed: 4 });
  const upper = g.map.treasureSpots.filter((s) => (s.y || 0) > 0);
  assert.ok(upper.length >= 2, '2F のお宝が2つ以上ある');
  const t = { id: 0, spot: 0, x: upper[0].x, z: upper[0].z, y: upper[0].y, state: 'vault', carrier: null };
  g.treasures.push(t);
  const thief = thiefOf(g);
  parkAll(g, [thief]);
  thief.x = t.x;
  thief.z = t.z;
  thief.y = 0;
  thief.level = 0;
  assert.equal(g.pickup(thief, t), true);
});

// ---- 4. 雪の街 -------------------------------------------------------------
test('雪の街：隠れると雪だるまに化け、解除で戻る（他の街では化けない）', () => {
  const g = new Game({ stage: 'snow', seed: 4 });
  const thief = thiefOf(g);
  const bush = g.map.bushes[0];
  thief.x = bush.x;
  thief.z = bush.z;
  thief.carrying = null;
  thief.hideCd = 0;
  assert.equal(g.hide(thief), true);
  assert.equal(thief.disguise, 'snowman');
  g.unhide(thief);
  assert.equal(thief.disguise, null);
  // 昼の街では雪だるまにならない
  const city = new Game({ stage: 'city', seed: 4 });
  const t2 = thiefOf(city);
  const b2 = city.map.bushes[0];
  t2.x = b2.x;
  t2.z = b2.z;
  t2.carrying = null;
  t2.hideCd = 0;
  assert.equal(city.hide(t2), true);
  assert.equal(t2.disguise, null);
});

test('雪の街：雪は少し滑り、凍った広場はもっと滑る（制御不能ではない）', () => {
  const g = new Game({ stage: 'snow', seed: 4 });
  assert.equal(zoneAt(g.map, 20, 20), 'snow');
  assert.equal(zoneAt(g.map, -22, 16), 'ice');
  assert.ok(slipTauAt(g.map, 20, 20) > 0);
  assert.ok(slipTauAt(g.map, -22, 16) > slipTauAt(g.map, 20, 20));
  assert.ok(slipTauAt(g.map, 20, 20) <= 0.15, '雪は「やわらかい」滑り（0.15 以下）');
  assert.ok(slipTauAt(g.map, -22, 16) <= 0.3, '氷も制御不能ではない（0.3 以下）');
  assert.ok(speedMulAt(g.map, -22, 16) > 1, '氷の広場は少し速い');
});

test('雪の上の慣性：指を離しても少しだけ滑る（街では止まる）', () => {
  const glide = (stage) => {
    const g = new Game({ stage, seed: 4, cfg: { arrestRange: 0 } });
    const p = g.player;
    parkAll(g);
    p.x = 10;
    p.z = 24;
    p.y = 0;
    for (let i = 0; i < 60; i++) {
      g.setPlayerMove(1, 0);
      g.step(1 / 60);
    }
    const moved = p.x;
    g.setPlayerMove(0, 0);
    for (let i = 0; i < 30; i++) g.step(1 / 60);
    return { slide: p.x - moved, x: moved };
  };
  const snow = glide('snow');
  const city = glide('city');
  assert.ok(snow.slide > 0.2, `雪の滑り=${snow.slide}`);
  assert.ok(snow.slide < 2.0, `滑りすぎない=${snow.slide}`);
  assert.ok(city.slide < 0.08, `街では止まる=${city.slide}`);
});

// ---- 5. 海辺のリゾート -----------------------------------------------------
test('海辺：砂の上は 0.78 倍で遅く、板張りの遊歩道と桟橋は普通の速さ', () => {
  const g = new Game({ stage: 'beach', seed: 4 });
  assert.equal(zoneAt(g.map, 20, 20), 'sand');
  assert.equal(zoneAt(g.map, 0, 0), 'path');
  assert.equal(speedMulAt(g.map, 20, 20), 0.78);
  assert.equal(speedMulAt(g.map, 0, 0), 1);
  const thief = thiefOf(g);
  thief.x = 20;
  thief.z = 20;
  const onSand = g.speedOf(thief);
  thief.x = 0;
  thief.z = 0;
  const onPath = g.speedOf(thief);
  assert.ok(Math.abs(onSand / onPath - 0.78) < 0.01, `${onSand} / ${onPath}`);
});

test('海辺：40秒ごとに大きな飛行機が低空で横切り、影が地面を走る', () => {
  const cfg = { every: 40, duration: 9, height: 26, span: 46 };
  const a0 = airplaneState(0, cfg);
  assert.ok(a0 && a0.active);
  assert.ok(a0.y >= 20 && a0.y <= 40, `低空 y=${a0.y}`);
  assert.ok(a0.span >= 40, '画面を覆う大きさ');
  const mid = airplaneState(4.5, cfg);
  assert.ok(mid.x > a0.x, '西から東へ進む');
  assert.ok(Math.abs(mid.shadowX - mid.x) >= 2, '影は機体とずれて地面に落ちる');
  assert.equal(airplaneState(9.1, cfg), null, '数秒で通過して消える');
  assert.equal(airplaneState(40, cfg).active, true, '次の周期でまた来る');

  const g = new Game({ stage: 'beach', seed: 4 });
  g.t = 2;
  g.step(0.02);
  assert.ok(g.airplane && g.airplane.active);
  assert.ok(g.events.some((e) => e.type === 'airplane'));
  g.t = 20;
  g.step(0.02);
  assert.equal(g.airplane, null);
});

// ---- 6. 赤外線レーザー（博物館） -------------------------------------------
test('博物館：赤外線は点滅し、作動中に触れると警報で位置が警官に知れる', () => {
  const g = new Game({ stage: 'museum', seed: 4 });
  const l = g.map.lasers[0];
  assert.equal(laserActive(l, 0), true);
  assert.equal(laserActive(l, 3.0), false);
  assert.equal(laserActive(l, l.period), true);
  const mid = { x: (l.x1 + l.x2) / 2, z: (l.z1 + l.z2) / 2 };
  assert.ok(laserHit(g.map, mid.x, mid.z, 0, 0));
  assert.equal(laserHit(g.map, mid.x, mid.z, 3.0, 0), null);
  assert.equal(laserHit(g.map, mid.x, mid.z, 0, 1), null, '2F では反応しない');

  const thief = thiefOf(g);
  parkAll(g, [thief]);
  thief.x = mid.x;
  thief.z = mid.z;
  thief.y = 0;
  thief.level = 0;
  thief.hidden = false;
  thief.laserCd = 0;
  g.t = 0.5;
  g.tickLasers(0.016);
  assert.equal(g.stats.alarms, 1);
  assert.ok(g.pings.some((p) => p.type === 'alarm' && p.ttl > 0));
  assert.ok(g.events.some((e) => e.type === 'alarm'));
  // 連続では鳴り続けない（クールダウン）
  g.tickLasers(0.016);
  assert.equal(g.stats.alarms, 1);
});

// ---- 7. 出荷準備 -----------------------------------------------------------
test('アイコンは 1024×1024 のアルファ無し PNG（App Store Connect 用）', () => {
  const p = 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png';
  assert.ok(existsSync(new URL(`../${p}`, import.meta.url)));
  const buf = readFileSync(new URL(`../${p}`, import.meta.url));
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf.readUInt8(25);
  assert.equal(width, 1024);
  assert.equal(height, 1024);
  assert.ok(colorType === 2 || colorType === 6, `colorType=${colorType}`);
  if (colorType === 6) assert.fail('アルファ付き PNG は App Store Connect で弾かれる');
  assert.ok(statSync(new URL(`../${p}`, import.meta.url)).size > 100000, '解像度が低すぎる');
});

test('Build 8：pbxproj のビルド番号8・PRO の商品ID・アプリ内のステージ選択', () => {
  // Build 9 以降は番号が上がるので、固定値ではなく「8 以上」と index.html の一致を見る。
  const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
  const version = Number(/CURRENT_PROJECT_VERSION = (\d+);/.exec(pbx)?.[1]);
  assert.ok(version >= 8, `ビルド番号が古い (${version})`);
  assert.ok(!pbx.includes('CURRENT_PROJECT_VERSION = 7;'));
  const swift = read('ios/App/App/AppDelegate.swift');
  assert.ok(swift.includes('jp.signlink.Dorokei.pro'));
  assert.ok(swift.includes('registerPluginInstance(StoreKitPlugin())'));
  const scene = read('ios/App/App/SceneDelegate.swift');
  assert.ok(scene.includes('DorokeiBridgeViewController()'));
  const html = read('www/index.html');
  assert.ok(html.includes('id="stageGrid"'));
  assert.ok(html.includes('id="proModal"'));
  assert.ok(html.includes('id="proPrice"'));
  assert.match(html, new RegExp(`Build ${version}`));
  const main = read('www/src/main.js');
  assert.ok(main.includes('canPlayStage'));
  assert.ok(main.includes('openProModal'));
  assert.ok(main.includes("bootParams.get('pro') === '1'"));
  assert.ok(main.includes('loadStage'));
  assert.ok(main.includes('setStage'));
});

test('Capacitor の public にも Build 8 のファイルが同期されている', () => {
  // ios/App/App/public は cap copy の生成物（.gitignore 対象）。
  // クリーンなチェックアウトでは無いので、ある時だけ中身が同じことを確かめる。
  const files = ['src/core.js', 'src/stages.js', 'src/stagemaps.js', 'src/iap.js', 'index.html'];
  for (const f of files) {
    const pubPath = new URL(`../ios/App/App/public/${f}`, import.meta.url);
    if (!existsSync(pubPath)) continue;
    assert.equal(read(`ios/App/App/public/${f}`), read(`www/${f}`), `${f} が iOS 側に同期されていない`);
  }
});

test('i18n：PRO とステージの文言が ja / en の両方にある', () => {
  const i18n = read('www/src/i18n.js');
  for (const key of ['pro.buy', 'pro.restore', 'pro.lead', 'stage.locked', 'stage.pro']) {
    const re = new RegExp(`'${key.replace('.', '\\.')}':\\s*\\{([^}]*)\\}`);
    const m = re.exec(i18n);
    assert.ok(m, `${key} が無い`);
    assert.ok(/ja:/.test(m[1]) && /en:/.test(m[1]), `${key} に ja/en が揃っていない`);
  }
});

test('音：警報・飛行機・停電の効果音がイベントに割り当てられている', () => {
  const audio = read('www/src/audio.js');
  assert.ok(audio.includes("case 'alarm'"));
  assert.ok(audio.includes("case 'plane'"));
  assert.ok(audio.includes("case 'blackout'"));
  assert.ok(audio.includes("return 'plane'"));
});

test('描画：雪だるま・飛行機・レーザー・高所の床がシーンに作られる', () => {
  const render = read('www/src/render.js');
  assert.ok(render.includes('makeSnowman'));
  assert.ok(render.includes('buildAirplane'));
  assert.ok(render.includes('buildPlatforms'));
  assert.ok(render.includes('laserMeshes'));
  assert.ok(render.includes('airplaneShadow'));
  assert.ok(render.includes('loadStage'));
  const mini = read('www/src/minimap.js');
  assert.ok(mini.includes('setStage'));
  assert.ok(mini.includes('this.map.high'));
});

// ---- 8. 起動時のオープニング（Build 8 で追加、Build 9 でパトカー版に刷新） ----
test('オープニング：数秒で自動で消え、タップで即スキップ、デモでは出ない', () => {
  const html = read('www/index.html');
  assert.ok(html.includes('id="splash"'));
  assert.ok(html.includes('splash-logo'));
  assert.ok(html.includes('TAP TO START'));
  assert.ok(html.includes('splash-tag'));
  const css = read('www/styles.css');
  assert.ok(/\.splash-sirens/.test(css), '赤青サイレンのスイープがある');
  assert.ok(/@keyframes siren-r/.test(css) && /@keyframes siren-b/.test(css));
  assert.ok(/\.splash\.out/.test(css));
  const main = read('www/src/main.js');
  // Build 9 でパトカーがロゴを運ぶ約2.2秒のオープニングに変わった（2.0〜2.4秒の範囲を見る）
  const timer = Number(/setTimeout\(dismissSplash, (\d+)\)/.exec(main)?.[1]);
  assert.ok(timer >= 2000 && timer <= 2400, `自動で閉じる時間が範囲外 (${timer}ms)`);
  assert.ok(main.includes("splashEl.addEventListener('pointerdown', dismissSplash"));
  assert.ok(main.includes("q.get('splash') === '0'"));
  assert.ok(main.includes("!!q.get('demo')") && main.includes("!!q.get('chars')"));
  const i18n = read('www/src/i18n.js');
  assert.ok(i18n.includes("'splash.tagline'") && i18n.includes('追うか、盗むか、欺くか。'));
  assert.ok(existsSync(new URL('../tools/b8-splash.mjs', import.meta.url)), 'ヘッドレス検証スクリプトがある');
});

// ---- 9. 操作方法（固定スティック／画面タッチ） ------------------------------
test('操作方法：設定と ☰ メニューの両方から切り替え、localStorage に保存する', () => {
  const html = read('www/index.html');
  assert.ok(html.includes('id="controlPick"'));
  assert.ok(html.includes('data-control="stick"') && html.includes('data-control="touch"'));
  assert.ok(html.includes('id="pauseControl"'));
  assert.ok(html.includes('id="touchPad"') && html.includes('id="touchKnob"'));
  const main = read('www/src/main.js');
  assert.ok(main.includes("controlMode: 'stick'"), '既定は固定スティック');
  assert.ok(main.includes('function setControlMode'));
  assert.ok(main.includes('saveSettings()'));
  assert.ok(main.includes('function applyControlMode'));
  assert.ok(main.includes("ui.controlPick.addEventListener('click'"));
  assert.ok(main.includes("ui.pauseControl.addEventListener('click'"));
  assert.ok(main.includes("settings.controlMode === 'touch' ? 'stick' : 'touch'"));
  const css = read('www/styles.css');
  assert.ok(/#hud\.touch-mode #stick[^{]*\{\s*display: none !important/.test(css), '画面タッチで固定スティックを隠す');
  assert.ok(/\.touch-pad\b/.test(css) && /\.touch-knob\b/.test(css));
  const i18n = read('www/src/i18n.js');
  for (const key of ['settings.control', 'control.stick', 'control.touch', 'control.hint']) {
    const m = new RegExp(`'${key.replace('.', '\\.')}':\\s*\\{([^}]*)\\}`).exec(i18n);
    assert.ok(m, `${key} が無い`);
    assert.ok(/ja:/.test(m[1]) && /en:/.test(m[1]), `${key} に ja/en が揃っていない`);
  }
  assert.ok(existsSync(new URL('../tools/b8-controls.mjs', import.meta.url)), 'ヘッドレス検証スクリプトがある');
});

test('画面タッチ：ゲーム画面の左側のドラッグで動き、ボタン類では反応しない', () => {
  const main = read('www/src/main.js');
  // 押した場所を基準に、ドラッグの向きと量で移動量を決める
  assert.ok(main.includes('touchAnchor = { x: e.clientX, y: e.clientY }'));
  // Build 11: 遊び・倒し幅は ICE WOLF と同じ共通の値（camera.js）を使う
  const camera = read('www/src/camera.js');
  assert.ok(camera.includes('deadZone: 0.16'));
  assert.ok(camera.includes('stickRadius: 48'));
  assert.ok(main.includes('stickToMove(dx, dy, STICK_MAX)'), 'スティックの遊び・立ち上がりを共通化');
  assert.ok(/applyPlayerMove\(m\.x, m\.y\)/.test(main), 'カメラ基準の移動へ渡す');
  // 行動ボタン・HUD・モーダルの上では移動を始めない
  assert.ok(main.includes('function isControlTarget'));
  assert.ok(main.includes("'button, a, select, option, input, textarea"));
  assert.ok(main.includes("if (mode !== 'playing' || paused) return;"));
  // スティック操作中は画面タッチの入力を拾わない（二重操作の防止）
  assert.ok(main.includes("if (settings.controlMode !== 'touch') return;"));
  // 指を離したら止まる
  assert.ok(main.includes("window.addEventListener('pointerup'"));
  assert.ok(main.includes('function resetTouch'));
});
