// Build 11 — 『ICE WOLF』とカメラ・操作を 1 つにする（トモアキさん指示 12-04 16:26）
//
// 「カメラワークと映る角度と距離感、カメラワークの操作性とキャラの操作性は、
//  ICEウルフと全く同じにしてください」
//
// 期待値は ICE WOLF 1.2.0 Build 44（src/config.js の CAMERA / CONTROLS）の実値。
// ここがずれたら、どちらかの作品の操作感が変わったということ。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { CAMERA, CONTROLS, MOVE_SIDE, FOV, PORTRAIT_PULL, stickToMove, cameraRelativeMove } from '../www/src/camera.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/** ICE WOLF Build 44 の値（work/ice-wolf-game/src/config.js） */
const ICE_WOLF = {
  distance: 13,
  minDistance: 6.2,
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
  autoAlignRate: 1.5,
  followRate: 9,
  collisionPad: 0.42,
  collisionHeight: 1.2,
  topHeight: 25,
  topBehind: 8,
  occludedOpacity: 0.26,
  liftRange: 7,
  lift: 2.2,
};

// Build 12（12-09）でトモアキさんから「キャラを小さく・空間を広く」の指示があり、
// 距離・見下ろし角・注視点の3つだけを DOROKEI 側で調整した。
// それ以外（感度・可動域・壁際・先行・追従）は ICE WOLF と完全に同じまま。
const BUILD12_DELTAS = {
  distance: 14, // 13 → 14（空間を広く見せる）
  minDistance: 6.8, // 6.2 → 6.8（壁際でも同じ比率を保つ）
  pitch: 0.66, // 0.64 → 0.66
  lookHeight: 0.9, // 0.85 → 0.9（小さくなった体の胸の高さ）
};

test('カメラの数値は Build 12 の3点だけ ICE WOLF と違い、他は完全に同じ', () => {
  for (const [k, v] of Object.entries(ICE_WOLF)) {
    const want = k in BUILD12_DELTAS ? BUILD12_DELTAS[k] : v;
    assert.equal(CAMERA[k], want, `${k} が想定と違う (${CAMERA[k]} ≠ ${want})`);
  }
  // ICE WOLF の config に無い値が増えていないこと（増やすなら向こうにも足す）
  const extra = Object.keys(CAMERA).filter((k) => !(k in ICE_WOLF));
  assert.deepEqual(extra, [], `ICE WOLF に無いカメラ値: ${extra.join(', ')}`);
  // 感度・可動域・先行・追従は ICE WOLF と同一のまま
  assert.equal(CAMERA.orbitSensitivity, ICE_WOLF.orbitSensitivity);
  assert.equal(CAMERA.pitchMin, ICE_WOLF.pitchMin);
  assert.equal(CAMERA.pitchMax, ICE_WOLF.pitchMax);
  assert.equal(CAMERA.lead, ICE_WOLF.lead);
  assert.equal(CAMERA.followRate, ICE_WOLF.followRate);
});

test('操作の数値（遊び・倒し幅・見回しの遊び）が ICE WOLF と同じ', () => {
  assert.equal(CONTROLS.deadZone, 0.16);
  assert.equal(CONTROLS.stickRadius, 48);
  assert.equal(CONTROLS.lookSlop, 3);
  // ICE WOLF: 左 45% が移動、右がカメラ
  assert.equal(MOVE_SIDE, 0.45);
  // ICE WOLF: resize で portrait 76 / landscape 72
  assert.deepEqual(FOV, { portrait: 76, landscape: 72 });
  // ICE WOLF: 縦持ちは距離 1.2 倍・最低距離 1.12 倍
  assert.deepEqual(PORTRAIT_PULL, { distance: 1.2, minDistance: 1.12 });
});

test('スティック：遊び 16%・48px で全力・立ち上がり付き', () => {
  const still = stickToMove(0, 4, 48); // 4px は遊びの中
  assert.equal(still.x, 0);
  assert.equal(still.y, 0);
  const half = stickToMove(0, 24, 48); // 半分まで倒す
  assert.ok(half.y > 0.39 && half.y < 0.42, `半分の倒しで約0.405 (${half.y})`);
  const full = stickToMove(0, 48, 48);
  assert.equal(+full.y.toFixed(3), 1);
  const over = stickToMove(0, 200, 48); // 端を越えても 1 まで
  assert.equal(+over.y.toFixed(3), 1);
  // 斜めは円で頭打ち（45° でも長さ 1）
  const diag = stickToMove(60, 60, 48);
  assert.ok(Math.hypot(diag.x, diag.y) <= 1.0001, '斜めでも長さ 1 を超えない');
});

test('移動はカメラ基準：「画面の上」はいつでも画面の奥', () => {
  const eq = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg} (${a} ≠ ${b})`);
  // camYaw = 0 → カメラは +Z 側。上（画面 y=-1）は −Z へ
  let w = cameraRelativeMove(0, -1, 0);
  eq(w.x, 0, 'yaw0 上 x');
  eq(w.z, -1, 'yaw0 上 z');
  // camYaw = π/2 → カメラは +X 側。上は −X へ
  w = cameraRelativeMove(0, -1, Math.PI / 2);
  eq(w.x, -1, 'yaw90 上 x');
  eq(w.z, 0, 'yaw90 上 z');
  // 右へ倒すと画面の右（カメラから見た右手）
  w = cameraRelativeMove(1, 0, 0);
  eq(w.x, 1, 'yaw0 右 x');
  eq(w.z, 0, 'yaw0 右 z');
  // 90° 回したカメラでは右が −Z 側（ICE WOLF の worldMove と同じ式）
  w = cameraRelativeMove(1, 0, Math.PI / 2);
  eq(w.x, 0, 'yaw90 右 x');
  eq(w.z, -1, 'yaw90 右 z');
});

test('render.js：FOV・距離・角度・壁越し・壁沿い・リードが ICE WOLF の実装', () => {
  const r = read('www/src/render.js');
  assert.ok(r.includes("from './camera.js'"), 'カメラ値は camera.js から読む');
  assert.ok(r.includes('w / h < 1 ? FOV.portrait : FOV.landscape'), '縦横で FOV 76/72');
  assert.ok(r.includes('CAMERA.wallPitchMax'), '壁際は wallPitchMax まで見越す');
  assert.ok(r.includes('CAMERA.wallInset'), '会場の外へは出ない（内側 2.0m）');
  assert.ok(r.includes('CAMERA.lead'), '進む向きへカメラを先行させる');
  assert.ok(r.includes('CAMERA.autoAlignMs'), '触らなければ背中へ回り込む（1300ms）');
  assert.ok(r.includes('CAMERA.followRate'), '追従は指数補間の followRate');
  assert.ok(r.includes('CAMERA.occludedOpacity'), '間の建物は 0.26 まで透ける');
  assert.ok(r.includes('CAMERA.liftRange') && r.includes('CAMERA.lift'), '建物のそばでカメラが上がる');
  assert.ok(/for \(const a of \[0\.4, -0\.4, 0\.7, -0\.7, 1\.0, -1\.0\]\)/.test(r), '壁沿いに回り込む候補');
  assert.ok(r.includes('angleDelta(this.camYaw, behind)'), '背中へ回るときは最短回り');
});

test('main.js：右 55% が見回し・左 45% が移動・3px の遊び・カメラ基準移動', () => {
  const m = read('www/src/main.js');
  assert.ok(m.includes("from './camera.js'"));
  assert.ok(m.includes('MOVE_SIDE'), '画面の分割位置は共通の値');
  assert.ok(/e\.clientX < window\.innerWidth \* MOVE_SIDE\) return;/.test(m), '左半分ではカメラは回らない');
  assert.ok(/e\.clientX > window\.innerWidth \* MOVE_SIDE\) return;/.test(m), '右半分では移動を始めない');
  assert.ok(m.includes('CONTROLS.lookSlop'), '3px 以上でカメラが回り始める');
  assert.ok(m.includes('cameraRelativeMove(mx, mz, world.camYaw)'), '移動はカメラ基準');
  assert.ok(m.includes('stickToMove(dx, dy, STICK_MAX)'), '固定スティックも同じ遊び・立ち上がり');
  assert.ok(m.includes('CONTROLS.stickRadius'), 'スティックの倒し幅は 48px');
});

test('比較用の実ブラウザ検証スクリプトがある', () => {
  assert.ok(existsSync(new URL('../tools/cmp-icewolf.mjs', import.meta.url)));
  const t = read('tools/cmp-icewolf.mjs');
  assert.ok(t.includes('ICE WOLF 1.2.0 Build 44'), 'ICE WOLF の実値を基準にしている');
  assert.ok(t.includes('390') === false || t.includes('portrait'), '縦持ちも測る');
});
