// DOROKEI — ドロケー × 人狼（広い街・新ルール版）
// コアロジック（描画に依存しない純粋ロジック）。Node のユニットテストから直接読み込む。
// 各街の 150m 四方マップや建物種別（kind: 'police' 等）は stagemaps.js に集約。
//
// 新ルールの要点
//  - 警察は「探して捕まえる」。全員確保、または時間切れでお宝を1つでも守りきれば勝ち。
//  - 泥棒はお宝を規定数（=配置数5）すべて盗んで脱出ゲートへ運べば勝ち。隠れる・盗む・運ぶ・救出が可能。
//  - お宝を運んでいる間は移動速度が落ちる（6.8 → 5.4）。
//  - お宝を持ったまま捕まると、泥棒は牢屋へ・お宝は街のどこかへランダムに隠し戻される。
//  - 警察側スパイ（人狼警察）は牢屋を解錠できる。泥棒側スパイ（潜入捜査官）はゲートに運ばれたお宝を戻せる。
//  - Build 4: 潜入捜査官は警察の通常逮捕対象外。発覚は「解錠の作業」「お宝を戻す作業」を見られた時だけ。
//  - 解錠中を他の警察に、お宝の隠し戻し中を他の泥棒に近くで見られると正体発覚。
//    発覚後は元の陣営からも捕まえて牢屋へ送れる。
//  - Build 2: 茂みに隠れられるのは1回 最大5秒（解除後3秒のクールタイム）とし、
//    警察は茂みの近くで「捜索」して波紋で炙り出せるようにした。
//  - Build 3: スパイは現場を相手陣営に見られると即逮捕ではなく警察署の牢屋へ移送され、
//    15秒間その場で停止（俯瞰カメラで周りを見られる）。15秒後に見た目どおりの陣営へ
//    強制転向（寝返り）する。強制転向は発覚した時だけ・1試合1回限り。

import { DEFAULT_STAGE, isStagePlayable } from './stages.js';
import {
  MAP,
  JAIL_SLOTS,
  STAGE_MAPS,
  mapFor,
  jailWallsFor,
  jailSlotsFor,
  mulberry32,
  rectHas,
} from './stagemaps.js';

export { MAP, JAIL_SLOTS, STAGE_MAPS, mapFor, jailWallsFor, jailSlotsFor, mulberry32, rectHas };

/** Build 8: 1フレームで昇り降りできる高さ（これ以上は段差として扱わない） */
export const LEVEL_STEP = 0.6;

export const ROLE = Object.freeze({
  COP: 'cop',
  COP_SPY: 'copSpy',
  THIEF: 'thief',
  THIEF_SPY: 'thiefSpy',
});

export const SPY_MODES = Object.freeze({
  both: '両方スパイあり',
  cops: '警察のみ',
  thieves: '泥棒のみ',
  none: 'スパイなし',
});

/** 見た目の陣営（制服の色）。スパイは相手陣営の服を着ている。 */
export function looksLike(role) {
  return role === ROLE.COP || role === ROLE.COP_SPY ? 'cop' : 'thief';
}

/** 本当の勝利目標の陣営。 */
export function teamOf(role) {
  return role === ROLE.COP || role === ROLE.THIEF_SPY ? 'cop' : 'thief';
}

export function isSpyRole(role) {
  return role === ROLE.COP_SPY || role === ROLE.THIEF_SPY;
}

/**
 * スパイの呼び名（Build 3）。
 *  - 片側だけスパイ（cops / thieves）… どちらも「人狼（スパイ）」に統一
 *  - 双方スパイ（both）… 警察側の敵＝「人狼警察」／泥棒側の警察スパイ＝「潜入捜査官（FBI）」
 * 戻り値は i18n のキー（表示は main.js が t() で引く）。
 */
export function spyNameKey(role, spyMode = 'both') {
  if (role === ROLE.COP_SPY) return spyMode === 'both' ? 'role.copSpy' : 'role.spyUnified';
  if (role === ROLE.THIEF_SPY) return spyMode === 'both' ? 'role.thiefSpy' : 'role.spyUnified';
  return null;
}

/** スパイの説明文の i18n キー（呼び名と同じ振り分け） */
export function spyDescKey(role, spyMode = 'both') {
  if (role === ROLE.COP_SPY) return spyMode === 'both' ? 'role.copSpy.desc' : 'role.spyUnified.desc';
  if (role === ROLE.THIEF_SPY) return spyMode === 'both' ? 'role.thiefSpy.desc' : 'role.spyUnified.desc';
  return null;
}

/** 発覚後に寝返る先の役職（見た目どおりの陣営の通常メンバー） */
export function betrayRoleOf(role) {
  if (role === ROLE.COP_SPY) return ROLE.COP;
  if (role === ROLE.THIEF_SPY) return ROLE.THIEF;
  return role;
}

/**
 * Build 12: ログ・バナー用の短い役名。
 * 「ドロボウE が泥棒へ寝返った」だけだと、もともと泥棒表記の相手が
 * なぜもう一度「泥棒へ」なのか分からない（トモアキさん指摘 12-09）。
 * 正体（人狼警察・潜入捜査官）を添えて、何が起きたかを一目で伝える。
 */
export function spyRoleLabel(role) {
  if (role === ROLE.COP_SPY) return '人狼警察';
  if (role === ROLE.THIEF_SPY) return '潜入捜査官';
  return role === ROLE.COP ? '警官' : '泥棒';
}

/** 見た目の陣営の呼び名（寝返り先） */
export function looksLabel(role) {
  return looksLike(role) === 'cop' ? '警察' : '泥棒';
}

export const CFG = Object.freeze({
  duration: 300, // 広い街に合わせた制限時間（秒）
  treasureCount: 5, // 配置するお宝の数
  treasureRequired: 5, // 泥棒が全部運ばないと勝てない（=1つでも守れば警察の勝ち）
  treasureSpots: 10, // お宝候補スポット数
  // Build 12: 警察と泥棒の基本速度を同じにし、両方とも少しだけ上げた（トモアキさん指定）。
  //   6.3 / 6.9 → 7.2 / 7.2。運搬中だけ「ほんの少し」遅い 6.9（約4%減）。
  speed: { cop: 7.2, thief: 7.2, carry: 6.9 },
  // Build 12: 同速になったので、追跡中のダッシュは控えめ（1.16 → 1.06）。
  copDash: 1.06,
  // Build 12: キャラを小さくしたのに合わせて当たり判定も縮小（0.62 → 0.46）。
  //   夜の街の細い通路・歩道橋の下で「見えない壁」に引っかからなくなる。
  radius: 0.46,
  // Build 6: 「触れているのに捕まらない」の修正。
  // 見た目の体が重なる距離（半径0.62＋0.62＝1.24m）より、判定は必ず外側に置く。
  // 1.9 → 2.35m に広げ、押し合い（separateAgents）の後に必ずもう一度判定する。
  // Build 12: 体が小さくなったので確保距離も調整（2.35 → 2.0）。
  //   半径0.46×2＝0.92m より十分外側で、見た目の接触より確実に広い。
  arrestRange: 2.0,
  // Build 6: 1人確保したあと 5.5秒も次の泥棒を捕まえられず、追いついても
  // すり抜けるように見えていた。2秒に短縮（連続で牢屋送りにできる）。
  arrestCooldown: 2.0,
  pickupRange: 1.9, // Build 12: 体の縮小に合わせて少しだけ狭く
  actionRange: 2.9,
  actionTime: 1.5,
  whistleRange: 11,
  whistleCooldown: 14,
  pingTtl: 4.0,
  freeImmunity: 2.0,
  // ---- Build 10: 行動目撃型の発覚（2026-12-03 合意）----
  // 旧「7.5m で 0.15秒」の即バレを廃止。怪しい行動をしている最中に、
  // 見た目と同じ側の本物メンバーから 5.5m 以内で 0.6秒以上見られ続けると発覚する。
  exposeRange: 5.5,
  exposeAfter: 0.6,
  spyGateLinger: 0.9, // 警察スパイがゲート付近で怪しまれるまでの秒数
  whistleSuspicion: 7, // 泥棒スパイが通報した直後に怪しまれる秒数
  lootPickRange: 2.6, // ゲートに積まれたお宝を拾える距離（泥棒スパイ）
  returnHomeRange: 2.6, // 元の台座に戻せる距離（泥棒スパイ）
  detainTime: 10, // スパイ発覚後の拘束秒数（Build 5: 15 → 10 に短縮・トモアキさん指定）
  copVision: 11, // Build 4: 運搬中の泥棒を見つける距離
  thiefDodge: 9.0,
  unlockCooldown: 5.0,
  hideReveal: 3.2, // 隠れている泥棒が見つかる距離
  hideRange: 1.2, // 茂みに隠れられる距離（中心から+半径）
  hideMax: 5, // 1回の隠れは最大5秒（トモアキさん指定）
  hideKeepRange: 7.0, // Build 5: 隠れたまま待つのは警官がこの距離にいる間だけ
  hideCooldown: 3, // 解除後3秒は隠れ直せない（同）
  searchRange: 5.5, // 警察が「捜索」できる茂みまでの距離
  searchRadius: 4.5, // 捜索の波紋が届き、隠れている泥棒を炙り出す距離
  searchCooldown: 1.6, // 連打しすぎないための短いクールタイム
  durations: [180, 300, 420], // 設定で選べる制限時間（3分/5分/7分）
  returnRange: 5.0, // 脱出ゲート前でお宝を隠し戻せる距離
  returnCooldown: 5, // Build 5: お宝を戻したあと、次の戻し作業までの間隔（トモアキさん指定で36 → 5秒）
  bushDodge: 4.5, // 泥棒が茂みへ逃げ込む距離
  // ---- Build 4 ----
  touchRescueRange: 1.45, // 捕まっていない泥棒が牢屋の仲間にタッチして救出できる距離（Build 12: 1.6 → 1.45）
  stuckAfter: 0.35, // この秒数ぶん進めていなければ「引っかかった」とみなして回り込む
  detourTime: 1.0, // 回り込みを続ける秒数
  spyClearRange: 9.0, // 人狼警察が牢屋へ向かうのは、この距離に警官がいない時だけ
  spyAbortRange: 6.5, // 解錠中にこの距離まで警官が来たら、あきらめて持ち場へ戻る
  spyHoldMin: 5.5, // 人狼警察が同じ狙いを持ち続ける最短秒数（往復の振動を防ぐ）
  // ---- Build 4: 救出直後の保護と、スパイ作業中の接近アラート ----
  rescueImmunity: 2.5, // 救出された泥棒が再確保されない秒数（トモアキさん指定）
  rescueBoost: 1.2, // 救出直後のちょい加速
  rescueBoostTime: 1.5, // 加速が続く秒数
  // Build 7: 救出のクールダウンは「救出した側」も「救出された側」も同じ3秒（トモアキさん指定）。
  //   Build 5 の 5秒（された側）／1.4秒（した側）を1本にまとめ、CPU の泥棒も同じ規則で動く。
  rescueActionCooldown: 3.0, // 次に仲間を救出できるまでの秒数（双方）
  fleeHold: 1.4, // Build 5: 一度逃げ始めたらこの秒数は逃げ続ける（境目での振動を止める）
  fleeRelease: 3.0, // Build 5: 逃げ続ける間は警官をこの距離まで警戒する（4.5 + 3.0 = 7.5m）
  spyAlertRange: 14, // 相手陣営がこの距離に入ったら「⚠ 接近！」を出す（発覚距離7.5より手前）
  // ---- Build 7 ----
  treasureRelocateEvery: 30, // まだ盗まれていないお宝を案内＆移動させる間隔（秒）
  treasureSafeRange: 14, // 移動先はこの距離に警官がいない場所を選ぶ（待ち伏せ・キャンピング防止）
  treasureGuardRange: 10, // 警官がこの距離にいるお宝は狙わない（近づく→逃げるの往復防止）
  chaseHold: 1.2, // 警察が同じ泥棒を追い続ける最短秒数（ターゲット切替の振動防止）
  chaseRelease: 3.0, // 追跡中は視界（copVision）から外れてもこの距離まで追う
  dashHold: 0.5, // ダッシュの入切が境目で細かく震えないよう、この秒数は状態を保つ
  pathKeep: 0.45, // A*経路に乗ったら、直線が見通せてもこの秒数は経路を辿る（経路↔直線の振動防止）
  // ---- Build 8: ステージの仕掛け ----
  alarmPingTtl: 5.0, // 赤外線警報で警官に知れる秒数（博物館）
  blackoutVision: 0.68, // 停電中、警官の視界が何倍になるか（夜の街。Build 12: 0.55 → 0.68）
  // ---- Build 4: 参加人数 ----
  playerOptions: [4, 5, 6, 7, 8, 9, 10], // 設定で選べる参加人数（最大10名）
  minPlayers: 4,
  maxPlayers: 10,
  players: 8, // 既定（警察3・泥棒5）
  // Build 10: 泥棒の勝ち条件。majority = お宝の過半数（3個中2・4個中3・5個中3）、all = 全確保
  treasureRule: 'majority',
});

/**
 * 参加人数から警察・泥棒の内訳を決める（Build 4）。
 * 警察は必ず1人以上、泥棒は必ず2人以上になるようにしてある。
 *   10人 → 警察4・泥棒6
 */
export function splitTeams(total = 8) {
  // Build 10: 4人戦は 警察1 vs 泥棒3 だと泥棒が圧倒的有利なので 2 vs 2 に変更（2026-12-03 合意）
  const table = {
    4: [2, 2],
    5: [2, 3],
    6: [2, 4],
    7: [3, 4],
    8: [3, 5],
    9: [4, 5],
    10: [4, 6],
  };
  const n = Math.min(10, Math.max(4, Math.round(Number(total) || 8)));
  const [cops, thieves] = table[n] || table[8];
  return { cops, thieves, total: cops + thieves };
}

/**
 * 参加人数に合わせたお宝の数（Build 4）。泥棒はこの数を全部運べば勝ち。
 *   4人 → 3個 / 6人 → 4個 / 8〜10人 → 5個
 */
export function treasureCountFor(total = 8) {
  const n = Math.min(10, Math.max(4, Math.round(Number(total) || 8)));
  if (n <= 5) return 3;
  if (n <= 7) return 4;
  return 5;
}

/**
 * Build 10: 泥棒が勝つために運ぶお宝の数。
 *  - majority（標準）：配置されたお宝の過半数以上（3個中2・4個中3・5個中3）
 *  - all（ハード）：全部（3個中3・4個中4・5個中5）
 */
export function treasureRequiredFor(count, rule = 'majority') {
  const n = Math.max(1, Math.round(Number(count) || 1));
  if (rule === 'all') return n;
  return Math.floor(n / 2) + 1;
}

// ---- 街のデータ（Build 8: ステージごとのマップは stagemaps.js） -------------

export const COP_NAMES = ['ポリスA', 'ポリスB', 'ポリスC', 'ポリスD', 'ポリスE', 'ポリスF'];
export const THIEF_NAMES = [
  'ドロボウA',
  'ドロボウB',
  'ドロボウC',
  'ドロボウD',
  'ドロボウE',
  'ドロボウF',
  'ドロボウG',
  'ドロボウH',
];
/** Build 4: 頭上タグ用の文字。名前の末尾と同じ字を出すので、名前とタグがずれない */
export const TAG_LETTERS = 'ABCDEFGHIJ'.split('');

export function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function isInZone(p, zone) {
  return Math.abs(p.x - zone.x) <= zone.w / 2 && Math.abs(p.z - zone.z) <= zone.d / 2;
}

// ---- 高さ（Build 8: 歩道橋・2F） ------------------------------------------
// 「高所」= 平らな高い床（歩道橋のデッキ、博物館の2F）。
// 「スロープ」= 1F と高所をつなぐ坂。ここだけ階（level 0⇄1）を移れる。

/** スロープ上の進み具合 0（低い端）〜1（高い端） */
export function rampT(r, x, z) {
  const t = r.axis === 'x' ? (x - (r.x - r.w / 2)) / r.w : (z - (r.z - r.d / 2)) / r.d;
  const c = Math.min(1, Math.max(0, t));
  return r.dir === -1 ? 1 - c : c;
}

/** その地点の床の高さと種類（ground / ramp / high） */
export function heightAt(map, x, z) {
  for (const r of map.ramps || []) {
    if (rectHas(r, x, z, 0)) {
      return { y: r.y0 + (r.y1 - r.y0) * rampT(r, x, z), kind: 'ramp' };
    }
  }
  for (const h of map.high || []) {
    if (rectHas(h, x, z, 0)) return { y: h.y, kind: 'high' };
  }
  return { y: 0, kind: 'ground' };
}

/** その階で立てる場所か（level 1 は高所とスロープの上だけ） */
export function supportedAt(map, x, z, level = 0) {
  if (level === 0) return true;
  for (const r of map.ramps || []) if (rectHas(r, x, z, 0)) return true;
  for (const h of map.high || []) if (rectHas(h, x, z, 0)) return true;
  return false;
}

/** 足場の種類（sand / path / snow / ice / ground） */
export function zoneAt(map, x, z) {
  let kind = 'ground';
  for (const zn of map.zones || []) if (rectHas(zn, x, z, 0)) kind = zn.kind;
  return kind;
}

/** 足場による速度倍率（砂 0.78 など） */
export function speedMulAt(map, x, z) {
  const terrain = (map.gimmick || {}).terrain;
  if (!terrain) return 1;
  return terrain[zoneAt(map, x, z)] ?? 1;
}

/** 滑りの強さ（0 なら滑らない。大きいほど慣性が残る） */
export function slipTauAt(map, x, z) {
  const slip = (map.gimmick || {}).slip;
  if (!slip) return 0;
  return slip[zoneAt(map, x, z)] ?? 0;
}

/** 停電タイムか（45秒周期の最後の10秒） */
export function blackoutAt(t, cfg) {
  if (!cfg || !cfg.every) return false;
  const p = ((t % cfg.every) + cfg.every) % cfg.every;
  return p >= cfg.every - cfg.duration;
}

/**
 * 海辺のリゾートを横切る飛行機（Build 8）。
 * 40秒ごとに9秒だけ、低空（26m）を西から東へ渡る。影は少し遅れて地面を走る。
 */
export function airplaneState(t, cfg) {
  if (!cfg || !cfg.every || !cfg.duration) return null;
  const p = ((t % cfg.every) + cfg.every) % cfg.every;
  if (p >= cfg.duration) return null;
  const k = p / cfg.duration;
  const x = -110 + 220 * k;
  return {
    active: true,
    k,
    x,
    y: cfg.height ?? 26,
    z: 6,
    // 影は光の向きぶん手前に落ちる（機体より少し南）
    shadowX: x + 10,
    shadowZ: 16,
    span: cfg.span ?? 46,
  };
}

/** 赤外線が今 ON か */
export function laserActive(l, t) {
  const p = ((t + (l.phase || 0)) % l.period + l.period) % l.period;
  return p < l.on;
}

function pointSegDist(px, pz, x1, z1, x2, z2) {
  const vx = x2 - x1;
  const vz = z2 - z1;
  const len2 = vx * vx + vz * vz || 1;
  let t = ((px - x1) * vx + (pz - z1) * vz) / len2;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(px - (x1 + vx * t), pz - (z1 + vz * t));
}

/** その地点で作動中のレーザーに触れているか（1F のみ） */
export function laserHit(map, x, z, t, level = 0) {
  if (level !== 0) return null;
  for (const l of map.lasers || []) {
    if (!laserActive(l, t)) continue;
    if (pointSegDist(x, z, l.x1, l.z1, l.x2, l.z2) <= (l.width ?? 0.9)) return l;
  }
  return null;
}

// ---- 経路探索（グリッドA*・2階建て対応） -----------------------------------
// 広い街では壁に引っかかって棒立ちになるので、2m グリッドの A* で回り込む。
// Build 8: 歩道橋や2Fのために、同じグリッドを「1F」と「2F」の2枚持ち、
// スロープのマスだけで階を移る（ノード = マス×2 + 階）。
export class Nav {
  constructor(bounds, colliders, cell = 2, inflate = 0.85, map = null) {
    this.bounds = bounds;
    this.cell = cell;
    this.inflate = inflate;
    this.map = map;
    this.cols = Math.ceil((bounds.maxX - bounds.minX) / cell);
    this.rows = Math.ceil((bounds.maxZ - bounds.minZ) / cell);
    this.n = this.cols * this.rows;
    this.blocked = new Uint8Array(this.n); // 1F
    this.blockedUp = new Uint8Array(this.n); // 2F
    this.ramp = new Uint8Array(this.n);
    this.colliders = colliders;
    for (let cz = 0; cz < this.rows; cz++) {
      for (let cx = 0; cx < this.cols; cx++) {
        const p = this.cellCenter(cx, cz);
        const i = cz * this.cols + cx;
        this.blocked[i] = this.solidAt(p.x, p.z, inflate, 0) ? 1 : 0;
        const up = supportedAt(map || {}, p.x, p.z, 1) && !this.solidAt(p.x, p.z, inflate, 1);
        this.blockedUp[i] = up ? 0 : 1;
        this.ramp[i] = supportedAt(map || {}, p.x, p.z, 1) && !supportedHigh(map || {}, p.x, p.z) ? 1 : 0;
      }
    }
    this._g = new Float32Array(this.n * 2);
    this._f = new Float32Array(this.n * 2);
    this._from = new Int32Array(this.n * 2);
    this._seen = new Uint32Array(this.n * 2);
    this._closed = new Uint32Array(this.n * 2);
    this._stamp = 0;
  }

  /** その階でその地点が通れないか */
  solidAt(x, z, pad = this.inflate, level = 0) {
    for (const o of this.colliders) {
      if (o.levels && !o.levels.includes(level)) continue;
      if (rectHas(o, x, z, pad)) return true;
    }
    if (level === 1 && this.map && !supportedAt(this.map, x, z, 1)) return true;
    return false;
  }

  cellCenter(cx, cz) {
    return {
      x: this.bounds.minX + (cx + 0.5) * this.cell,
      z: this.bounds.minZ + (cz + 0.5) * this.cell,
    };
  }

  cellOf(x, z) {
    const cx = clamp(Math.floor((x - this.bounds.minX) / this.cell), 0, this.cols - 1);
    const cz = clamp(Math.floor((z - this.bounds.minZ) / this.cell), 0, this.rows - 1);
    return { cx, cz };
  }

  isFree(cx, cz, level = 0) {
    if (cx < 0 || cz < 0 || cx >= this.cols || cz >= this.rows) return false;
    const i = cz * this.cols + cx;
    return (level === 1 ? this.blockedUp[i] : this.blocked[i]) === 0;
  }

  /** 一番近い通行可能セル（壁にめり込んだ時用） */
  nearestFree(cx, cz, maxRing = 6) {
    if (this.isFree(cx, cz, 0)) return { cx, cz };
    for (let r = 1; r <= maxRing; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          if (this.isFree(cx + dx, cz + dz, 0)) return { cx: cx + dx, cz: cz + dz };
        }
      }
    }
    return null;
  }

  /** 2点を結ぶ直線が障害物をまたがないか（その階で） */
  lineFree(ax, az, bx, bz, level = 0) {
    const d = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(d / (this.cell * 0.5)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      if (this.solidAt(x, z, this.inflate * 0.85, level)) return false;
    }
    return true;
  }

  findPath(ax, az, bx, bz, level = 0) {
    const sc = this.cellOf(ax, az);
    const gc = this.cellOf(bx, bz);
    const start = this.nearestFree(sc.cx, sc.cz, 8);
    if (!start) return null;
    const startIdx = start.cz * this.cols + start.cx;
    // 目的地の階は「そこが高所かどうか」で決まる（歩道橋の上・2F なら level 1）
    const goalLevel =
      this.map && heightAt(this.map, bx, bz).y > LEVEL_STEP ? 1 : level === 1 && !this.map ? 1 : 0;
    const goalCell = this.nearestFreeLevel(gc.cx, gc.cz, 8, goalLevel);
    if (!goalCell) return null;
    const goalIdx = goalCell.cz * this.cols + goalCell.cx;
    if (startIdx === goalIdx && level === goalLevel) return [{ x: bx, z: bz }];

    const cols = this.cols;
    const stamp = ++this._stamp;
    const g = this._g;
    const f = this._f;
    const from = this._from;
    const seen = this._seen;
    const closed = this._closed;
    const startNode = startIdx * 2;
    const goalNode = goalIdx * 2 + goalLevel;

    const open = [startNode];
    g[startNode] = 0;
    f[startNode] = 0;
    seen[startNode] = stamp;
    from[startNode] = -1;

    const h = (node) => {
      const idx = node >> 1;
      const dx = Math.abs((idx % cols) - goalCell.cx);
      const dz = Math.abs(Math.floor(idx / cols) - goalCell.cz);
      const lv = node & 1;
      return (dx + dz) + (Math.SQRT2 - 2) * Math.min(dx, dz) + (lv !== goalLevel ? 2 : 0);
    };
    const push = (node) => {
      open.push(node);
      let i = open.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (f[open[p]] <= f[open[i]]) break;
        [open[p], open[i]] = [open[i], open[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = open[0];
      const last = open.pop();
      if (open.length) {
        open[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = l + 1;
          let m = i;
          if (l < open.length && f[open[l]] < f[open[m]]) m = l;
          if (r < open.length && f[open[r]] < f[open[m]]) m = r;
          if (m === i) break;
          [open[m], open[i]] = [open[i], open[m]];
          i = m;
        }
      }
      return top;
    };

    let guard = 0;
    let found = false;
    while (open.length && guard++ < 80000) {
      const cur = pop();
      if (cur === goalNode) {
        found = true;
        break;
      }
      if (closed[cur] === stamp) continue;
      closed[cur] = stamp;
      const idx = cur >> 1;
      const lv = cur & 1;
      const cx = idx % cols;
      const cz = Math.floor(idx / cols);
      // 同じ階で上下左右斜めへ
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = cx + dx;
          const nz = cz + dz;
          if (!this.isFree(nx, nz, lv)) continue;
          if (dx && dz && (!this.isFree(cx + dx, cz, lv) || !this.isFree(cx, cz + dz, lv))) continue;
          const nIdx = nz * cols + nx;
          const node = nIdx * 2 + lv;
          if (closed[node] === stamp) continue;
          const step = dx && dz ? Math.SQRT2 : 1;
          const tentative = g[cur] + step;
          if (seen[node] !== stamp || tentative < g[node]) {
            seen[node] = stamp;
            g[node] = tentative;
            f[node] = tentative + h(node);
            from[node] = cur;
            push(node);
          }
        }
      }
      // スロープのマスだけで階を移る
      if (this.ramp[idx] && this.isFree(cx, cz, 1 - lv)) {
        const node = idx * 2 + (1 - lv);
        if (closed[node] !== stamp) {
          const tentative = g[cur] + 0.25;
          if (seen[node] !== stamp || tentative < g[node]) {
            seen[node] = stamp;
            g[node] = tentative;
            f[node] = tentative + h(node);
            from[node] = cur;
            push(node);
          }
        }
      }
    }

    if (!found) return null;
    const cells = [];
    let cur = goalNode;
    let guard2 = 0;
    while (cur !== -1 && guard2++ < 8000) {
      cells.push(cur);
      if (cur === startNode) break;
      cur = from[cur];
    }
    if (cells[cells.length - 1] !== startNode) return null;
    cells.reverse();
    const pts = cells.map((node) => {
      const idx = node >> 1;
      return this.cellCenter(idx % cols, Math.floor(idx / cols));
    });
    // 見通しの良い区間は間引いて自然な動きにする（階が変わらない範囲で）
    const out = [];
    let i = 0;
    while (i < pts.length - 1) {
      let j = pts.length - 1;
      for (; j > i + 1; j--) {
        const aLv = cells[i] & 1;
        const bLv = cells[j] & 1;
        if (aLv === bLv && this.lineFree(pts[i].x, pts[i].z, pts[j].x, pts[j].z, aLv)) break;
      }
      out.push(pts[j]);
      i = j;
    }
    if (!out.length) out.push(pts[pts.length - 1]);
    out[out.length - 1] = { x: bx, z: bz };
    return out;
  }

  /** その階で立てる一番近いセル */
  nearestFreeLevel(cx, cz, maxRing, level) {
    if (this.isFree(cx, cz, level)) return { cx, cz };
    for (let r = 1; r <= maxRing; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          if (this.isFree(cx + dx, cz + dz, level)) return { cx: cx + dx, cz: cz + dz };
        }
      }
    }
    return level === 1 ? this.nearestFree(cx, cz, maxRing) : null;
  }
}

/** 高所（スロープではなく平らな高い床）の上か */
function supportedHigh(map, x, z) {
  for (const h of map.high || []) if (rectHas(h, x, z, 0)) return true;
  return false;
}

/**
 * 役職割り当て。
 * spyMode: 'both' | 'cops' | 'thieves' | 'none'
 *   cops    = 警察陣営に「内通者」(見た目は警官 / 目標は泥棒の勝ち)
 *   thieves = 泥棒陣営に「潜入捜査官」(見た目は泥棒 / 目標は警察の勝ち)
 * playerRole: 'auto' | 'cop' | 'thief'
 * playerSpy:  'random' | 'always' | 'never'
 */
export function assignRoles(opts = {}) {
  const {
    cops = 3,
    thieves = 5,
    spyMode = 'both',
    playerRole = 'auto',
    playerSpy = 'random',
    seed = 7,
  } = opts;
  const rng = mulberry32(seed);
  const copSpyCount = (spyMode === 'both' || spyMode === 'cops') && cops >= 2 ? 1 : 0;
  const thiefSpyCount = (spyMode === 'both' || spyMode === 'thieves') && thieves >= 2 ? 1 : 0;

  const copRoles = Array.from({ length: cops }, (_, i) =>
    i < copSpyCount ? ROLE.COP_SPY : ROLE.COP,
  );
  const thiefRoles = Array.from({ length: thieves }, (_, i) =>
    i < thiefSpyCount ? ROLE.THIEF_SPY : ROLE.THIEF,
  );
  shuffle(copRoles, rng);
  shuffle(thiefRoles, rng);

  const team = playerRole === 'auto' ? (rng() < 0.5 ? 'cop' : 'thief') : playerRole;
  const pool = team === 'cop' ? copRoles : thiefRoles;
  const spyIdx = pool.findIndex((r) => isSpyRole(r));
  const normalIdx = pool.findIndex((r) => !isSpyRole(r));
  const wantSpy = playerSpy === 'always' ? true : playerSpy === 'never' ? false : rng() < 0.35;
  const idx = wantSpy && spyIdx >= 0 ? spyIdx : normalIdx >= 0 ? normalIdx : 0;
  const playerResolved = pool.splice(idx, 1)[0];

  const roster = [{ role: playerResolved, isPlayer: true }];
  for (const role of copRoles) roster.push({ role, isPlayer: false });
  for (const role of thiefRoles) roster.push({ role, isPlayer: false });

  return roster.map((r, i) => ({
    id: i,
    role: r.role,
    team: teamOf(r.role),
    isPlayer: !!r.isPlayer,
    isSpy: isSpyRole(r.role),
    looks: looksLike(r.role),
  }));
}

export class Game {
  constructor(opts = {}) {
    this.cfg = { ...CFG, ...(opts.cfg || {}) };
    this.stage = opts.stage ?? DEFAULT_STAGE;
    if (!isStagePlayable(this.stage)) {
      throw new Error(`DOROKEI: 遊べないステージです (${this.stage})`);
    }
    // Build 8: ステージごとのマップ（建物・高所・仕掛け）。以降は MAP ではなく this.map を見る。
    this.map = mapFor(this.stage);
    // Build 8: 停電・レーザー・飛行機などの演出の状態
    this.blackout = false;
    this.blackoutNotice = 0;
    this.airplane = null;
    this.laserAlarms = 0;
    this.seed = opts.seed ?? 20261121;
    this.spyMode = opts.spyMode ?? 'both';
    // Build 4: 参加人数（4〜10人）。人数から警察・泥棒の内訳を自動で決める。
    const explicitTeams = opts.cops != null || opts.thieves != null;
    this.split = explicitTeams
      ? {
          cops: opts.cops ?? 3,
          thieves: opts.thieves ?? 5,
          total: (opts.cops ?? 3) + (opts.thieves ?? 5),
        }
      : splitTeams(opts.players ?? this.cfg.players ?? 8);
    this.players = this.split.total;
    // Build 4: 人数に合わせてお宝の必要数を自動調整（4人=3個 / 6人=4個 / 8〜10人=5個）
    const treasureGoal = opts.treasureCount ?? treasureCountFor(this.players);
    // Build 10: 勝利条件は「過半数（標準）」または「全確保（ハード）」
    this.treasureRule = opts.treasureRule ?? this.cfg.treasureRule ?? 'majority';
    this.cfg = {
      ...this.cfg,
      treasureRule: this.treasureRule,
      treasureCount: Math.min(this.cfg.treasureSpots, treasureGoal),
      treasureRequired: treasureRequiredFor(treasureGoal, this.treasureRule),
    };
    this.rng = mulberry32(this.seed);
    this.autoplay = !!opts.autoplay;
    this.phase = 'playing';
    this.winner = null;
    this.reason = '';
    this.t = 0;
    this.time = this.cfg.duration;
    // Build 7: 牢屋の前に警官が張っているか（13m で ON / 16m で OFF のヒステリシス）
    this.jailGuard = false;
    // Build 10: 土壇場でゲートを見張る警官（1人だけ）
    this.gateGuardId = null;
    // Build 7: タッチ救出の担当者（牢屋に一番近い泥棒1人）
    this.rescuerId = null;
    // Build 7: 盗まれていないお宝の案内＆移動までの残り秒数
    this.relocateT = 0;
    this.events = [];
    this.pings = [];
    this.effects = []; // 捜索の波紋などの見た目用エフェクト
    this.stats = {
      arrests: 0,
      rescues: 0,
      unlocks: 0,
      secured: 0,
      whistles: 0,
      exposures: 0,
      returns: 0,
      hides: 0,
      searches: 0,
      defections: 0,
      touchRescues: 0,
      relocations: 0, // Build 7: お宝を移動した回数
      alarms: 0, // Build 8: 赤外線の警報回数（博物館）
    };
    this.input = { x: 0, z: 0, action: false };

    const roster = assignRoles({
      cops: this.split.cops,
      thieves: this.split.thieves,
      spyMode: opts.spyMode ?? 'both',
      playerRole: opts.playerRole ?? 'auto',
      playerSpy: opts.playerSpy ?? 'random',
      seed: this.seed,
    });

    this.colliders = [...this.map.obstacles, ...this.map.jailWalls];

    let copIdx = 0;
    let thiefIdx = 0;
    let tagSeq = 0; // 頭上タグの字（A/B/…）は10人全体で重ならないように通し番号で振る
    // Build 4: 人数が増えても開始位置が重ならないよう、人数に応じて輪を広げる
    const nCopLooks = roster.filter((r) => r.looks === 'cop').length;
    const nThiefLooks = roster.filter((r) => r.looks === 'thief').length;
    this.agents = roster.map((r) => {
      const base = r.looks === 'cop' ? this.map.spawn.cop : this.map.spawn.thief;
      const k = r.looks === 'cop' ? copIdx++ : thiefIdx++;
      const ring = Math.max(5, r.looks === 'cop' ? nCopLooks : nThiefLooks);
      const ang = (k / ring) * Math.PI * 2 + 0.4;
      const rad = base.r * (0.5 + 0.5 * (((k % 3) + 1) / 3));
      const a = {
        id: r.id,
        name: `${r.looks === 'cop' ? 'ポリス' : 'ドロボウ'}${TAG_LETTERS[tagSeq++ % TAG_LETTERS.length]}`,
        tag: TAG_LETTERS[(tagSeq - 1) % TAG_LETTERS.length], // 頭上タグの字（寝返っても変わらない）
        role: r.role,
        team: r.team,
        isPlayer: r.isPlayer,
        isSpy: r.isSpy,
        looks: r.looks,
        x: base.x + Math.cos(ang) * rad,
        z: base.z + Math.sin(ang) * rad,
        dir: 0,
        state: 'free',
        carrying: null,
        hidden: false,
        hideLeft: 0, // この隠れの残り秒数（最大 cfg.hideMax）
        hideCd: 0, // 解除後のクールタイム
        searchCd: 0, // 警察の捜索クールタイム
        arrestCd: 0,
        immune: 0,
        actionT: 0,
        unlockCd: 0,
        whistleCd: 0,
        exposed: false,
        betrayUsed: false, // 強制転向は1試合1回まで
        detainLeft: 0, // 「拘束」残り秒数
        detainedFrom: null, // 発覚前の陣営
        // ---- Build 10: 行動目撃型の発覚 ----
        spySeenT: 0, // 怪しい行動を見られ続けている秒数（cfg.exposeAfter で発覚）
        spyAct: null, // いまの怪しい行動（unlock / carry / gate / return / whistle）
        gateLinger: 0, // 警察スパイがゲート付近に居続けている秒数
        spyWhistleT: 0, // 通報直後に「怪しい」とみなされる残り秒数
        moving: false,
        jailSlot: -1,
        path: null,
        pathTarget: null,
        pathAge: 0,
        stuckT: 0, // 進めていない時間（壁・角での引っかかり検知）
        detour: null, // 引っかかった時に一時的に向かう回り込み地点
        escapeT: 0, // 救出直後の逃走ブースト
        jailedAt: 0, // 牢屋に入った時刻（Build 4: 先に捕まった順の救出のため）
        touchCd: 0, // タッチ救出の連鎖防止（Build 5: 救出された側は5秒）
        // ---- Build 8（高さ・足場・仕掛け）----
        y: 0, // 床からの高さ（歩道橋・2F）
        level: 0, // 0 = 1F / 1 = 高所
        vx: 0, // 雪の上の慣性（m/秒）
        vz: 0,
        disguise: null, // 雪の街の雪だるま変装
        laserCd: 0, // 赤外線に触れたあとの間隔
        ai: {
          wp: Math.floor(this.rng() * 8),
          retarget: 0,
          hideFor: 0,
          hideCd: 0,
          fleeT: 0, // Build 5: 逃げ続ける残り秒数（警官との境目での振動防止）
          returnCd: 0, // お宝を戻したあとのクールタイム（潜入捜査官）
          spyGoal: 'roam', // 人狼警察の狙い（unlock / steal / cover）
          spyHold: 0, // その狙いを持ち続ける残り秒数
          spyCover: null, // 警官から離れた持ち場
          spyLoot: null, // 警察の姿のスパイが狙っているお宝
          // ---- Build 7（AI のバタつき対策）----
          chaseId: -1, // 警察が追っている相手（毎フレーム入れ替えない）
          chaseT: 0, // その相手を追い続ける残り秒数
          dashT: 0, // ダッシュ状態を保つ残り秒数
          fleeX: null, // 逃げている間に覚えておく相手の位置（境目での往復防止）
          fleeZ: null,
          leaderId: -1, // 潜入捜査官がついていく泥棒（毎フレーム入れ替えない）
          following: false, // 潜入捜査官が仲間についていく状態（2.6〜4m の遊び幅）
          rescueGo: false, // 泥棒が「今は仲間を助けに行く」状態（境目での反転防止）
          jailGo: false, // 牢屋前の長押し救出を狙う状態（境目での反転防止）
          rescueRest: 0, // 助けた直後に牢屋へ引き返さないための待ち時間（Build 7）
          fleeId: null, // 逃げている相手の警官（毎フレーム入れ替えない）
          detourSide: 0, // 回り込む方向（左右）を覚えて同じ側から抜ける
        },
      };
      // 開始位置が建物にめり込んでいたら押し出す
      const solved = this.collide(a.x, a.z, this.cfg.radius);
      a.x = solved.x;
      a.z = solved.z;
      return a;
    });

    this.nav = new Nav(this.map.bounds, this.colliders, 2, 0.85, this.map);

    // お宝は候補10箇所から5箇所をランダムに選んで配置
    const spotOrder = shuffle(
      this.map.treasureSpots.map((s, i) => i),
      this.rng,
    );
    this.treasureSpots = this.map.treasureSpots;
    this.treasures = spotOrder
      .slice(0, this.cfg.treasureCount)
      .map((spotIdx, i) => {
        const p = this.map.treasureSpots[spotIdx];
        return {
          id: i,
          spot: spotIdx,
          x: p.x,
          z: p.z,
          y: p.y || 0,
          home: { x: p.x, z: p.z },
          state: 'vault',
          carrier: null,
        };
      });
  }

  get player() {
    return this.agents.find((a) => a.isPlayer) || null;
  }

  get securedCount() {
    return this.treasures.filter((t) => t.state === 'secured').length;
  }

  setPlayerMove(x, z) {
    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }
    this.input.x = x || 0;
    this.input.z = z || 0;
  }

  /** ボタンを押した瞬間の即時アクション（隠れる・捜索・泥棒スパイの拾う／戻す／通報） */
  setAction(down) {
    const wasDown = this.input.action;
    this.input.action = !!down;
    if (wasDown || !down) return;
    const p = this.player;
    if (!p || p.state !== 'free') return;
    if (p.role === ROLE.THIEF_SPY) {
      // Build 10: 泥棒スパイは「拾う／戻す／通報」の1ボタンだけ
      this.pressSpyAction(p);
      return;
    }
    if (p.looks === 'thief') {
      if (p.hidden) this.unhide(p);
      else this.hide(p);
    } else if (p.looks === 'cop' && !p.isSpy) {
      this.search(p);
    }
  }

  speedOf(a) {
    let s = a.carrying != null ? this.cfg.speed.carry : this.cfg.speed[a.looks] || 6;
    // Build 8: 砂の上は少し遅い（海辺のリゾート）。板張り・普通の地面は等倍。
    s *= speedMulAt(this.map, a.x, a.z);
    return s;
  }

  /** Build 8: 警官の視界（停電中は狭くなる） */
  visionRange() {
    const g = this.map.gimmick || {};
    const k = this.blackout && g.blackout ? this.cfg.blackoutVision ?? 0.55 : 1;
    return this.cfg.copVision * k;
  }

  bushAt(a, extra = this.cfg.hideRange) {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < this.map.bushes.length; i++) {
      const b = this.map.bushes[i];
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      if (d <= b.r + extra && d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /** 中心距離で一番近い茂み（捜索の可否判定用） */
  nearestBush(a, range = Infinity) {
    let index = -1;
    let distTo = Infinity;
    for (let i = 0; i < this.map.bushes.length; i++) {
      const b = this.map.bushes[i];
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      if (d <= range && d < distTo) {
        distTo = d;
        index = i;
      }
    }
    return { index, dist: distTo };
  }

  nearest(from, pred, max = Infinity) {
    let best = null;
    let bd = max;
    for (const a of this.agents) {
      if (a === from || !pred(a)) continue;
      const d = dist(from, a);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    return { agent: best, dist: bd };
  }

  jailedTeammates(agent) {
    return this.agents.filter((a) => a.team === agent.team && a.state === 'jailed');
  }

  /** 隠れている相手は近くに来ないと見えない */
  canSee(observer, target) {
    if (target.hidden) return dist(observer, target) <= this.cfg.hideReveal;
    return true;
  }

  /**
   * Build 10: スパイの現場を目撃できる相手。
   * 「見た目と同じ側の本物メンバー」（例：警察の姿のスパイは本物の警官）だけが
   * cfg.exposeRange（5.5m）以内で見ると発覚させられる。
   * 向こう陣営でもスパイ（isSpy）は目撃者になれない。
   */
  witnessOf(agent) {
    const isRealLookout = (o) =>
      o !== agent &&
      o.state === 'free' &&
      !o.hidden &&
      !o.isSpy &&
      o.team !== agent.team &&
      o.looks === agent.looks &&
      dist(agent, o) <= this.cfg.exposeRange;
    const found = this.nearest(agent, isRealLookout, this.cfg.exposeRange);
    return found.agent || null;
  }

  /**
   * Build 10: いまの「怪しい行動」の種類。何もしていなければ null。
   *  警察の姿のスパイ（本性：泥棒）… 牢屋の解錠中／お宝を運んでいる／ゲート付近に居続ける
   *  泥棒の姿のスパイ（本性：警察）… お宝を戻している（運搬中）／通報した直後
   */
  spyActOf(agent) {
    if (!agent || !agent.isSpy || agent.state !== 'free') return null;
    if (agent.role === ROLE.COP_SPY) {
      if (agent.actionT > 0) return 'unlock';
      if (agent.carrying != null) return 'carry';
      if ((agent.gateLinger || 0) >= this.cfg.spyGateLinger) return 'gate';
      return null;
    }
    if (agent.role === ROLE.THIEF_SPY) {
      if (agent.carrying != null || agent.actionT > 0) return 'return';
      if ((agent.spyWhistleT || 0) > 0) return 'whistle';
      return null;
    }
    return null;
  }

  /**
   * Build 10: 怪しい行動を cfg.exposeAfter（0.6秒）以上見られ続けたら発覚。
   * 見られなくなったらカウントは 0 に戻る（すれ違っただけではバレない）。
   */
  updateSpySuspicion(agent, dt) {
    const act = this.spyActOf(agent);
    agent.spyAct = act;
    if (!act) {
      agent.spySeenT = 0;
      return;
    }
    const witness = this.witnessOf(agent);
    if (!witness) {
      agent.spySeenT = 0;
      return;
    }
    agent.spySeenT += dt;
    if (agent.spySeenT >= this.cfg.exposeAfter) this.expose(agent, witness);
  }

  /**
   * Build 4: スパイ作業中の「⚠ 接近！」アラート。
   * 発覚させられる側（見た目と同じ側の本物）が cfg.spyAlertRange 以内に入ったら知らせる。
   */
  spyAlert(agent) {
    if (!agent || !agent.isSpy || agent.state !== 'free') return null;
    const found = this.nearest(
      agent,
      (o) =>
        o !== agent &&
        o.state === 'free' &&
        !o.hidden &&
        !o.isSpy &&
        o.team !== agent.team &&
        o.looks === agent.looks,
      this.cfg.spyAlertRange + 0.01,
    );
    if (!found.agent) return null;
    return {
      dist: found.dist,
      agent: found.agent,
      danger: found.dist <= this.cfg.exposeRange + 1.5,
      working: agent.spyAct != null,
      seen: agent.spySeenT || 0,
      need: this.cfg.exposeAfter,
    };
  }

  /**
   * 捕まえられるか。
   *  - 警官の見た目 → 泥棒の見た目を確保できる。正体発覚した内通者（警官の見た目）も確保できる。
   *  - 泥棒の見た目 → 正体発覚した潜入捜査官（泥棒の見た目）だけを牢屋へ送れる。
   *  - スパイ自身は捕まえる側には回れない（正体を隠すため）。
   */
  canArrest(actor, target) {
    if (this.phase !== 'playing') return false;
    if (!actor || !target || actor === target) return false;
    if (target.state !== 'free') return false;
    if (target.immune > 0) return false;
    // Build 8: 歩道橋の上と下、1F と 2F のように高さが離れた相手はつかまえられない
    if (Math.abs((actor.y || 0) - (target.y || 0)) > 1.2) return false;
    if (target.hidden && dist(actor, target) > this.cfg.hideReveal) return false;
    // スパイは正体を隠しているので、自分からは捕まえられない（捕まえるのは本来の陣営の役目）
    if (actor.isSpy) return false;
    if (actor.looks === 'cop') {
      // Build 4: 潜入捜査官（泥棒の見た目・本当は警察）は警察の通常逮捕対象から外す。
      // 見た目が泥棒でも、警察にはつかまらない（ゲートのお宝戻しを見られて初めて正体発覚）。
      if (target.looks === 'thief' && target.role !== ROLE.THIEF_SPY) return true;
      if (target.role === ROLE.COP_SPY && target.exposed) return true;
      return false;
    }
    if (target.role === ROLE.THIEF_SPY && target.exposed) return true;
    return false;
  }

  freeJailSlot() {
    const used = new Set(
      this.agents
        .filter((a) => a.state === 'jailed' || a.state === 'detained')
        .map((a) => a.jailSlot),
    );
    const slots = this.map.jailSlots || JAIL_SLOTS;
    for (let i = 0; i < slots.length; i++) if (!used.has(i)) return i;
    return 0;
  }

  /**
   * Build 6: 全員が動いて押し合った後の確保判定。
   * 以前は各キャラの移動直後（押し合いの前）にだけ判定していたので、
   * 警官が泥棒に触れていても separateAgents で押し離されたフレームは
   * 確保が漏れていた。ここで1フレーム1回だけまとめて判定する。
   */
  resolveArrests() {
    if (this.phase !== 'playing') return 0;
    let caught = 0;
    for (const a of this.agents) {
      if (a.state !== 'free' || a.arrestCd > 0) continue;
      const tgt = this.nearest(a, (o) => this.canArrest(a, o), this.cfg.arrestRange);
      if (tgt.agent && this.arrest(a, tgt.agent)) caught++;
    }
    return caught;
  }

  arrest(cop, thief) {
    if (!this.canArrest(cop, thief)) return false;
    if (cop.arrestCd > 0) return false;
    if (thief.carrying != null) {
      const t = this.treasures[thief.carrying];
      thief.carrying = null;
      if (t && t.state === 'returning') this.restoreTreasureHome(t);
      else if (t) this.hideBackTreasure(t);
    }
    thief.hidden = false;
    thief.disguise = null;
    const slot = this.freeJailSlot();
    thief.state = 'jailed';
    thief.jailSlot = slot;
    thief.jailedAt = this.t; // 先に捕まった順の判定用（Build 4）
    thief.actionT = 0;
    thief.path = null;
    thief.x = this.map.jailSlots[slot].x;
    thief.z = this.map.jailSlots[slot].z;
    cop.arrestCd = this.cfg.arrestCooldown;
    this.stats.arrests++;
    this.pushEvent({
      type: 'arrest',
      by: cop.id,
      target: thief.id,
      label: `${thief.name}を確保!`,
    });
    return true;
  }

  /**
   * 牢屋から助ける相手の優先順位（Build 4）。
   *   1. 直接タッチした相手
   *   2. 人間プレイヤー（YOU）
   *   3. 先に捕まった順（古い jailedAt）
   */
  pickJailTarget(jailed, direct = null) {
    if (!jailed.length) return null;
    if (direct && jailed.includes(direct)) return direct;
    const player = jailed.find((a) => a.isPlayer);
    if (player) return player;
    let best = jailed[0];
    for (const a of jailed) {
      const at = a.jailedAt ?? 0;
      const bestAt = best.jailedAt ?? 0;
      if (at < bestAt || (at === bestAt && a.id < best.id)) best = a;
    }
    return best;
  }

  freeOne(cause, causeAgent, targetAgent = null) {
    const jailed = this.agents.filter((a) => a.team === 'thief' && a.state === 'jailed');
    if (!jailed.length) return null;
    const target = this.pickJailTarget(jailed, targetAgent);
    if (!target) return null;
    target.state = 'free';
    target.jailSlot = -1;
    target.jailedAt = 0;
    // Build 4: 救出された直後は2.5秒間つかまらず、少しだけ足が速い（逃げ切れるように）
    target.immune = this.cfg.rescueImmunity;
    target.escapeT = this.cfg.rescueBoostTime;
    target.actionT = 0;
    target.hidden = false;
    target.path = null;
    // Build 5: 牢屋に入る前の経路・回り込み・引っかかり・隠れ予定を持ち越さない
    // （持ち越すと、出た直後に古い目標へ歩いたり、その場で震えたりする）
    target.pathTarget = null;
    target.pathAge = 0;
    target.detour = null;
    target.stuckT = 0;
    target.ai.hideFor = 0;
    target.ai.fleeT = 0;
    // Build 7: 救けられた側も、逃げたところから3秒は次の仲間を救出できない
    // （タッチ救出も牢屋前の長押し救出も同じクールタイムで止める）
    target.touchCd = Math.max(target.touchCd || 0, this.cfg.rescueActionCooldown);
    target.x = this.map.jailDoor.x + (this.rng() - 0.5) * 2;
    target.z = this.map.jailDoor.z - 1.8;
    if (cause === 'touch') {
      this.stats.rescues++;
      this.pushEvent({
        type: 'rescue',
        by: causeAgent?.id ?? null,
        target: target.id,
        label: `🆘 ${target.name}をタッチ救出!（${causeAgent?.name ?? '仲間'}と逃走）`,
      });
    } else if (cause === 'unlock') {
      this.stats.unlocks++;
      this.pushEvent({
        type: 'unlock',
        by: causeAgent?.id ?? null,
        target: target.id,
        label: `${target.name}が解錠で脱獄!`,
      });
    } else {
      this.stats.rescues++;
      this.pushEvent({
        type: 'rescue',
        by: causeAgent?.id ?? null,
        target: target.id,
        label: `${target.name}を救出!`,
      });
    }
    return target;
  }

  /**
   * Build 7: 仲間の泥棒を今救出できる状態か。
   * 「救出した側」も「救出された側」も cfg.rescueActionCooldown（3秒）の間は救出できない。
   * 長押し救出・タッチ救出・CPU の判断はすべてここを通すので、CPU の泥棒も同じ規則になる。
   */
  canRescue(agent) {
    if (this.phase !== 'playing') return false;
    if (!agent || agent.state !== 'free' || agent.hidden) return false;
    if (agent.role !== ROLE.THIEF) return false;
    return agent.touchCd <= 0;
  }

  /**
   * スパイの正体発覚（Build 3）。
   * 即逮捕ではなく警察署の牢屋へ移送し、cfg.detainTime 秒の拘束（俯瞰カメラ）に入る。
   * 拘束が終わると見た目どおりの陣営へ強制転向する（1試合1回のみ）。
   */
  expose(agent, witness) {
    if (!agent || agent.exposed || !agent.isSpy) return false;
    if (agent.betrayUsed) return false;
    agent.exposed = true;
    this.stats.exposures++;
    agent.spySeenT = 0;
    this.detain(agent, witness);
    this.pushEvent({
      type: 'expose',
      by: agent.id,
      witness: witness?.id ?? null,
      role: agent.role,
      roleName: spyRoleLabel(agent.role),
      to: looksLike(agent.role),
      label: `⚠️ スパイ発覚！ ${agent.name}（${spyRoleLabel(agent.role)}）→ ${this.cfg.detainTime}秒拘束のあと${looksLabel(agent.role)}へ`,
    });
    return true;
  }

  /** 発覚したスパイを警察署の牢屋へ移送して拘束する（移動・行動とも停止） */
  detain(agent, witness) {
    if (agent.carrying != null) {
      const t = this.treasures[agent.carrying];
      agent.carrying = null;
      if (t && t.state === 'returning') this.restoreTreasureHome(t);
      else if (t) this.hideBackTreasure(t);
    }
    agent.hidden = false;
    agent.hideLeft = 0;
    agent.disguise = null;
    agent.actionT = 0;
    agent.path = null;
    agent.moving = false;
    agent.state = 'detained';
    agent.detainLeft = this.cfg.detainTime;
    agent.detainedFrom = agent.team;
    agent.spyAct = null;
    agent.spySeenT = 0;
    agent.gateLinger = 0;
    agent.spyWhistleT = 0;
    const slot = this.freeJailSlot();
    agent.jailSlot = slot;
    agent.x = this.map.jailSlots[slot].x;
    agent.z = this.map.jailSlots[slot].z;
    agent.dir = Math.PI;
    return agent;
  }

  /** 拘束が明けたスパイを見た目どおりの陣営へ強制転向（寝返り）させる */
  betray(agent) {
    if (!agent || agent.state !== 'detained') return false;
    const next = betrayRoleOf(agent.role);
    const from = agent.team;
    agent.role = next;
    agent.team = teamOf(next);
    agent.isSpy = false;
    agent.exposed = false;
    agent.betrayUsed = true;
    agent.state = 'free';
    agent.jailSlot = -1;
    agent.detainLeft = 0;
    agent.immune = this.cfg.freeImmunity;
    agent.actionT = 0;
    agent.whistleCd = 0;
    agent.unlockCd = 0;
    agent.path = null;
    // Build 5: 拘束前の経路・回り込み・引っかかりを持ち越さない
    agent.pathTarget = null;
    agent.pathAge = 0;
    agent.detour = null;
    agent.stuckT = 0;
    agent.ai.hideFor = 0;
    agent.ai.fleeT = 0;
    agent.x = this.map.jailDoor.x + (this.rng() - 0.5) * 2;
    agent.z = this.map.jailDoor.z - 1.8;
    this.stats.defections++;
    const toLabel = agent.team === 'cop' ? '警察' : '泥棒';
    const fromLabel = next === ROLE.COP ? spyRoleLabel(ROLE.COP_SPY) : spyRoleLabel(ROLE.THIEF_SPY);
    this.pushEvent({
      type: 'betray',
      by: agent.id,
      from,
      to: agent.team,
      fromRole: next === ROLE.COP ? ROLE.COP_SPY : ROLE.THIEF_SPY,
      fromName: fromLabel,
      toName: toLabel,
      label: `🎭 ${agent.name}（${fromLabel}）が${toLabel}へ寝返り！`,
    });
    return true;
  }

  hide(agent) {
    if (this.phase !== 'playing') return false;
    if (agent.state !== 'free' || agent.looks !== 'thief') return false;
    if (agent.carrying != null) return false;
    if (agent.hidden) return false;
    if (agent.hideCd > 0) return false; // 解除後のクールタイム中
    const b = this.bushAt(agent);
    if (b < 0) return false;
    agent.hidden = true;
    agent.hideLeft = this.cfg.hideMax;
    agent.actionT = 0;
    // Build 8: 雪の街では、隠れると可愛い雪だるまに化ける
    if (this.map.gimmick && this.map.gimmick.snowman) agent.disguise = 'snowman';
    agent.path = null;
    this.stats.hides++;
    this.pushEvent({ type: 'hide', by: agent.id, label: `${agent.name}が物陰に隠れた` });
    return true;
  }

  /**
   * 隠れ解除。reason 'timeout' のときだけ「隠れ続けられなかった」演出を出す。
   * 解除後は必ずクールタイム（cfg.hideCooldown）が入る。
   */
  unhide(agent, reason = 'manual') {
    if (!agent.hidden) return false;
    agent.hidden = false;
    agent.hideLeft = 0;
    agent.disguise = null;
    agent.hideCd = this.cfg.hideCooldown;
    agent.ai.hideCd = Math.max(agent.ai.hideCd, 1.5);
    if (reason === 'timeout') {
      this.pushEvent({
        type: 'unhide',
        by: agent.id,
        reason,
        label: `${agent.name}が隠れ続けられず姿を現した`,
      });
    }
    return true;
  }

  // ---- 警察の「捜索」 -----------------------------------------------------
  /** 茂みの近くにいて、まだ捜索できる状態か */
  canSearch(agent) {
    if (this.phase !== 'playing') return false;
    if (!agent || agent.state !== 'free') return false;
    if (agent.looks !== 'cop') return false;
    if (agent.isSpy) return false; // スパイは捕まえる側に回らない
    if (agent.searchCd > 0) return false;
    return this.nearestBush(agent, this.cfg.searchRange).index >= 0;
  }

  /**
   * 足元から波紋を広げ、cfg.searchRadius 以内に隠れている泥棒を炙り出して確保する。
   * 隠れていない泥棒には効かない（近づいて捕まえる）。
   */
  search(agent) {
    if (!this.canSearch(agent)) return { ok: false, revealed: 0, arrested: null };
    agent.searchCd = this.cfg.searchCooldown;
    this.stats.searches++;
    this.effects.push({
      type: 'search',
      x: agent.x,
      z: agent.z,
      age: 0,
      ttl: 0.75,
      radius: this.cfg.searchRadius,
    });

    const found = [];
    for (const o of this.agents) {
      if (o === agent || !o.hidden || o.looks !== 'thief') continue;
      if (dist(agent, o) > this.cfg.searchRadius) continue;
      found.push(o);
    }

    let arrested = null;
    for (const o of found) {
      o.hidden = false;
      o.hideLeft = 0;
      o.hideCd = this.cfg.hideCooldown;
      if (agent.arrestCd <= 0 && this.canArrest(agent, o) && this.arrest(agent, o)) {
        arrested = o;
      }
    }

    this.pushEvent({
      type: 'search',
      by: agent.id,
      count: found.length,
      label: found.length
        ? `🔍 捜索で${found.length}人を発見${arrested ? '・確保!' : ''}`
        : '🔍 捜索（反応なし）',
    });
    return { ok: true, revealed: found.length, arrested: arrested ? arrested.id : null };
  }

  updateEffects(dt) {
    for (const e of this.effects) e.age += dt;
    this.effects = this.effects.filter((e) => e.age < e.ttl);
  }

  pickup(agent, treasure) {
    if (treasure.state !== 'vault') return false;
    // Build 10: 泥棒の姿のスパイ（本性：警察）はお宝を盗めない（元の台座に戻す専門）。
    // 警察の姿のスパイ（本性：泥棒）は警察の服のままお宝を運べる。
    const canSteal = agent.role === ROLE.COP_SPY || (agent.looks === 'thief' && agent.role !== ROLE.THIEF_SPY);
    if (!canSteal) return false;
    treasure.state = 'carried';
    treasure.carrier = agent.id;
    agent.carrying = treasure.id;
    agent.hidden = false;
    this.pushEvent({ type: 'pickup', by: agent.id, label: `${agent.name}がお宝を奪取` });
    return true;
  }

  deliver(agent) {
    const t = this.treasures[agent.carrying];
    if (!t || t.state !== 'carried') return false;
    t.state = 'secured';
    t.carrier = null;
    agent.carrying = null;
    this.stats.secured = this.securedCount;
    // Build 10: ゲートに積まれたお宝は、ゲート前に並べて置く（泥棒スパイが拾って戻す）
    const n = this.securedCount - 1;
    const gate = this.map.gate;
    t.x = gate.x + (n - 1) * 1.7;
    t.z = gate.z + 1.4;
    t.y = 0;
    this.pushEvent({
      type: 'deliver',
      by: agent.id,
      label: `お宝を搬出! (${this.securedCount}/${this.cfg.treasureRequired})`,
    });
    return true;
  }

  /** Build 10: 運搬中に確保された「戻し中」のお宝を元の台座へ戻す */
  restoreTreasureHome(t) {
    if (!t) return null;
    t.state = 'vault';
    t.x = t.home.x;
    t.z = t.home.z;
    t.y = t.home.y || 0;
    t.carrier = null;
    this.stats.secured = this.securedCount;
    return t;
  }

  /** お宝を街のどこか（候補スポット）へランダムに隠し戻す */
  hideBackTreasure(t) {
    if (!t) return null;
    const occupied = new Set(
      this.treasures.filter((o) => o !== t && o.state === 'vault').map((o) => o.spot),
    );
    const free = this.treasuresSpotsFree(occupied, t.spot);
    const pick = free.length
      ? free[Math.floor(this.rng() * free.length)]
      : Math.floor(this.rng() * this.treasureSpots.length);
    const p = this.treasureSpots[pick];
    t.spot = pick;
    t.x = p.x;
    t.z = p.z;
    t.y = p.y || 0;
    t.state = 'vault';
    t.carrier = null;
    const carrier = this.agents.find((a) => a.carrying === t.id);
    if (carrier) carrier.carrying = null;
    this.stats.secured = this.securedCount;
    this.pushEvent({ type: 'hideback', by: null, label: `お宝が「${p.name}」に隠し戻された` });
    return p;
  }

  /**
   * Build 7: お宝の案内＆移動（cfg.treasureRelocateEvery 秒ごと）。
   * まだ盗まれていない（state === 'vault'）お宝だけを、別の候補地点へ移す。
   *  - 持たれている（carried）／ゲートに運ばれた（secured）お宝には触らない
   *  - 移動先は他のお宝が使っていない場所。警官が cfg.treasureSafeRange（14m）以内に
   *    いる場所は避ける（待ち伏せ・キャンピングの対策）。全滅なら一番遠い場所を選ぶ。
   * 戻り値は動いたお宝の [{ id, from, to, toName }]。
   */
  relocateVaultTreasures() {
    const vault = this.treasures.filter((t) => t.state === 'vault');
    if (!vault.length) return [];
    const cops = this.agents.filter(
      (a) => a.looks === 'cop' && a.state === 'free' && !a.isSpy,
    );
    const used = new Set(vault.map((t) => t.spot));
    const moved = [];
    for (const t of vault) {
      const cands = [];
      for (let i = 0; i < this.treasureSpots.length; i++) {
        if (i === t.spot || used.has(i)) continue;
        const p = this.treasureSpots[i];
        let minCop = Infinity;
        for (const c of cops) minCop = Math.min(minCop, Math.hypot(c.x - p.x, c.z - p.z));
        cands.push({ i, p, minCop });
      }
      if (!cands.length) continue;
      const safe = cands.filter((c) => c.minCop >= this.cfg.treasureSafeRange);
      // 安全な場所があればそこからランダムに。無ければ一番警官から遠い場所へ。
      const pick = safe.length
        ? safe[Math.floor(this.rng() * safe.length)]
        : cands.reduce((m, c) => (c.minCop > m.minCop ? c : m), cands[0]);
      const from = t.spot;
      used.add(pick.i);
      t.spot = pick.i;
      t.x = pick.p.x;
      t.z = pick.p.z;
      t.y = pick.p.y || 0;
      moved.push({ id: t.id, from, to: pick.i, toName: pick.p.name, toNameEn: pick.p.nameEn });
    }
    if (moved.length) {
      this.stats.relocations++;
      this.pushEvent({
        type: 'relocate',
        count: moved.length,
        moves: moved.map((m) => ({ id: m.id, to: m.to, name: m.toName, nameEn: m.toNameEn })),
        label: `💎 お宝${moved.length}個が別の場所へ移動した（${Math.round(this.cfg.treasureRelocateEvery)}秒ごと）`,
      });
    }
    return moved;
  }

  /** Build 7: お宝の移動タイマー（毎フレーム呼ぶ） */
  tickTreasureRelocate(dt) {
    if (!(this.cfg.treasureRelocateEvery > 0)) return;
    this.relocateT += dt;
    while (this.relocateT >= this.cfg.treasureRelocateEvery) {
      this.relocateT -= this.cfg.treasureRelocateEvery;
      this.relocateVaultTreasures();
    }
  }

  treasuresSpotsFree(occupied, exclude) {
    const out = [];
    for (let i = 0; i < this.treasureSpots.length; i++) {
      if (i === exclude) continue;
      if (occupied.has(i)) continue;
      out.push(i);
    }
    return out;
  }

  /**
   * Build 10: ゲートに運ばれたお宝を、泥棒の姿のスパイが元の台座へ戻すための操作。
   *   ① ゲートで「拾う」→ ② 光る台座（元の位置）まで運ぶ → ③「戻す」
   * 元の位置以外には置けない。途中で確保されたら、お宝はその場で台座に戻る。
   */
  securedTreasures() {
    return this.treasures.filter((t) => t.state === 'secured');
  }

  nearestSecured(agent, range = this.cfg.lootPickRange) {
    let best = null;
    let bd = range;
    for (const t of this.treasures) {
      if (t.state !== 'secured') continue;
      const d = Math.hypot(t.x - agent.x, t.z - agent.z);
      if (d <= bd) {
        bd = d;
        best = t;
      }
    }
    return best;
  }

  /** ゲートに積まれたお宝を拾う（泥棒スパイ） */
  pickupReturnLoot(agent) {
    if (this.phase !== 'playing') return false;
    if (!agent || agent.state !== 'free' || agent.role !== ROLE.THIEF_SPY) return false;
    if (agent.carrying != null) return false;
    if (agent.ai.returnCd > 0) return false;
    const t = this.nearestSecured(agent);
    if (!t) return false;
    t.state = 'returning';
    t.carrier = agent.id;
    agent.carrying = t.id;
    agent.hidden = false;
    this.pushEvent({
      type: 'returnPickup',
      by: agent.id,
      treasure: t.id,
      label: `🕵️ ${agent.name}がゲートのお宝を持ち上げた（台座へ戻す）`,
    });
    return true;
  }

  /** 運んでいるお宝を元の台座（home）に戻す。元の位置以外では置けない */
  placeReturned(agent) {
    if (this.phase !== 'playing') return false;
    if (!agent || agent.carrying == null || agent.role !== ROLE.THIEF_SPY) return false;
    const t = this.treasures[agent.carrying];
    if (!t || t.state !== 'returning') return false;
    if (Math.hypot(agent.x - t.home.x, agent.z - t.home.z) > this.cfg.returnHomeRange) return false;
    t.state = 'vault';
    t.x = t.home.x;
    t.z = t.home.z;
    t.y = t.home.y || 0;
    t.carrier = null;
    agent.carrying = null;
    agent.actionT = 0;
    agent.ai.returnCd = this.cfg.returnCooldown;
    this.stats.returns++;
    this.stats.secured = this.securedCount;
    this.pushEvent({
      type: 'return',
      by: agent.id,
      treasure: t.id,
      label: `💎 お宝が元の台座に戻された! (${this.securedCount}/${this.cfg.treasureRequired})`,
    });
    return true;
  }

  /**
   * Build 10: 泥棒スパイの1ボタン操作。
   *  お宝を運んでいる → 台座の上なら「戻す」
   *  ゲートの近く     → 「拾う」
   *  それ以外         → 「通報（ホイッスル）」
   */
  pressSpyAction(agent) {
    if (this.phase !== 'playing' || !agent || agent.state !== 'free') return false;
    if (agent.carrying != null) return this.placeReturned(agent);
    if (this.nearestSecured(agent)) return this.pickupReturnLoot(agent);
    return this.whistle(agent);
  }

  /**
   * Build 10: 泥棒の姿のスパイのホイッスル通報。
   * 近くの泥棒か、まだ盗まれていないお宝の位置を警官に知らせる（ピンが立つ）。
   * 通報した直後（cfg.whistleSuspicion 秒）は本物の泥棒に見られると発覚する。
   */
  whistle(agent) {
    if (this.phase !== 'playing' || !agent || agent.state !== 'free') return false;
    if (agent.role !== ROLE.THIEF_SPY) return false;
    if (agent.whistleCd > 0) return false;
    const mate = this.nearest(
      agent,
      (o) => o.state === 'free' && o.role === ROLE.THIEF,
      this.cfg.whistleRange,
    );
    const vault = this.treasures
      .filter((t) => t.state === 'vault')
      .sort(
        (a, b) =>
          Math.hypot(a.x - agent.x, a.z - agent.z) - Math.hypot(b.x - agent.x, b.z - agent.z),
      )[0];
    if (!mate.agent && !vault) return false;
    agent.whistleCd = this.cfg.whistleCooldown;
    agent.spyWhistleT = this.cfg.whistleSuspicion;
    const x = mate.agent ? mate.agent.x : vault.x;
    const z = mate.agent ? mate.agent.z : vault.z;
    this.pings = this.pings.filter((p) => p.type !== 'whistle');
    this.pings.push({ x, z, ttl: this.cfg.pingTtl, type: 'whistle', target: mate.agent?.id ?? null });
    this.stats.whistles++;
    this.pushEvent({
      type: 'whistle',
      by: agent.id,
      label: mate.agent ? `📣 ${agent.name}が通報！${mate.agent.name}の位置が警官に知れた` : '📣 通報！お宝の位置が警官に知れた',
    });
    return true;
  }

  pushEvent(e) {
    e.t = this.time;
    this.events.push(e);
    if (this.events.length > 30) this.events.shift();
  }

  updatePings(dt) {
    for (const p of this.pings) p.ttl -= dt;
    this.pings = this.pings.filter((p) => p.ttl > 0);
  }

  counts() {
    const copTeam = this.agents.filter((a) => a.team === 'cop');
    const thiefTeam = this.agents.filter((a) => a.team === 'thief');
    return {
      cops: copTeam.length,
      copFree: copTeam.filter((a) => a.state === 'free').length,
      thieves: thiefTeam.length,
      thiefFree: thiefTeam.filter((a) => a.state === 'free').length,
      jailed: thiefTeam.filter((a) => a.state === 'jailed').length,
      detained: this.agents.filter((a) => a.state === 'detained').length,
      secured: this.securedCount,
      required: this.cfg.treasureRequired,
      treasuresLeft: this.treasures.filter((t) => t.state === 'vault').length,
      carried: this.treasures.filter((t) => t.state === 'carried').length,
      hidden: this.agents.filter((a) => a.hidden).length,
      spiesCop: copTeam.filter((a) => a.isSpy).length,
      spiesThief: thiefTeam.filter((a) => a.isSpy).length,
      exposed: this.agents.filter((a) => a.exposed).length,
    };
  }

  step(dt) {
    dt = Math.min(Math.max(dt, 0), 0.1);
    if (this.phase !== 'playing') {
      this.updatePings(dt);
      this.updateEffects(dt);
      return;
    }
    this.t += dt;
    this.time = Math.max(0, this.time - dt);
    this.updateJailGuard();
    this.updateGateGuard();
    for (const a of this.agents) this.tickAgent(a, dt);
    // Build 10: 怪しい行動を本物の相手陣営に見られ続けていないかを判定（0.6秒で発覚）
    for (const a of this.agents) this.updateSpySuspicion(a, dt);
    // Build 4: キャラ同士が同じ位置に重なって「1人に見える」のを防ぐ
    this.separateAgents();
    // Build 6: 押し合いのあとにもう一度だけ確保判定をする。
    // （移動→押し合いの途中で距離が広がり、触れているのに捕まらないフレームがあった）
    this.resolveArrests();
    // Build 7: 30秒ごとに、まだ盗まれていないお宝を案内して別の安全な場所へ移す
    this.tickTreasureRelocate(dt);
    // Build 8: 停電・飛行機・赤外線の演出と判定
    this.tickStage(dt);
    this.updateElevationAll();
    this.updatePings(dt);
    this.updateEffects(dt);
    this.checkWin();
  }

  stepSeconds(sec, dt = 1 / 60) {
    const n = Math.ceil(sec / dt);
    for (let i = 0; i < n && this.phase === 'playing'; i++) this.step(dt);
  }

  /**
   * Build 7: 牢屋の前に警官が張っているかを、境目で震えないように判定する。
   * 13m 以内に警官が入ったら「張り込み中」、16m より遠ざかったら解く。
   * 毎フレーム真偽が入れ替わると、泥棒が「牢屋へ救出↔お宝へ」を往復してしまう。
   */
  updateJailGuard() {
    const near = this.nearest(
      this.map.jailDoor,
      (o) => o.looks === 'cop' && o.state === 'free' && !o.exposed,
      30,
    );
    const d = near.agent ? near.dist : Infinity;
    if (d < 13) this.jailGuard = true;
    else if (d > 16) this.jailGuard = false;
  }

  /**
   * Build 10: 「あと1個で泥棒の勝ち」の時、ゲートに一番近い警官を1人だけ見張りにする。
   * お宝の前ではなく出口を守る、警察らしい動きで、多数決ルールの泥棒有利を埋める。
   */
  updateGateGuard() {
    if (this.securedCount < this.cfg.treasureRequired - 1) {
      this.gateGuardId = null;
      return;
    }
    // 一度決めた見張りは、遠ざかった/捕まった時だけ交代する（2人での振り替えを防ぐ）
    const cur = this.gateGuardId != null ? this.agents.find((a) => a.id === this.gateGuardId) : null;
    if (
      cur &&
      cur.role === ROLE.COP &&
      cur.state === 'free' &&
      !cur.exposed &&
      Math.hypot(cur.x - this.map.gate.x, cur.z - this.map.gate.z) <= 22
    ) {
      return;
    }
    let best = null;
    let bd = Infinity;
    for (const a of this.agents) {
      if (a.role !== ROLE.COP || a.state !== 'free' || a.exposed) continue;
      const d = Math.hypot(a.x - this.map.gate.x, a.z - this.map.gate.z);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    this.gateGuardId = best ? best.id : null;
  }

  tickAgent(a, dt) {
    if (a.state === 'jailed') {
      a.actionT = 0;
      a.moving = false;
      a.hidden = false;
      return;
    }
    // スパイ発覚後の拘束：移動も行動もできず、時間が来たら相手陣営へ寝返る
    if (a.state === 'detained') {
      a.actionT = 0;
      a.moving = false;
      a.hidden = false;
      a.detainLeft = Math.max(0, a.detainLeft - dt);
      if (a.detainLeft <= 0) this.betray(a);
      return;
    }
    a.immune = Math.max(0, a.immune - dt);
    a.arrestCd = Math.max(0, a.arrestCd - dt);
    a.whistleCd = Math.max(0, a.whistleCd - dt);
    a.unlockCd = Math.max(0, a.unlockCd - dt);
    a.hideCd = Math.max(0, a.hideCd - dt);
    a.searchCd = Math.max(0, a.searchCd - dt);
    a.touchCd = Math.max(0, a.touchCd - dt);
    a.escapeT = Math.max(0, a.escapeT - dt);
    a.spyWhistleT = Math.max(0, (a.spyWhistleT || 0) - dt);
    // Build 10: 警察の姿のスパイは、ゲート付近に居続けるだけで怪しまれる
    if (a.role === ROLE.COP_SPY) {
      const nearGate = dist(a, this.map.gate) < 7;
      a.gateLinger = nearGate ? (a.gateLinger || 0) + dt : 0;
    } else {
      a.gateLinger = 0;
    }
    // Build 7: 逃げ続ける残り秒数をここで減らす（泥棒と潜入捜査官の両方が使う）
    a.ai.fleeT = Math.max(0, (a.ai.fleeT || 0) - dt);
    if (a.ai.fleeT <= 0) {
      a.ai.fleeX = null;
      a.ai.fleeZ = null;
    }
    if (a.detour) a.detour.t -= dt;
    a.ai.hideCd = Math.max(0, a.ai.hideCd - dt);
    a.ai.returnCd = Math.max(0, (a.ai.returnCd || 0) - dt);
    a.ai.rescueRest = Math.max(0, (a.ai.rescueRest || 0) - dt);
    a.pathAge += dt;

    // 隠れ続けられるのは最大 cfg.hideMax 秒
    if (a.hidden) {
      a.hideLeft = Math.max(0, a.hideLeft - dt);
      if (a.hideLeft <= 0) this.unhide(a, 'timeout');
    }

    const playerCtl = a.isPlayer && !this.autoplay;
    let mx = 0;
    let mz = 0;
    let act = false;
    if (playerCtl) {
      mx = this.input.x;
      mz = this.input.z;
      act = this.input.action;
    } else {
      const d = this.think(a, dt);
      mx = d.mx;
      mz = d.mz;
      act = d.act;
    }

    // 隠れている間は動かない（動くと隠れ解除）
    if (a.hidden) {
      if (Math.hypot(mx, mz) > 0.15) this.unhide(a);
      else {
        mx = 0;
        mz = 0;
      }
    }

    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }

    const nearDoor = dist(a, this.map.jailDoor) < this.cfg.actionRange;
    let speed = this.speedOf(a);
    const copLook = a.looks === 'cop';
    if (copLook && act && !nearDoor) speed *= this.cfg.copDash;
    if (a.hidden) speed = 0;
    // タッチ救出の直後は少しだけ足が速い（2人とも逃げ切れるように）
    if (a.escapeT > 0) speed *= this.cfg.rescueBoost;

    // Build 8: 雪の上は「やわらかい慣性」で少しだけ滑る（氷の広場はもう少し滑る）。
    // 慣性が効いている間も、壁・角の扱いは moveWithSlide に任せる。
    const tau = a.hidden ? 0 : slipTauAt(this.map, a.x, a.z);
    if (tau > 0 && speed > 0) {
      const k = 1 - Math.exp(-dt / tau);
      a.vx += (mx * speed - a.vx) * k;
      a.vz += (mz * speed - a.vz) * k;
      const sp = Math.hypot(a.vx, a.vz);
      if (sp > 0.02) {
        this.moveWithSlide(a, a.vx / sp, a.vz / sp, sp, dt);
        a.dir = Math.atan2(a.vx, a.vz);
      } else {
        a.moving = false;
      }
    } else {
      a.vx = mx * speed;
      a.vz = mz * speed;
      // Build 4: 壁に引っかからず、角では壁沿いに滑る
      this.moveWithSlide(a, mx, mz, speed, dt);
      if (mx || mz) a.dir = Math.atan2(mx, mz);
    }
    this.updateElevation(a);

    // お宝を拾う（泥棒の見た目と、警察の姿のスパイ。泥棒スパイは拾わない）
    if (
      a.carrying == null &&
      (a.role === ROLE.COP_SPY || (a.looks === 'thief' && a.role !== ROLE.THIEF_SPY)) &&
      !a.hidden
    ) {
      const t = this.treasures.find(
        (tr) =>
          tr.state === 'vault' &&
          Math.hypot(tr.x - a.x, tr.z - a.z) < this.cfg.pickupRange &&
          Math.abs((tr.y || 0) - (a.y || 0)) < 1.5,
      );
      if (t) this.pickup(a, t);
    }

    // 搬出
    if (a.carrying != null && isInZone(a, this.map.gate)) this.deliver(a);

    // Build 4: まだ捕まっていない泥棒は、牢屋の仲間にタッチすると2人とも逃げられる
    // Build 7: 救出した側・された側とも、3秒のクールダウン中は次の救出ができない
    if (this.canRescue(a)) {
      const mate = this.nearest(
        a,
        (o) => o.state === 'jailed' && o.team === 'thief',
        this.cfg.touchRescueRange,
      );
      if (mate.agent && this.nav.lineFree(a.x, a.z, mate.agent.x, mate.agent.z, a.level || 0)) {
        this.touchRescue(a, mate.agent);
      }
    }

    // 牢屋前のゲージ（解錠 / 救出）
    const teamJailed = this.jailedTeammates(a).length;
    const nearGate = dist(a, this.map.gate) < this.cfg.returnRange;
    let acting = false;
    if (nearDoor && act && teamJailed > 0) {
      if (a.role === ROLE.COP_SPY && a.unlockCd <= 0) {
        acting = true;
        a.actionT += dt;
        // Build 10: 見られ続けていれば updateSpySuspicion が 0.6秒で発覚させる。
        // ここでは「見たら即中断」せず、解錠作業を続ける（見られ続けた時だけバレる）。
        if (a.actionT >= this.cfg.actionTime) {
          a.actionT = 0;
          a.unlockCd = this.cfg.unlockCooldown;
          this.freeOne('unlock', a);
        }
      } else if (a.role === ROLE.THIEF && this.canRescue(a)) {
        acting = true;
        a.actionT += dt;
        if (a.actionT >= this.cfg.actionTime) {
          a.actionT = 0;
          if (this.freeOne('rescue', a)) {
            a.touchCd = this.cfg.rescueActionCooldown;
            a.ai.rescueRest = 5; // 助けた直後は牢屋に戻らず、お宝へ向かう（Build 7）
          }
        }
      }
    }
    // Build 10: 泥棒の姿のスパイは「拾う／戻す」の1ボタン（CPU も同じ操作を通す）
    if (!acting && a.role === ROLE.THIEF_SPY && act) {
      const loot = a.carrying != null ? this.treasures[a.carrying] : this.nearestSecured(a);
      const atHome =
        a.carrying != null &&
        loot &&
        Math.hypot(a.x - loot.home.x, a.z - loot.home.z) <= this.cfg.returnHomeRange;
      if ((a.carrying != null && atHome) || (a.carrying == null && loot)) {
        acting = true;
        this.pressSpyAction(a);
      }
    }
    if (!acting) a.actionT = Math.max(0, a.actionT - dt * 2);
  }

  // ---- Build 8: 高さ（歩道橋・2F） --------------------------------------
  /**
   * その場の床の高さから、キャラの y と階（level）を決める。
   *  - スロープ：高さに沿って上がる。0.6m を超えたら高所（level 1）。
   *  - 高所：level 1 の時だけ床に乗る。level 0 のままなら「上を歩いている」
   *    （歩道橋の下の道路、2F の下の1F）として y=0 のまま。
   */
  updateElevation(a) {
    const h = heightAt(this.map, a.x, a.z);
    if (h.kind === 'ramp') {
      a.y = h.y;
      a.level = h.y > LEVEL_STEP ? 1 : 0;
      return;
    }
    if (h.kind === 'high') {
      if (a.level === 1 || (a.y || 0) > LEVEL_STEP) {
        a.y = h.y;
        a.level = 1;
      } else {
        a.y = 0;
        a.level = 0;
      }
      return;
    }
    a.y = 0;
    a.level = 0;
  }

  updateElevationAll() {
    for (const a of this.agents) {
      if (a.state === 'jailed' || a.state === 'detained') continue;
      this.updateElevation(a);
    }
  }

  // ---- Build 8: ステージの仕掛け（停電・飛行機・赤外線） -----------------
  tickStage(dt) {
    const g = this.map.gimmick || {};
    // 夜の街：停電タイム（45秒周期の最後の10秒）
    if (g.blackout) {
      const on = blackoutAt(this.t, g.blackout);
      if (on !== this.blackout) {
        this.blackout = on;
        this.blackoutNotice = on ? 4 : 3;
        this.pushEvent({
          type: 'blackout',
          on,
          label: on
            ? '🔌 停電タイム！街灯が消え、警官の目が鈍る（10秒）'
            : '💡 停電が復旧した',
        });
      }
      this.blackoutNotice = Math.max(0, this.blackoutNotice - dt);
    }
    // 海辺のリゾート：大きなリゾート機が低空で横切る
    if (g.airplane) {
      const before = !!this.airplane;
      this.airplane = airplaneState(this.t, g.airplane);
      if (this.airplane && !before) {
        this.pushEvent({
          type: 'airplane',
          label: '✈️ リゾート機が低空で通過中 — 大きな影が走る',
        });
      }
    }
    // 博物館：赤外線レーザー
    if (g.lasers) this.tickLasers(dt);
  }

  /**
   * 赤外線に泥棒が触れたら警報。数秒間、その位置が警官のピンとして残り、
   * 警官の AI がそこへ向かう（＝位置が知れる）。隠れている間・2F では反応しない。
   */
  tickLasers(dt) {
    for (const a of this.agents) {
      a.laserCd = Math.max(0, (a.laserCd || 0) - dt);
      if (a.state !== 'free' || a.hidden || (a.level || 0) !== 0) continue;
      if (a.looks !== 'thief') continue;
      if (a.laserCd > 0) continue;
      const hit = laserHit(this.map, a.x, a.z, this.t, a.level || 0);
      if (!hit) continue;
      a.laserCd = 2.2;
      this.laserAlarms++;
      this.stats.alarms = (this.stats.alarms || 0) + 1;
      // 古い警報ピンは消して、最新の1本だけ残す（警官が迷わない）
      this.pings = this.pings.filter((p) => p.type !== 'alarm');
      this.pings.push({
        x: a.x,
        z: a.z,
        ttl: this.cfg.alarmPingTtl,
        type: 'alarm',
        target: a.id,
      });
      this.pushEvent({
        type: 'alarm',
        by: a.id,
        label: '🚨 赤外線に触れた！警報が鳴り、位置が警官に知れた',
      });
    }
  }

  collide(x, z, r, level = 0) {
    for (const o of this.colliders) {
      // Build 8: 1F 専用（車・柱）／2F 専用（2F のケース）の障害物
      if (o.levels && !o.levels.includes(level)) continue;
      const minX = o.x - o.w / 2;
      const maxX = o.x + o.w / 2;
      const minZ = o.z - o.d / 2;
      const maxZ = o.z + o.d / 2;
      if (x + r > minX && x - r < maxX && z + r > minZ && z - r < maxZ) {
        const dx1 = maxX + r - x;
        const dx2 = x - (minX - r);
        const dz1 = maxZ + r - z;
        const dz2 = z - (minZ - r);
        const m = Math.min(dx1, dx2, dz1, dz2);
        if (m === dx1) x = maxX + r;
        else if (m === dx2) x = minX - r;
        else if (m === dz1) z = maxZ + r;
        else z = minZ - r;
      }
    }
    return { x, z };
  }

  /**
   * Build 4: 壁沿いに滑る移動。
   * 斜めに wall/建物角へ突っ込んだ時、片軸だけでも進める向きへ回すことで
   * 「角で引っかかってガクガクする」のを防ぐ。進めない時間も記録する。
   */
  moveWithSlide(a, mx, mz, speed, dt) {
    const fromX = a.x;
    const fromZ = a.z;
    const want = Math.hypot(mx, mz) * speed * dt;
    if (!(want > 1e-6)) {
      a.moving = false;
      a.stuckT = Math.max(0, a.stuckT - dt * 2);
      return;
    }
    const dx = mx * speed * dt;
    const dz = mz * speed * dt;
    const clampX = (v) => clamp(v, this.map.bounds.minX + 1, this.map.bounds.maxX - 1);
    const clampZ = (v) => clamp(v, this.map.bounds.minZ + 1, this.map.bounds.maxZ - 1);
    const score = (p) => (p.x - fromX) * mx + (p.z - fromZ) * mz;

    const full = this.collide(fromX + dx, fromZ + dz, this.cfg.radius);
    let pick = { x: clampX(full.x), z: clampZ(full.z) };
    let best = score(pick);

    if (best < want - 1e-4) {
      // 片軸だけの移動も試し、行きたい向きに一番進めるものを選ぶ
      if (Math.abs(dx) > 1e-6) {
        const onlyX = this.collide(fromX + dx, fromZ, this.cfg.radius);
        const cand = { x: clampX(onlyX.x), z: fromZ };
        const s = score(cand);
        if (s > best + 1e-4) {
          best = s;
          pick = cand;
        }
      }
      if (Math.abs(dz) > 1e-6) {
        const onlyZ = this.collide(fromX, fromZ + dz, this.cfg.radius);
        const cand = { x: fromX, z: clampZ(onlyZ.z) };
        const s = score(cand);
        if (s > best + 1e-4) {
          best = s;
          pick = cand;
        }
      }
    }

    // 同じ場所に留まらないよう、極端に小さい前進は捨てる（振動の原因）
    const moved = Math.hypot(pick.x - fromX, pick.z - fromZ);
    if (moved < want * 0.2) {
      // 正面から壁に固定された時は、壁沿いに横へずれる（角から抜ける）
      for (const s of [1, -1]) {
        const cand = this.collide(
          fromX + -mz * s * want,
          fromZ + mx * s * want,
          this.cfg.radius,
        );
        const cx = clampX(cand.x);
        const cz = clampZ(cand.z);
        const d = Math.hypot(cx - fromX, cz - fromZ);
        if (d > moved * 1.3 && d > 1e-5) {
          pick = { x: cx, z: cz };
          break;
        }
      }
    }

    // Build 8: 高所（2F・歩道橋）から足場のない所へは出られない（落ちない）
    if ((a.level || 0) === 1 && !supportedAt(this.map, pick.x, pick.z, 1)) {
      pick = { x: fromX, z: fromZ };
      best = 0;
      a.stuckT += dt * 2;
    }
    a.x = pick.x;
    a.z = pick.z;
    const progress = want > 0 ? best / want : 1;
    if (progress < 0.25) a.stuckT += dt;
    else a.stuckT = Math.max(0, a.stuckT - dt * 3);
    a.moving = Math.hypot(a.x - fromX, a.z - fromZ) > 0.002;
  }

  /** 目標が建物の中なら、一番近い通行可能地点へ寄せる（壁の中へ歩き続けるのを防ぐ） */
  freeTarget(t, level = 0) {
    if (!t || !this.nav) return t;
    if (!this.nav.solidAt(t.x, t.z, this.cfg.radius + 0.15, level)) return t;
    const cell = this.nav.cellOf(t.x, t.z);
    const free = this.nav.nearestFree(cell.cx, cell.cz, 8);
    if (!free) return t;
    return this.nav.cellCenter(free.cx, free.cz);
  }

  /**
   * Build 7: 引っかかった時の回り込み点。前回回り込んだ側（左右）を覚えておき、
   * 毎回左右が入れ替わって「壁の前を行ったり来たり」するのを防ぐ。
   */
  detourPoint(a, target) {
    if (!target || !this.nav) return null;
    const ang = Math.atan2(target.z - a.z, target.x - a.x);
    const minX = this.map.bounds.minX + 2;
    const maxX = this.map.bounds.maxX - 2;
    const minZ = this.map.bounds.minZ + 2;
    const maxZ = this.map.bounds.maxZ - 2;
    const right = [Math.PI / 2, (Math.PI * 3) / 4, Math.PI];
    const left = [-Math.PI / 2, (-Math.PI * 3) / 4, Math.PI];
    const side = a.ai?.detourSide || 0;
    const order = side > 0 ? [...right, ...left] : side < 0 ? [...left, ...right] : [...right, ...left];
    const cands = [];
    for (const off of order) {
      for (const r of [1.6, 3.0, 4.6]) {
        const x = clamp(a.x + Math.cos(ang + off) * r, minX, maxX);
        const z = clamp(a.z + Math.sin(ang + off) * r, minZ, maxZ);
        if (this.nav.solidAt(x, z, this.cfg.radius + 0.3, a.level || 0)) continue;
        cands.push({ x, z, side: off > 0 ? 1 : -1 });
      }
    }
    // 見通しの良い点を優先。なければ「立てる点」でもいいので使う（正面固定からの脱出を優先）
    for (const c of cands) if (this.nav.lineFree(a.x, a.z, c.x, c.z, a.level || 0)) return c;
    return cands[0] || null;
  }

  /**
   * Build 4: キャラ同士が重なって「1人に見える」のを防ぐ。
   * プレイヤーは操作感を変えないよう押されにくくしてある。
   */
  separateAgents() {
    const free = this.agents.filter((a) => a.state === 'free' && !a.hidden);
    const min = 1.0;
    for (let i = 0; i < free.length; i++) {
      for (let j = i + 1; j < free.length; j++) {
        const a = free[i];
        const b = free[j];
        // Build 8: 歩道橋の上と下・1F と 2F は押し合わない
        if ((a.level || 0) !== (b.level || 0)) continue;
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        let d = Math.hypot(dx, dz);
        if (d >= min) continue;
        const gap = d;
        if (d < 1e-4) {
          dx = 0.2 + ((i + j) % 3) * 0.1;
          dz = 0.1;
          d = Math.hypot(dx, dz);
        }
        const ux = dx / d;
        const uz = dz / d;
        const push = (min - gap) * 0.5;
        const wa = a.isPlayer ? 0.3 : 1;
        const wb = b.isPlayer ? 0.3 : 1;
        // 正面衝突のまま固まらないよう、ペアごとに一定方向へ横流れさせる
        const side = (i * 3 + j * 5) % 2 === 0 ? 1 : -1;
        const along = 0.55;
        const ax = (-ux + -uz * side * along) * push * wa;
        const az = (-uz + ux * side * along) * push * wa;
        const bx = (ux + -uz * side * along) * push * wb;
        const bz = (uz + ux * side * along) * push * wb;
        const pa = this.collide(a.x + ax, a.z + az, this.cfg.radius);
        a.x = clamp(pa.x, this.map.bounds.minX + 1, this.map.bounds.maxX - 1);
        a.z = clamp(pa.z, this.map.bounds.minZ + 1, this.map.bounds.maxZ - 1);
        const pb = this.collide(b.x + bx, b.z + bz, this.cfg.radius);
        b.x = clamp(pb.x, this.map.bounds.minX + 1, this.map.bounds.maxX - 1);
        b.z = clamp(pb.z, this.map.bounds.minZ + 1, this.map.bounds.maxZ - 1);
        a.moving = b.moving = true;
      }
    }
  }

  /** タッチ救出に向かうのは、牢屋に一番近い泥棒1人だけ（大勢で押し合って固まらないため）
   * Build 7: 牢屋の前で2人が同じくらいの距離をうろうろすると「自分が行く」が
   * 1フレームごとに入れ替わり、牢屋の前で震える。一度決めた担当は、
   * 他の泥棒が 2m 以上近づくまで交代しない（ヒステリシス）。 */
  nearestRescuer(a) {
    const door = this.map.jailDoor;
    const usable = (o) =>
      o && o.state === 'free' && o.role === ROLE.THIEF && !o.hidden && o.touchCd <= 0;
    const cur = this.rescuerId != null ? this.agents.find((o) => o.id === this.rescuerId) : null;
    let best = null;
    let bd = Infinity;
    for (const o of this.agents) {
      if (!usable(o)) continue;
      const d = Math.hypot(o.x - door.x, o.z - door.z);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    if (!best) {
      this.rescuerId = null;
      return false;
    }
    if (usable(cur) && Math.hypot(cur.x - door.x, cur.z - door.z) <= bd + 2.0) best = cur;
    this.rescuerId = best.id;
    return best === a;
  }

  /** すぐそばの牢屋の仲間（タッチ救出できる相手） */
  nearJailedMate(agent, range = this.cfg.touchRescueRange) {
    if (!agent || agent.state !== 'free') return null;
    const found = this.nearest(
      agent,
      (o) => o.state === 'jailed' && o.team === 'thief',
      range,
    );
    return found.agent || null;
  }

  /** Build 4: タッチ救出。牢屋にタッチした泥棒と、捕まっていた仲間の2人が逃げる */
  touchRescue(rescuer, target) {
    if (this.phase !== 'playing') return false;
    if (!rescuer || !target || target.state !== 'jailed') return false;
    if (rescuer.role !== ROLE.THIEF || rescuer.state !== 'free' || rescuer.hidden) return false;
    if (rescuer.touchCd > 0) return false;
    if (!this.nav.lineFree(rescuer.x, rescuer.z, target.x, target.z, rescuer.level || 0)) return false;
    const freed = this.freeOne('touch', rescuer, target);
    if (!freed) return false;
    // Build 7: 救出した側も3秒は次の仲間を救出できない（された側は freeOne で入る）
    rescuer.touchCd = this.cfg.rescueActionCooldown;
    // 助けた直後にまた牢屋へ引き返さない（お宝へ向かう。5秒後にまた考え直す）
    rescuer.ai.rescueRest = 5;
    rescuer.immune = Math.max(rescuer.immune, this.cfg.freeImmunity);
    rescuer.escapeT = 1.2;
    this.stats.touchRescues++;
    return true;
  }

  /** 人狼警察が警官から離れて身を隠す持ち場（警官から遠く、牢屋からも少し離れた場所） */
  coverPoint(a) {
    const cops = this.agents.filter((o) => o.looks === 'cop' && o.state === 'free' && !o.isSpy);
    let best = null;
    let bestScore = -Infinity;
    for (const p of this.patrol) {
      let nearestCop = 99;
      for (const c of cops) nearestCop = Math.min(nearestCop, Math.hypot(c.x - p.x, c.z - p.z));
      const fromJail = Math.hypot(p.x - this.map.jailDoor.x, p.z - this.map.jailDoor.z);
      // 牢屋から 12〜28m くらいの位置を好む（遠すぎると解錠に戻るのが遅くなる）
      const jailFit = 1 - Math.min(1, Math.abs(fromJail - 14) / 18);
      const score = nearestCop + jailFit * 20 + this.rng() * 3;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  // ---- 経路の追従 ---------------------------------------------------------
  moveToward(a, target, dt) {
    if (!target) return { mx: 0, mz: 0 };

    // Build 4: 引っかかったら、いったん壁を回り込む点へ向かう
    if (a.detour) {
      const dd = Math.hypot(a.detour.x - a.x, a.detour.z - a.z);
      if (dd < 0.6 || a.detour.t <= 0) {
        a.detour = null;
        a.stuckT = 0;
        a.path = null;
      } else {
        const k = dd || 1;
        return { mx: (a.detour.x - a.x) / k, mz: (a.detour.z - a.z) / k };
      }
    } else if (a.stuckT > this.cfg.stuckAfter) {
      const p = this.detourPoint(a, target);
      a.stuckT = 0;
      if (p) {
        a.ai.detourSide = p.side;
        a.detour = { x: p.x, z: p.z, t: this.cfg.detourTime };
        a.path = null;
        const k = Math.hypot(p.x - a.x, p.z - a.z) || 1;
        return { mx: (p.x - a.x) / k, mz: (p.z - a.z) / k };
      }
    }

    // 目標が建物・柵の中なら、一番近い外側の点へ読み替える
    const goal = this.freeTarget(target, a.level || 0);
    const dToTarget = Math.hypot(goal.x - a.x, goal.z - a.z);
    if (dToTarget < 0.4) {
      a.path = null;
      return { mx: 0, mz: 0 };
    }
    const targetMoved =
      !a.pathTarget || Math.hypot(a.pathTarget.x - goal.x, a.pathTarget.z - goal.z) > 2.6;
    const stale = !a.path || a.pathAge > 1.4;
    // Build 7: A*経路に乗った直後は、直線が見通せてもしばらく経路を辿る。
    // （角の前で lineFree が真偽を細かく行き来し、直線↔経路で向きが振れていた）
    const holdPath = !!a.path && a.pathAge < this.cfg.pathKeep && !targetMoved;
    const straight = this.nav.lineFree(a.x, a.z, goal.x, goal.z, a.level || 0);
    if (straight && !holdPath) {
      a.path = null;
      a.pathTarget = { x: goal.x, z: goal.z };
      const d = Math.hypot(goal.x - a.x, goal.z - a.z) || 1;
      return { mx: (goal.x - a.x) / d, mz: (goal.z - a.z) / d };
    }
    if (stale || targetMoved) {
      const path = this.nav.findPath(a.x, a.z, goal.x, goal.z, a.level || 0);
      a.path = path && path.length ? path : null;
      a.pathTarget = { x: goal.x, z: goal.z };
      a.pathAge = 0;
    }
    if (!a.path || !a.path.length) {
      const d = Math.hypot(goal.x - a.x, goal.z - a.z) || 1;
      return { mx: (goal.x - a.x) / d, mz: (goal.z - a.z) / d };
    }
    // Build 7: 後ろに取り残された経路点を飛ばす（行って戻る往復の原因）。
    while (a.path.length > 1) {
      const wp0 = a.path[0];
      const wp1 = a.path[1];
      const d0 = Math.hypot(wp0.x - a.x, wp0.z - a.z);
      const d1 = Math.hypot(wp1.x - a.x, wp1.z - a.z);
      // 次の点の方が近い、または目的地より遠ざかる点なら捨てる
      if (d0 < 0.9 || d1 < d0) a.path.shift();
      else break;
    }
    const wp = a.path[0];
    const d = Math.hypot(wp.x - a.x, wp.z - a.z) || 1;
    return { mx: (wp.x - a.x) / d, mz: (wp.z - a.z) / d };
  }

  // ---- CPU AI -----------------------------------------------------------
  think(a, dt) {
    a.ai.retarget -= dt;
    const hostile = (o) =>
      o.state === 'free' && this.canArrest(a, o) && this.canSee(a, o);
    let target = null;
    let act = false;
    let hidNow = false; // Build 5: このフレームで隠れたら、その場で動かず隠れる

    if (a.role === ROLE.COP) {
      // Build 7: 追う相手を1フレームごとに入れ替えない（同じ距離に泥棒が2人いると
      // nearest が毎回入れ替わり、警官がその場で左右に揺れる）。
      const seen = this.pickChaseTarget(a, this.nearest(a, hostile, this.visionRange()), dt);
      const ping = this.pings.find((p) => p.ttl > 0);
      if (seen.agent) {
        target = { x: seen.agent.x, z: seen.agent.z };
        // ダッシュの入切も境目（7m）で震えないよう、少しの間は状態を保つ
        if (seen.dist < 7) a.ai.dashT = this.cfg.dashHold;
        act = a.ai.dashT > 0; // 追跡ダッシュ
      } else if (ping && ping.target != null) {
        target = { x: ping.x, z: ping.z };
      } else if (this.securedCount >= this.cfg.treasureRequired - 1 && this.gateGuardId === a.id) {
        // Build 10: あと1個運ばれたら負け、という土壇場では1人がゲートを見張る。
        // （お宝の前での待ち伏せではなく、運び込まれる出口を守る警察らしい動き）
        target = { x: this.map.gate.x + (a.x > this.map.gate.x ? 7 : -7), z: this.map.gate.z - 8 };
      } else {
        target = this.patrolPoint(a);
        // 茂みのそばを通ったら捜索して、隠れている泥棒を炙り出す
        if (a.searchCd <= 0 && this.nearestBush(a, this.cfg.searchRange - 0.8).index >= 0) {
          if (this.rng() < dt * 1.4) this.search(a);
        }
      }
    } else if (a.role === ROLE.COP_SPY) {
      // 警察に紛れたスパイ（本性：泥棒）: 誰も見ていない隙に牢屋を解錠し、お宝も運ぶ。
      const jailed = this.agents.filter((o) => o.team === 'thief' && o.state === 'jailed');
      const copNear = this.nearest(
        a,
        (o) => o.role === ROLE.COP && o.state === 'free',
        this.cfg.spyClearRange,
      );
      a.ai.spyHold = Math.max(0, (a.ai.spyHold || 0) - dt);
      // お宝を運んでいる間は、警官から離れてゲートへ（見られたら0.6秒で発覚）
      if (a.carrying != null) {
        const threat = this.nearest(
          a,
          (o) => o.role === ROLE.COP && o.state === 'free' && !o.exposed,
          6.5,
        );
        target = threat.agent ? this.fleePoint(a, threat.agent) : this.map.gate;
      } else {
        // ゲート前で立ち止まらない（ゲート付近に居続けると怪しまれる）
        if (a.ai.spyGoal === 'steal' && dist(a, this.map.gate) < 9) {
          a.ai.spyGoal = 'cover';
          a.ai.spyHold = 4 + this.rng() * 3;
          a.ai.spyCover = this.coverPoint(a);
        }
        if (a.ai.spyHold <= 0) {
          const canUnlock = jailed.length > 0 && a.unlockCd <= 0;
          const vault = this.treasures.filter((t) => t.state === 'vault');
          // お宝を盗むのは「あと1個で泥棒の勝ち」の土壇場だけ。
          // （毎回盗んで運ぶと、警察の姿のスパイがいる試合は泥棒が勝ちすぎる）
          const lastStretch = this.securedCount >= this.cfg.treasureRequired - 1;
          if (canUnlock && !copNear.agent) {
            a.ai.spyGoal = 'unlock';
            a.ai.spyHold = 7 + this.rng() * 3;
          } else if (lastStretch && vault.length && !copNear.agent && this.rng() < 0.7) {
            // 警官がいない隙に、いちばん近いお宝を盗みにいく
            let best = vault[0];
            let bd = Infinity;
            for (const t of vault) {
              const d = Math.hypot(t.x - a.x, t.z - a.z);
              if (d < bd) {
                bd = d;
                best = t;
              }
            }
            a.ai.spyGoal = 'steal';
            a.ai.spyLoot = best.id;
            a.ai.spyHold = 7 + this.rng() * 3;
          } else {
            a.ai.spyGoal = 'cover';
            a.ai.spyHold = this.cfg.spyHoldMin + this.rng() * 3;
            a.ai.spyCover = this.coverPoint(a);
          }
        }
        if (a.ai.spyGoal === 'unlock' && copNear.agent && copNear.dist < this.cfg.spyAbortRange) {
          a.ai.spyGoal = 'cover';
          a.ai.spyHold = this.cfg.spyHoldMin + this.rng() * 2;
          a.ai.spyCover = this.coverPoint(a);
        }
        if (a.ai.spyGoal === 'unlock' && jailed.length) {
          target = this.map.jailDoor;
          if (dist(a, this.map.jailDoor) < this.cfg.actionRange - 0.4 && !copNear.agent) act = true;
        } else if (a.ai.spyGoal === 'steal') {
          const loot = this.treasures.find((t) => t.id === a.ai.spyLoot && t.state === 'vault');
          if (loot && !copNear.agent) {
            target = loot;
          } else {
            a.ai.spyGoal = 'cover';
            a.ai.spyHold = 4 + this.rng() * 3;
            a.ai.spyCover = this.coverPoint(a);
            target = a.ai.spyCover || this.patrolPoint(a);
          }
        } else {
          // 怪しまれないよう、警官から一番遠い持ち場へ歩いていく（ダッシュはしない）
          target = a.ai.spyCover || this.patrolPoint(a);
        }
      }
    } else if (a.role === ROLE.THIEF) {
      // 隠れている間は警察が離れるまで待つ
      if (a.hidden) {
        a.ai.hideFor -= dt;
        // Build 5: 隠れて待つのは警官が近い時だけ（遠くの警官に怯えて
        // 茂みにこもり続けると、泥棒が全然お宝を運べなくなる）
        const near = this.nearest(
          a,
          (o) => o.looks === 'cop' && o.state === 'free' && dist(a, o) < this.cfg.hideKeepRange,
          this.cfg.hideKeepRange,
        );
        if (near.agent && a.ai.hideFor > 0) return { mx: 0, mz: 0, act: false };
        this.unhide(a);
      }
      // Build 5: 一度逃げ始めたら少し遠くまで警戒して逃げ続ける。
      // 境目（4.5m）で「逃げる↔お宝へ向かう」が1フレームごとに入れ替わると、
      // 救出された泥棒がその場で左右に震えて固まる（トモアキさん報告のバグ）。
      // Build 7: 逃げている間は相手が射程の外に出ても、最後に見た位置を脅威として使い続ける。
      // （fleeRange を 9→12m に広げただけでは、12m の壁をまたぐ往復が毎秒起きていた）
      const fleeing = a.ai.fleeT > 0;
      const fleeRange = this.cfg.thiefDodge + (fleeing ? this.cfg.fleeRelease : 0);
      const copNear = this.nearest(
        a,
        (o) => o.looks === 'cop' && o.state === 'free' && !o.exposed && this.canSee(o, a),
        fleeRange,
      );
      const threatAgent = this.pickThreat(a, copNear, fleeing);
      const threat =
        threatAgent ||
        (fleeing && a.ai.fleeX != null ? { x: a.ai.fleeX, z: a.ai.fleeZ } : null);
      if (threatAgent) {
        a.ai.fleeX = threatAgent.x;
        a.ai.fleeZ = threatAgent.z;
      }
      const jailedList = this.agents.filter((o) => o.team === 'thief' && o.state === 'jailed');
      const jailed = jailedList.length;
      // 牢屋の前に警官が張っていないか（タッチ救出に向かうかの判断）。
      // Build 7: 13m の境目で真偽が行き来すると「牢屋↔お宝」で反転するので、
      // ゲーム全体で1つのヒステリシス付きフラグ（13m で ON / 16m で OFF）を使う。
      const jailGuarded = !!this.jailGuard;
      // Build 7: 「救出に向かう」判断も数秒キープする（警官との距離の境目での振動防止）
      const nearCop = copNear.agent ? copNear.dist : Infinity;
      if (
        jailed === 0 ||
        jailGuarded ||
        !this.canRescue(a) ||
        !this.nearestRescuer(a) ||
        (a.ai.rescueRest || 0) > 0 ||
        nearCop < 5
      ) {
        a.ai.rescueGo = false;
      } else if (nearCop > 6) {
        a.ai.rescueGo = true;
      }
      // Build 7: 牢屋前で長押し救出を狙う判断も、警官との距離の境目（6m）で震えないようキープする
      const wantJail = jailed >= 2 && nearCop > (a.ai.jailGo ? 5 : 8);
      a.ai.jailGo = wantJail;
      if (a.carrying != null) {
        target = this.map.gate;
        act = false;
      } else if (
        !a.hidden &&
        a.ai.hideCd <= 0 &&
        threat &&
        (fleeing || (copNear.agent && copNear.dist < this.cfg.bushDodge))
      ) {
        // 追われたら茂みへ飛び込む。Build 5: 一度逃げ始めたら fleeHold 秒は
        // 距離に関係なく逃げ続ける（距離の境目だけで判断すると振動する）
        // Build 7: 警官がまだ射程内にいる間は逃げ続ける。
        // （1.4秒で切り上げると、逃げた先からすぐにお宝へ戻ってまた逃げる「往復」になっていた）
        if (copNear.agent && (copNear.dist < this.cfg.bushDodge || fleeing)) {
          a.ai.fleeT = this.cfg.fleeHold;
        }
        const b = this.bushAt(a, 9);
        if (b >= 0) {
          const bush = this.map.bushes[b];
          target = bush;
          if (Math.hypot(bush.x - a.x, bush.z - a.z) < bush.r && this.hide(a)) {
            a.ai.hideFor = Math.min(this.cfg.hideMax - 1.2, 2.2 + this.rng() * 1.6);
            hidNow = true;
          }
        } else {
          target = this.fleePoint(a, threat);
        }
      } else if (jailed >= 1 && a.ai.rescueGo) {
        // Build 4: 牢屋の中まで入って、捕まった仲間にタッチで救出する
        // 助ける相手は「プレイヤー優先 → 先に捕まった順」
        const mate = this.pickJailTarget(jailedList);
        if (mate) {
          target = { x: mate.x, z: mate.z };
        } else {
          target = this.map.jailDoor;
        }
      } else if (wantJail) {
        target = this.map.jailDoor;
        if (dist(a, this.map.jailDoor) < this.cfg.actionRange - 0.4) act = true;
      } else {
        const available = this.treasures.filter((t) => t.state === 'vault');
        // Build 7: 警官が近くにいるお宝は狙わない。
        // （狙うと 4.5m まで近づいて逃げる → また戻る、が 1〜2秒周期で繰り返され、
        //   その場でバタバタ震えているように見えていた）
        const unguarded = available.filter(
          (t) =>
            !this.nearest(
              t,
              (o) => o.looks === 'cop' && o.state === 'free' && !o.exposed,
              this.cfg.treasureGuardRange,
            ).agent,
        );
        const pool = unguarded.length ? unguarded : available;
        if (pool.length && (unguarded.length || !copNear.agent)) {
          let best = pool[0];
          let bd = Infinity;
          for (const t of pool) {
            const d = Math.hypot(t.x - a.x, t.z - a.z);
            if (d < bd) {
              bd = d;
              best = t;
            }
          }
          target = best;
        } else if (jailed > 0 && !copNear.agent) {
          target = this.map.jailDoor;
          if (dist(a, this.map.jailDoor) < this.cfg.actionRange - 0.4) act = true;
        } else {
          // お宝が全部警官の近くにある時は、開くまで待つ（警官から離れた場所へ）
          target = threat
            ? this.fleePoint(a, threat)
            : this.patrolPoint(a);
        }
      }
    } else if (a.role === ROLE.THIEF_SPY) {
      // 泥棒に紛れたスパイ（本性：警察）。
      // Build 10: ゲートに運ばれたお宝を「元の台座」へ戻す。
      //   ① ゲートで拾う → ② 光る台座（home）へ運ぶ → ③ 置いて戻す
      // 戻している最中を本物の泥棒に 5.5m で 0.6秒見られると発覚する。
      const thieves = this.agents.filter((o) => o !== a && o.role === ROLE.THIEF && o.state === 'free');
      const copNear = this.nearest(a, (o) => o.looks === 'cop' && o.state === 'free', 6);
      const spyFlee = a.ai.fleeT > 0;
      const threatAgent = this.pickThreat(a, copNear, spyFlee);
      if (threatAgent) {
        a.ai.fleeT = this.cfg.fleeHold;
        a.ai.fleeX = threatAgent.x;
        a.ai.fleeZ = threatAgent.z;
      }
      const threat =
        threatAgent ||
        (a.ai.fleeT > 0 && a.ai.fleeX != null ? { x: a.ai.fleeX, z: a.ai.fleeZ } : null);

      if (a.carrying != null) {
        // 戻し中は台座へ直行（警官は自分を捕まえられないので恐れない）
        const t = this.treasures[a.carrying];
        target = t ? t.home : this.map.gate;
        act = !!t && Math.hypot(a.x - t.home.x, a.z - t.home.z) <= this.cfg.returnHomeRange;
      } else {
        const secured = this.securedTreasures();
        const lastStretch = this.securedCount >= this.cfg.treasureRequired - 1;
        if (secured.length && lastStretch && a.ai.returnCd <= 0) {
          // いちばん近い「ゲートのお宝」へ。本物の泥棒に見られていない時だけ拾う
          let best = secured[0];
          let bd = Infinity;
          for (const t of secured) {
            const d = Math.hypot(t.x - a.x, t.z - a.z);
            if (d < bd) {
              bd = d;
              best = t;
            }
          }
          target = { x: best.x, z: best.z };
          const watched = this.nearest(
            a,
            (o) => o.state === 'free' && !o.hidden && o.role === ROLE.THIEF,
            this.cfg.exposeRange + 1.5,
          ).agent;
          act = !watched && bd <= this.cfg.lootPickRange;
        } else if (thieves.length) {
          // 泥棒に紛れて動く。たまにホイッスルで警官に位置を知らせる（警官らしい仕事）。
          if (
            a.whistleCd <= 0 &&
            a.spyWhistleT <= 0 &&
            this.rng() < dt * 0.05 &&
            this.nearest(a, (o) => o.state === 'free' && o.role === ROLE.THIEF, 8).agent
          ) {
            this.whistle(a);
          }
          const prev = a.ai.leaderId >= 0 ? thieves.find((o) => o.id === a.ai.leaderId) : null;
          const near = thieves.reduce((m, o) => (dist(a, o) < dist(a, m) ? o : m), thieves[0]);
          const leader = prev && dist(a, prev) <= dist(a, near) * 1.6 ? prev : near;
          a.ai.leaderId = leader.id;
          const leadDist = dist(a, leader);
          a.ai.following = leadDist > 4.0 ? true : leadDist < 2.6 ? false : !!a.ai.following;
          target = a.ai.following ? { x: leader.x, z: leader.z } : { x: a.x, z: a.z };
        } else {
          target = this.patrolPoint(a);
        }
      }
      if (threat && a.carrying == null) {
        // 警官から逃げるフリ（泥棒らしく見せる）
        const b = this.bushAt(a, 8);
        if (b >= 0 && a.ai.hideCd <= 0) {
          const bush = this.map.bushes[b];
          target = bush;
          if (Math.hypot(bush.x - a.x, bush.z - a.z) < bush.r && this.hide(a)) {
            a.ai.hideFor = Math.min(this.cfg.hideMax - 1.2, 2 + this.rng() * 1.4);
            hidNow = true;
          }
        } else {
          target = { x: a.x + (a.x - threat.x) * 2, z: a.z + (a.z - threat.z) * 2 };
        }
      }
    }

    // Build 5: 隠れたそのフレームに動くと即 unhide されて「茂みでガクガク」するので、
    // 隠れた瞬間は足を止める（相手の前で隠れる演出も自然になる）
    if (hidNow) return { mx: 0, mz: 0, act: false };
    let mv = this.moveToward(a, target, dt);
    let dx = mv.mx;
    let dz = mv.mz;
    // 同士との重なりを避ける（Build 7: 目的地に着いて動く気がないフレームでは押し合わない。
    // 0 ベクトルに反発だけが乗ると、近くの仲間との位置関係で毎フレーム向きが反転して震える）
    if (Math.hypot(dx, dz) > 0.05) {
      for (const o of this.agents) {
        if (o === a || o.state !== 'free') continue;
        const od = dist(a, o);
        if (od > 0 && od < 1.1) {
          dx += ((a.x - o.x) / od) * 0.45;
          dz += ((a.z - o.z) / od) * 0.45;
        }
      }
    }
    const l = Math.hypot(dx, dz);
    if (l > 1) {
      dx /= l;
      dz /= l;
    }
    return { mx: dx, mz: dz, act };
  }

  /**
   * Build 7: 警察が追う相手を決める（ターゲット切替の振動対策）。
   *  - 一度選んだ相手は cfg.chaseHold（1.2秒）キープする（距離がほぼ同じ2人の間で毎フレーム入れ替わらない）
   *  - 追跡中は視界（copVision）から外れても cfg.chaseRelease（3m）まで追い続ける
   *  - 相手が牢屋に入った・無敵になった・遠すぎる時だけ手放す
   */
  pickChaseTarget(a, seen, dt) {
    a.ai.chaseT = Math.max(0, (a.ai.chaseT || 0) - dt);
    a.ai.dashT = Math.max(0, (a.ai.dashT || 0) - dt);
    const cur = a.ai.chaseId >= 0 ? this.agents.find((o) => o.id === a.ai.chaseId) : null;
    const curDist = cur ? dist(a, cur) : Infinity;
    const keep =
      cur &&
      cur.state === 'free' &&
      this.canArrest(a, cur) &&
      this.canSee(a, cur) &&
      curDist <= this.cfg.copVision + this.cfg.chaseRelease &&
      (a.ai.chaseT > 0 || !seen.agent || curDist <= seen.dist + 1.5);
    if (keep) return { agent: cur, dist: curDist };
    if (seen.agent) {
      if (a.ai.chaseId !== seen.agent.id) {
        a.ai.chaseId = seen.agent.id;
        a.ai.chaseT = this.cfg.chaseHold;
      }
      return seen;
    }
    a.ai.chaseId = -1;
    return { agent: null, dist: Infinity };
  }

  /**
   * Build 7: 逃げる相手（警官）を1フレームごとに入れ替えない。
   * 2人の警官が同じくらいの距離にいると nearest が毎回入れ替わり、
   * 逃げる向きが左↔右に反転して「その場でバタバタ」に見えていた。
   * 覚えている警官が同じ程度に近ければ、そちらから逃げ続ける。
   */
  pickThreat(a, copNear, fleeing) {
    let pick = copNear.agent;
    if (pick && a.ai.fleeId != null && a.ai.fleeId !== pick.id) {
      const prev = this.agents.find((o) => o.id === a.ai.fleeId);
      if (
        prev &&
        prev.looks === 'cop' &&
        prev.state === 'free' &&
        dist(a, prev) <= copNear.dist + 2.0
      ) {
        pick = prev;
      }
    }
    if (pick) a.ai.fleeId = pick.id;
    else if (!fleeing) a.ai.fleeId = null;
    return pick;
  }

  fleePoint(a, threat) {
    let ax = a.x - threat.x;
    let az = a.z - threat.z;
    const al = Math.hypot(ax, az) || 1;
    ax /= al;
    az /= al;
    return { x: a.x + ax * 8, z: a.z + az * 8 };
  }

  patrolPoint(a) {
    const pts = this.patrol;
    if (dist(a, pts[a.ai.wp]) < 3.0 || a.ai.retarget <= 0) {
      a.ai.wp = (a.ai.wp + 1 + Math.floor(this.rng() * 3)) % pts.length;
      a.ai.retarget = 8 + this.rng() * 6;
    }
    return pts[a.ai.wp];
  }

  get patrol() {
    // Build 8: ステージごとの巡回地点（stagemaps.js）
    return this.map.patrol || [
      { x: -62, z: -53 },
      { x: 62, z: -53 },
      { x: 62, z: -30 },
      { x: -22, z: -14 },
      { x: -22, z: 22 },
      { x: 62, z: 34 },
      { x: 0, z: 60 },
      { x: -62, z: 46 },
    ];
  }

  /**
   * Build 6: 警察が確保できる泥棒（＝まだ自由で、正体を隠したままのスパイではない相手）。
   * 正体を隠したままの潜入捜査官（FBI）／人狼警察は警察に逮捕されないので、
   * そちらだけが残っても試合が終わらず、時間切れまで「詰み」の試合が続いていた。
   */
  freeCatchableThieves() {
    return this.agents.filter((a) => a.team === 'thief' && a.state === 'free' && !a.isSpy);
  }

  checkWin() {
    if (this.phase !== 'playing') return;
    if (this.securedCount >= this.cfg.treasureRequired) {
      const how = this.cfg.treasureRequired >= this.treasures.length ? 'お宝をすべて搬出した' : 'お宝の過半数を搬出した';
      this.finish('thieves', how);
      return;
    }
    // Build 3 の約束：発覚して拘束中のスパイがいる間は、まだ勝敗を決めない
    // （拘束が明けると見た目どおりの陣営で戻ってくる）。
    const detained = this.agents.some((a) => a.team === 'thief' && a.state === 'detained');
    // Build 6: 本物の泥棒（寝返り後の元潜入捜査官を含む）は全員牢屋。
    // 自由なのが「正体を隠したままのスパイ」だけなら警察の勝ちで試合を終える。
    if (!detained && this.freeCatchableThieves().length === 0) {
      const spyOnly = this.agents.some((a) => a.team === 'thief' && a.state === 'free' && a.isSpy);
      this.finish(
        'cops',
        spyOnly ? '泥棒を全員確保した（残りは確保できないスパイだけ）' : '泥棒を全員確保した',
      );
      return;
    }
    if (this.time <= 0) {
      // Build 10: 時間切れの時点でお宝の過半数を守っていれば警察の勝ち
      // Build 12: 文言を修正（以前は1個でも運ばれていると「守りきった」と出ていた）
      const shipped = this.securedCount;
      this.finish(
        'cops',
        shipped > 0
          ? `時間切れ・お宝${shipped}/${this.cfg.treasureRequired}しか運ばれず、過半数を守りきった`
          : '時間切れ・お宝をすべて守りきった',
      );
    }
  }

  finish(winner, reason) {
    this.phase = 'ended';
    this.winner = winner;
    this.reason = reason;
    this.pushEvent({
      type: 'end',
      winner,
      label: winner === 'cops' ? '警察陣営の勝利' : '泥棒陣営の勝利',
    });
  }
}
