/* DOROKEI — the PRO unlock (Build 8).

   5つのステージのうち「昼の街」だけが無料で、残り4つ（夜の街・海辺のリゾート・
   雪の街・2階建て博物館）は買い切りの PRO。StoreKit 2 の非消耗型1アイテム
   `jp.signlink.Dorokei.pro` を、iOS 側の StoreKitPlugin（AppDelegate.swift）で
   検証する。サーバーとは話さない。

   このファイルが置かれうる3つの状態:
     store       ネイティブのプラグインがある — 本物の価格・本物の購入
     unavailable プラグインの無いネイティブビルド — PRO は閉じたまま
     preview     Web プレビュー — 体験スイッチで PRO を開いて確認できる（課金なし）

   失敗は必ず短い理由（`[SK: …]`）を残し、PRO のシートがその理由を小さく表示する。
   JANKeN PoN と同じ作りなので、購入・復元・権利確認の挙動も揃っている。 */

export const PRODUCT_ID = 'jp.signlink.Dorokei.pro';
export const PLUGIN_NAME = 'StoreKit';
export const STORE_KEY = 'dorokei.pro.v1';
export const FALLBACK_PRICE = '¥300';

const MAX_REASON = 92;
let lastDiagnostic = '';
let forced = null; // ヘッドレス検証（?pro=1）のための体験スイッチ

export function diagnostic() {
  return lastDiagnostic;
}

function noteDiagnostic(text) {
  const value = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (!value) return '';
  const reason = /^SK:/.test(value) ? value : `SK: ${value}`;
  lastDiagnostic = `[${reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON - 1)}…` : reason}]`;
  return lastDiagnostic;
}

function clearDiagnostic() {
  lastDiagnostic = '';
}

function capacitor() {
  if (typeof window === 'undefined') return null;
  return window.Capacitor || null;
}

function store() {
  const cap = capacitor();
  const plugins = cap && cap.Plugins;
  const plugin = plugins && plugins[PLUGIN_NAME];
  if (!plugin || typeof plugin.purchase !== 'function') return null;
  return plugin;
}

function nativePlatform() {
  const cap = capacitor();
  if (!cap) return false;
  if (typeof cap.isNativePlatform === 'function') return Boolean(cap.isNativePlatform());
  return typeof cap.platform === 'string' && cap.platform !== 'web';
}

/** 'store' | 'unavailable' | 'preview' */
export function mode() {
  if (store()) return 'store';
  if (nativePlatform()) {
    noteDiagnostic('SK: no plugin');
    return 'unavailable';
  }
  return 'preview';
}

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function cachedEntitlement() {
  if (forced != null) return forced;
  const box = storage();
  if (!box) return false;
  try {
    const raw = box.getItem(STORE_KEY);
    if (!raw) return false;
    const saved = JSON.parse(raw);
    return Boolean(saved && saved.entitled === true && saved.productId === PRODUCT_ID);
  } catch {
    return false;
  }
}

export function remember(entitled) {
  const box = storage();
  if (!box) return;
  try {
    box.setItem(
      STORE_KEY,
      JSON.stringify({ entitled: Boolean(entitled), productId: PRODUCT_ID, savedAt: Date.now() }),
    );
  } catch {
    /* プライベートモードでも、この試合の間は PRO を使える */
  }
}

export function initialEntitlement() {
  return cachedEntitlement();
}

/** ヘッドレス検証用。true/false を渡すと、その値を権利として扱う（端末には保存しない） */
export function forceEntitled(value) {
  forced = value == null ? null : Boolean(value);
  return cachedEntitlement();
}

export function isForced() {
  return forced != null;
}

/** 価格（StoreKit の displayPrice。取れなければ null → 呼び側が ¥300 を出す） */
export async function loadPrice() {
  const plugin = store();
  if (!plugin) return null;
  try {
    const answer = await plugin.getProducts({ ids: [PRODUCT_ID] });
    const product = answer && Array.isArray(answer.products) ? answer.products[0] : null;
    if (!product) {
      noteDiagnostic((answer && answer.diag) || 'SK: empty');
      return null;
    }
    clearDiagnostic();
    return {
      id: product.id,
      price: product.displayPrice || FALLBACK_PRICE,
      name: product.displayName || '',
      description: product.description || '',
    };
  } catch (error) {
    noteDiagnostic((error && (error.message || error.code)) || 'SK: getProducts failed');
    return null;
  }
}

/** Apple ID が PRO を持っているかを聞く。null = 答えなし（持っていた値を保つ） */
export async function refresh() {
  if (forced != null) return forced;
  const plugin = store();
  if (!plugin) {
    if (nativePlatform()) noteDiagnostic('SK: no plugin');
    return null;
  }
  try {
    const answer = await plugin.entitlement({ id: PRODUCT_ID });
    const entitled = Boolean(answer && answer.entitled);
    remember(entitled);
    return entitled;
  } catch (error) {
    noteDiagnostic((error && (error.message || error.code)) || 'SK: entitlement failed');
    return null;
  }
}

export async function purchase() {
  if (forced != null) return { status: 'preview' };
  const plugin = store();
  if (!plugin) {
    noteDiagnostic('SK: no plugin');
    return { status: mode() === 'preview' ? 'preview' : 'unavailable' };
  }
  try {
    const answer = await plugin.purchase({ id: PRODUCT_ID });
    if (answer && answer.entitled === true) {
      clearDiagnostic();
      remember(true);
      return { status: 'success', transactionId: answer.transactionId || null };
    }
    const status = (answer && answer.status) || 'failed';
    if (status === 'cancelled') {
      clearDiagnostic();
      return { status };
    }
    if (answer && answer.diag) noteDiagnostic(answer.diag);
    else if (status === 'failed') noteDiagnostic('SK: purchase not finished');
    return { status };
  } catch (error) {
    const message = (error && (error.message || error.code)) || 'SK: purchase failed';
    noteDiagnostic(message);
    return { status: 'failed', error: String(message) };
  }
}

export async function restore() {
  if (forced != null) return { status: 'restored' };
  const plugin = store();
  if (!plugin) {
    noteDiagnostic('SK: no plugin');
    return { status: mode() === 'preview' ? 'preview' : 'unavailable' };
  }
  try {
    const answer = await plugin.restore({ id: PRODUCT_ID });
    const entitled = Boolean(answer && answer.entitled);
    remember(entitled);
    if (answer && answer.diag && !entitled) noteDiagnostic(answer.diag);
    return { status: entitled ? 'restored' : 'nothing' };
  } catch (error) {
    noteDiagnostic((error && (error.message || error.code)) || 'SK: restore failed');
    return { status: 'failed' };
  }
}
