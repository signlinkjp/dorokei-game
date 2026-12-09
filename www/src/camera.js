/**
 * Build 11 — ICE WOLF と 1 つのカメラ・1 つの操作感。
 *
 * トモアキさんの指示（12-04 16:26）：
 *   「カメラワークと映る角度と距離感、カメラワークの操作性とキャラの操作性は、
 *     ICEウルフと全く同じにしてください」
 *
 * なので、このファイルの数値はすべて『ICE WOLF』1.2.0 Build 44
 * （`work/ice-wolf-game/src/config.js` の CAMERA / CONTROLS）から
 * 一字一句そのまま写したもの。片方だけ調整すると 2 作品の操作感がずれるので、
 * 変えるときは ICE WOLF と一緒に変えること。
 *
 * 単位は m / 秒 / ラジアン。カメラは「キャラからカメラへの向き」camYaw を
 * プレイヤーが右ドラッグで持ち、移動はカメラ基準（画面の上＝画面の奥）。
 */

/**
 * Build 12 — キャラを小さくし、街を広く見せる調整（トモアキさん指示 12-09）。
 *
 * Build 11 の値は『ICE WOLF』1.2.0 Build 44 と同じだったが、キャラの背が
 * ICE WOLF の約1.5倍あり、街と歩道橋が窘屈に見えていた。
 * ここでは「カメラを少しだけ引く」ことで、画面に映る広さを ICE WOLF 相当に戻す。
 * 操作感（感度・可動域・遊び）は Build 11 のまま変えない。
 */

export const CAMERA = {
  /** キャラの胸からカメラまでの距離（Build 12: 13 → 14）。 */
  distance: 14,
  /** 壁際でもこれ以上は体に寄らない（寄る代わりに高い角度で壁を越す）。 */
  minDistance: 6.8,
  /** カメラの見下ろし角（ラジアン）。Build 12: 0.64 → 0.66（少し見下ろして街を見せる）。 */
  pitch: 0.66,
  pitchMin: 0.28,
  pitchMax: 0.95,
  /** 背中に壁があるとき、越して見られるようになるまで上げてよい角度。 */
  wallPitchMax: 1.16,
  /** カメラは会場の外壁からこれだけ内側まで。 */
  wallInset: 2.0,
  /** カメラが見る高さ（足元から）。Build 12: 0.85 → 0.9（小さくなった体の胸に合わせる）。 */
  lookHeight: 0.9,
  /** 右ドラッグの感度（CSS px あたりのラジアン）。 */
  orbitSensitivity: 0.0062,
  pitchSensitivity: 0.0042,
  /** 進む向きへカメラをどれだけ先行させるか。 */
  lead: 0.9,
  /** これだけカメラに触らなければ、走る背中へ自動で回り込む。 */
  autoAlignMs: 1300,
  autoAlignRate: 1.5,
  /** 追従の速さ（毎秒・指数）。 */
  followRate: 9,
  /** カメラと壁のあいだに残す余白。 */
  collisionPad: 0.42,
  /** 遮蔽判定に使う高さ（床から）。 */
  collisionHeight: 1.2,
  /** 見上げ／真上カメラ（牢屋・俯瞰）。 */
  topHeight: 25,
  topBehind: 8,
  /** カメラとキャラの間に入った高い建物の不透明度。 */
  occludedOpacity: 0.26,
  /** この距離まで高い建物に近づくとカメラが少し上がる。 */
  liftRange: 7,
  lift: 2.2,
};

/** 操作（右ドラッグの見回し＋左スティック）。 */
export const CONTROLS = {
  /** スティック半径のこの割合までは「指を置いただけ」＝動かない。 */
  deadZone: 0.16,
  /** ノブが中心から端まで動く距離（px）。 */
  stickRadius: 48,
  /** これ以上動いてからカメラの見回しとして扱う（px）。 */
  lookSlop: 3,
};

/** 画面を左右に分ける位置。左が移動、右が見回し（ICE WOLF と同じ 45%）。 */
export const MOVE_SIDE = 0.45;

/** 視野角は縦持ち／横持ちで 1 度だけ決める（ICE WOLF の resize と同じ）。 */
export const FOV = { portrait: 76, landscape: 72 };

/** 追従カメラが縦持ちのときだけ少し引く（ICE WOLF と同じ倍率）。 */
export const PORTRAIT_PULL = { distance: 1.2, minDistance: 1.12 };

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * スティックのノブ位置（中心からの px）を、遊びと立ち上がり付きの移動量にする。
 * 戻り値 x は右、y は下（画面座標）。len は遊びを含む生の倒し具合。
 */
export function stickToMove(dx, dy, radius = CONTROLS.stickRadius) {
  let x = dx / radius;
  let y = dy / radius;
  let len = Math.hypot(x, y);
  if (len > 1) {
    x /= len;
    y /= len;
    len = 1;
  }
  if (len < CONTROLS.deadZone) return { x: 0, y: 0, nx: x, ny: y, len };
  const mag = (len - CONTROLS.deadZone) / (1 - CONTROLS.deadZone);
  const ux = x / len;
  const uy = y / len;
  return { x: ux * Math.min(1, mag), y: uy * Math.min(1, mag), nx: x, ny: y, len };
}

/**
 * 画面の移動量（右が +x、下が +y）を、カメラ基準の世界方向へ回す。
 * 「画面の上」はいつでも画面の奥へ歩く。
 */
export function cameraRelativeMove(mx, my, camYaw) {
  const s = Math.sin(camYaw);
  const c = Math.cos(camYaw);
  return { x: s * my + c * mx, z: c * my - s * mx };
}

export { clamp };
