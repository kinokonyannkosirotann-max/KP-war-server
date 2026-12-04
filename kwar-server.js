'use strict';
/* =====================================================================
   KP WAR 専用の Node サーバー（銃ゲーのサーバーとは別に、Render で動かします）
   ・ライブラリは入れなくて OK（Node 18 以上だけで動きます）
   ・ゲームの計算はぜんぶここ（メモリ）でするので、ボタンを押したらすぐ返事が返ります
   ・GAS には「20秒ごとにまとめて保存」と「KP の増減」だけをお願いします
   ・環境変数（Render の Environment に入れる）：
       GAS_URL    … GAS のウェブアプリの URL（銃ゲーのサーバーと同じもの）
       KW_SECRET  … GAS の FX38_SECRET と同じ合言葉
       ALLOW_LOCAL … 'true' にすると、自分のパソコン（localhost）からのテストも通す
   ★ver.2 の追加：基地フィールド・養成所・合体（kwar-field.js）／出陣の移動時間／名前が「プレイヤー」のままの人の自動修復
   ===================================================================== */
const http = require('http');
const crypto = require('crypto');
const { createGame } = require('./kwar-logic');
const { createField } = require('./kwar-field');

const PORT = process.env.PORT || 3100;
const GAS_URL = process.env.GAS_URL || '';
const SECRET = process.env.KW_SECRET || '';
const ORIGIN_RE = /^https:\/\/([a-z0-9-]+\.)?point0\.pages\.dev$/;          // このサイトからの通信だけ受け付ける（銃ゲーと同じ）
const LOCAL_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const originOk = (o) => typeof o === 'string' && (ORIGIN_RE.test(o) || (process.env.ALLOW_LOCAL === 'true' && LOCAL_RE.test(o)));
const FLUSH_MS = 20000;            // GAS へまとめて保存する間隔
const SESSION_MS = 24 * 3600000;   // ログインの有効時間
const RATE = { cap: 30, perSec: 12 };   // 1人が1秒に送れる回数（連打・荒らしよけ）

let ready = false;
const sessions = new Map();   // sk → { key, at }
const streams = new Map();    // key → Set(res)   （サーバーからの「お知らせ」用の接続）
const buckets = new Map();    // key → { t, at }
const idCache = new Map();    // key → { info, at }

async function gas(obj) {
  if (!GAS_URL) return null;
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 20000);
  try {
    const r = await fetch(GAS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ secret: SECRET }, obj)), redirect: 'follow', signal: ac.signal });
    return await r.json();
  } catch (e) { console.error('[GAS]', e && e.message); return null; }
  finally { clearTimeout(tm); }
}

const hooks = {
  push: (key, ev) => { const set = streams.get(key); if (!set) return; const line = 'event: kw\ndata: ' + JSON.stringify(ev) + '\n\n'; set.forEach((res) => { try { res.write(line); } catch (e) {} }); },
  kp: async (key, delta) => {   // KP の増減は、かならず GAS（本物の KP）を通す。足りない時は GAS が断る
    for (let n = 0; n < (delta > 0 ? 3 : 1); n++) {
      const j = await gas({ action: 'kwsKp', id: key, delta: delta });
      if (j && j.status === 'success') return { ok: true, point: Number(j.point) || 0 };
      if (j && j.status === 'error') return { ok: false, msg: j.msg || 'KPの処理に失敗しました' };
      if (delta <= 0) break;
      await new Promise((r) => setTimeout(r, 15000));   // 増やす時は、つながらなくても、15秒おいて、あと2回やりなおす
    }
    return { ok: false, msg: 'KPの通信に失敗しました。もう一度ためしてください' };
  }
};
const game = createGame(hooks);
const fld = createField(game, hooks);   // ★基地フィールド・養成所・出陣

async function identity(key) {   // 登録されているか・BANされていないか・名前・いまの KP を GAS に聞く
  const c = idCache.get(key);
  if (c && Date.now() - c.at < 20000) return c.info;
  const j = await gas({ action: 'kwsKp', id: key, delta: 0 });
  if (!j || j.status !== 'success') return { error: (j && j.msg) || 'GAS につながりません' };
  const info = { name: String(j.name || '').split(' Before:')[0].trim(), point: Number(j.point) || 0, banned: !!j.banned };   // 名前変更から3日間の「新名 Before:旧名」は、新名だけにする
  idCache.set(key, { info: info, at: Date.now() });
  return info;
}

let flushing = false;
async function flush() {
  if (flushing || !ready) return;
  flushing = true;
  try {
    const b = game.takeDirty();
    if (!b.players.length && !b.allies.length && !b.delAllies.length && !b.war.length && !b.prune) return;
    for (let i = 0; i < b.players.length; i += 150) {   // 1回に送る量を小さく分けて、GAS が重くならないように
      const part = { players: b.players.slice(i, i + 150), allies: i === 0 ? b.allies : [], delAllies: i === 0 ? b.delAllies : [], war: i === 0 ? b.war : [], prune: i === 0 ? b.prune : '' };
      const j = await gas(Object.assign({ action: 'kwsSave' }, part));
      if (!j || j.status !== 'success') { game.redirty(part); console.error('[保存失敗]', j && j.msg); break; }
    }
    if (!b.players.length) {
      const j = await gas({ action: 'kwsSave', players: [], allies: b.allies, delAllies: b.delAllies, war: b.war, prune: b.prune });
      if (!j || j.status !== 'success') game.redirty({ players: [], allies: b.allies, delAllies: b.delAllies, war: b.war });
    }
  } catch (e) { console.error('[flush]', e && e.message); }
  finally { flushing = false; }
}

async function boot() {   // 起動：GAS から、いままでのデータを読み込む（読めるまで、5秒ごとにやりなおす）
  for (;;) {
    const j = await gas({ action: 'kwsLoad' });
    if (j && j.status === 'success') {
      game.load(j); fld.restore(j.players); const n = fld.init(); ready = true;
      console.log('[起動] 読み込み完了：プレイヤー ' + (j.players || []).length + ' ／ 同盟 ' + (j.allies || []).length + ' ／ 基地フィールド ' + n);
      nameLoop();   // 名前が「プレイヤー」のままの人を、うらで直す
      return;
    }
    console.error('[起動] GAS から読めません。5秒後にやりなおします（' + ((j && j.msg) || '通信エラー') + '）');
    await new Promise((r) => setTimeout(r, 5000));
  }
}
let naming = false;
async function nameLoop() {   // 名前を GAS に聞いて直す（1人ずつ、0.4秒おき。直ったら、そのまま保存される）
  if (naming || !ready) return;
  naming = true;
  try { const n = await fld.fillNames(identity, 400); if (n) console.log('[名前] ' + n + ' 人の名前を直しました'); }
  catch (e) { console.error('[名前]', e && e.message); }
  finally { naming = false; }
}

function cors(req, res) {
  const o = req.headers.origin;
  if (originOk(o)) { res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS'); }
}
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };
function rateOk(key) {
  const now = Date.now(), b = buckets.get(key) || { t: RATE.cap, at: now };
  b.t = Math.min(RATE.cap, b.t + (now - b.at) / 1000 * RATE.perSec); b.at = now;
  buckets.set(key, b);
  if (b.t < 1) return false; b.t -= 1; return true;
}
const BLOCKED = { kwRaid: 1, kwUpgrade: 1 };   // 前の「その場で攻撃」「ゴールドで強化」は、使えなくした（出陣・基地フィールドに変わったため）

async function route(key, action, p) {   // 基地フィールド・出陣は kwar-field.js、そのほかは今まで通り logic
  if (BLOCKED[action]) return { status: 'error', msg: 'この操作は使えなくなりました（攻撃はマップから「出陣」、強化は「基地」のフィールドで行います）' };
  if (/^kw(Field|March)/.test(action)) return fld.handle(key, action, p);
  fld.before(key);   // 養成所の生産・部隊のレベルを、いまの状態に合わせてから処理する
  const r = await game.handle(key, action, p);
  if (action === 'kwLoad' && r && r.status === 'success') { const P = game._s.players.get(key); if (P) r.field = fld.view(P); }
  return r;
}

const server = http.createServer((req, res) => {
  cors(req, res);
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (url.pathname === '/health') return json(res, 200, { ok: true, ready: ready });

  if (url.pathname === '/events' && req.method === 'GET') {   // サーバーからのお知らせ（攻撃された・支援が届いた・出陣が着いた など）
    if (!originOk(req.headers.origin) && req.headers.origin) return json(res, 403, { status: 'error' });
    const s = sessions.get(url.searchParams.get('sk') || '');
    if (!s || Date.now() - s.at > SESSION_MS) return json(res, 401, { status: 'error', msg: 'session' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    if (!streams.has(s.key)) streams.set(s.key, new Set());
    streams.get(s.key).add(res);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) {} }, 25000);
    req.on('close', () => { clearInterval(ping); const set = streams.get(s.key); if (set) { set.delete(res); if (!set.size) streams.delete(s.key); } });
    return;
  }

  if (url.pathname === '/api' && req.method === 'POST') {
    if (!originOk(req.headers.origin)) return json(res, 403, { status: 'error', msg: '許可されていないサイトです' });
    let body = '', big = false;
    req.on('data', (c) => { body += c; if (body.length > 8192) { big = true; req.destroy(); } });
    req.on('end', async () => {
      if (big) return;
      let p; try { p = JSON.parse(body); } catch (e) { return json(res, 400, { status: 'error', msg: '形が正しくありません' }); }
      if (!p || typeof p.action !== 'string' || !/^kw[A-Za-z]{2,20}$/.test(p.action)) return json(res, 400, { status: 'error', msg: '不明な操作です' });
      if (!ready) return json(res, 200, { status: 'error', msg: 'サーバーを起動中です。数秒たってから、もう一度どうぞ' });
      try {
        if (p.action === 'kwLoad' && !p.sk) {   // ログイン：ID を確かめて、合言葉（sk）を渡す。以後は sk だけで通信する（IDは送らない）
          const id = String(p.id || '').trim().toLowerCase();
          if (id.length < 8 || id.length > 80) return json(res, 200, { status: 'error', msg: 'アカウント情報がありません' });
          const info = await identity(id);
          if (info.error) return json(res, 200, { status: 'error', msg: info.error });
          if (!info.name) return json(res, 200, { status: 'error', msg: '登録されていないアカウントです（先にトップ画面で登録してください）' });
          if (info.banned) return json(res, 200, { status: 'error', msg: 'このアカウントは利用できません' });
          const P = game.login(id, info.name, info.point);
          fld.ensure(P);
          const sk = crypto.randomBytes(18).toString('base64url');
          sessions.set(sk, { key: id, at: Date.now() });
          if (sessions.size > 5000) { const old = [...sessions.entries()].filter((e) => Date.now() - e[1].at > SESSION_MS); old.forEach((e) => sessions.delete(e[0])); }
          const r = await route(id, 'kwLoad', {}); r.sk = sk;
          return json(res, 200, r);
        }
        const s = sessions.get(String(p.sk || ''));
        if (!s || Date.now() - s.at > SESSION_MS) return json(res, 200, { status: 'error', msg: 'session' });
        if (!rateOk(s.key)) return json(res, 200, { status: 'error', msg: '操作が速すぎます。少しゆっくりどうぞ' });
        const r = await route(s.key, p.action, p);
        return json(res, 200, r);
      } catch (e) { console.error('[api]', p.action, e && e.message); return json(res, 200, { status: 'error', msg: 'サーバーでエラーが出ました' }); }
    });
    return;
  }
  json(res, 404, { status: 'error' });
});

setInterval(flush, FLUSH_MS);
setInterval(() => { if (ready) fld.tick(); }, 500);                // ★出陣が着いたか、0.5秒ごとに見る
setInterval(nameLoop, 10 * 60000);                                 // 新しく名前が抜けた人がいても、10分ごとに直す
setInterval(() => { const n = Date.now(); buckets.forEach((b, k) => { if (n - b.at > 60000) buckets.delete(k); }); idCache.forEach((c, k) => { if (n - c.at > 60000) idCache.delete(k); }); }, 60000);
async function shutdown() { console.log('[終了] 保存しています…'); try { await Promise.race([flush(), new Promise((r) => setTimeout(r, 8000))]); } finally { process.exit(0); } }
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
process.on('uncaughtException', (e) => console.error('[想定外のエラー]', e && e.message));
process.on('unhandledRejection', (e) => console.error('[想定外のエラー]', e && e.message ? e.message : e));

if (require.main === module) { server.listen(PORT, () => console.log('KP WAR サーバー 起動：ポート ' + PORT)); boot(); }
module.exports = { server: server, boot: boot, flush: flush, game: game, fld: fld };
