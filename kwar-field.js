'use strict';
/* =====================================================================
   KP WAR「基地フィールド」サーバー側モジュール（kwar-logic.js に足す形。logic の本体は、ほぼそのまま使います）
   ・養成所（KPで買う）を基地フィールドに置く → 時間ごとに兵が出る → 同じレベルどうしをドラッグで合体してレベルUP
   ・合体できるレベルの上限は、ゴールド（KPで買える）で上げる
   ・出陣：陸軍／空軍／海軍をえらんで、相手の基地へ。距離と部隊で到着までの秒数が決まり、着いたら戦闘（サーバーが決める）
   ・保存：P.st.field に入れておけば、logic の保存（takeDirty）でいっしょに GAS へ保存されます
   ・名前が「プレイヤー」のままの人を、GAS に聞いて直す（fillNames）
   ===================================================================== */
const FW = 6, FH = 8;                                   // フィールドの広さ（よこ6×たて8マス）
const BRS = ['army', 'air', 'navy'];
const CFG = {
  START_CAP: 5, MAX_CAP: 20,                            // 合体できるレベルの上限（さいしょ5／最大20）
  MAX_BARRACKS: 8, PRODUCE_MS: 12000, STORE_MAX: 20,    // 養成所の数の上限／兵が出る間隔／オフラインの間にためられる数
  BARRACKS_KP: { army: 200, air: 500, navy: 800 }, KP_STEP: 0.5,   // 養成所の値段（KP）。同じ部隊を買うたびに +50%
  SPEED: { army: 60, air: 120, navy: 40 }, MARCH_MIN_S: 3, MARCH_MAX_S: 90,   // 出陣の速さ（1秒に進むきょり）と、到着までの秒数の下限・上限
  CASUALTY: { win: 0.05, lose: 0.25 }                   // 戦闘のあと、出陣した部隊の兵が減る割合
};
const sp = (L) => Math.round(6 * Math.pow(2.2, L - 1));          // 兵1体の戦闘力（合体するたびに 2.2 倍）
const bp = (L) => Math.round(sp(L) * 1.5);                       // 養成所の戦闘力
const soldierLv = (bl) => Math.max(1, Math.ceil(bl / 2));        // 養成所Lvから、出てくる兵のLv
const capCost = (cap) => Math.round(500 * Math.pow(1.6, cap - CFG.START_CAP));   // 上限を1つ上げるゴールド
const kpPrice = (br, bought) => Math.round(CFG.BARRACKS_KP[br] * (1 + CFG.KP_STEP * bought));
const lvFromPower = (p) => (p <= 0 ? 1 : Math.max(1, Math.min(60, Math.round(Math.pow(p / 100, 1 / 1.15)))));   // logic の power()（100×Lv^1.15）に合わせる
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const int = (v, lo, hi, d) => { v = Math.floor(Number(v)); return Number.isFinite(v) ? clamp(v, lo, hi) : d; };
const err = (m) => ({ status: 'error', msg: m });
const JST = 9 * 3600000;
const dayId = (ms) => new Date(ms + JST).toISOString().slice(0, 10);
const allyLvOf = (exp) => Math.min(10, 1 + Math.floor(Math.sqrt((exp || 0) / 400)));

function createField(game, hooks) {
  hooks = hooks || {};
  const S = game._s, X = game.x || null, KW = game.KW;
  const now = () => (hooks.now ? hooks.now() : Date.now()), rnd = hooks.rnd || Math.random;
  const active = new Set();   // 出陣中の人
  const tried = new Map();    // 名前をGASに聞いた時刻

  // ---------- フィールドの状態 ----------
  const cellKey = (x, y) => x + ',' + y;
  function newId(f) { f.seq = (f.seq || 0) + 1; return 'i' + f.seq.toString(36); }
  function grid(f) { const g = new Map(); f.items.forEach((it) => g.set(cellKey(it.x, it.y), it)); return g; }
  function randFree(f) { const g = grid(f), l = []; for (let x = 0; x < FW; x++) for (let y = 0; y < FH; y++) if (!g.has(cellKey(x, y))) l.push([x, y]); return l.length ? l[Math.floor(rnd() * l.length)] : null; }
  function addItem(f, k, b, l, at) { const c = at || randFree(f); if (!c) return null; const it = { id: newId(f), k: k, b: b, l: l, x: c[0], y: c[1] }; if (k === 'b') it.n = 0; f.items.push(it); return it; }
  function migrate(P) {   // 前の仕組み（Lvで強化）から、はじめて基地フィールドに来た人
    const st = P.st, f = { v: 1, items: [], seq: 0, cap: { army: CFG.START_CAP, air: CFG.START_CAP, navy: CFG.START_CAP }, bought: { army: 0, air: 0, navy: 0 }, granted: { air: 0, navy: 0 }, busy: { army: 0, air: 0, navy: 0 }, marches: [], mr: [] };
    BRS.forEach((b) => {
      if (!(b === 'army' || (st.own && st.own[b]))) return;
      const old = int(st.lv && st.lv[b], 1, 60, 1), bl = clamp(1 + Math.floor((old - 1) / 4), 1, CFG.START_CAP);
      addItem(f, 'b', b, bl); for (let i = 0; i < 3; i++) addItem(f, 's', b, Math.max(1, soldierLv(bl) - 1));
      if (b !== 'army') f.granted[b] = 1;
    });
    return f;
  }
  function sanitize(f) {
    f.items = (Array.isArray(f.items) ? f.items : []).slice(0, FW * FH).map((it) => ({ id: String(it.id || '').slice(0, 8), k: it.k === 'b' ? 'b' : 's', b: BRS.indexOf(it.b) >= 0 ? it.b : 'army', l: int(it.l, 1, CFG.MAX_CAP, 1), x: int(it.x, 0, FW - 1, 0), y: int(it.y, 0, FH - 1, 0), n: it.k === 'b' ? int(it.n, 0, 9e15, 0) : undefined }));
    const seen = new Set(), keep = [];
    f.items.forEach((it) => { const k = cellKey(it.x, it.y); if (!it.id || seen.has(k)) { const c = randFree({ items: keep }); if (!c) return; it.x = c[0]; it.y = c[1]; if (!it.id) it.id = newId(f); } seen.add(cellKey(it.x, it.y)); keep.push(it); });
    f.items = keep; f.cap = f.cap || {}; f.bought = f.bought || {}; f.granted = f.granted || {}; f.busy = f.busy || {};
    BRS.forEach((b) => { f.cap[b] = int(f.cap[b], CFG.START_CAP, CFG.MAX_CAP, CFG.START_CAP); f.bought[b] = int(f.bought[b], 0, 999, 0); f.granted[b] = f.granted[b] ? 1 : 0; f.busy[b] = int(f.busy[b], 0, 9e15, 0); });
    f.marches = (Array.isArray(f.marches) ? f.marches : []).slice(0, 6).filter((m) => m && BRS.indexOf(m.b) >= 0).map((m) => ({ id: String(m.id || '').slice(0, 10), b: m.b, tp: String(m.tp || '').slice(0, 12), tn: String(m.tn || '').slice(0, 24), fx: Number(m.fx) || 0, fy: Number(m.fy) || 0, tx: Number(m.tx) || 0, ty: Number(m.ty) || 0, s: int(m.s, 0, 9e15, 0), a: int(m.a, 0, 9e15, 0), bk: int(m.bk, 0, 9e15, 0), st: m.st === 'back' ? 'back' : 'go' }));
    f.mr = (Array.isArray(f.mr) ? f.mr : []).slice(0, 5);
    f.seq = int(f.seq, 0, 9e9, f.items.length);
  }
  function ensure(P) {
    if (!P.st.field || P.st.field.v !== 1) P.st.field = migrate(P); else sanitize(P.st.field);
    const f = P.st.field;
    BRS.forEach((b) => { if (b !== 'army' && P.st.own[b] && !f.granted[b] && !f.items.some((it) => it.k === 'b' && it.b === b)) { addItem(f, 'b', b, 1); f.granted[b] = 1; } });   // ステージクリア等で解放された部隊は、最初の養成所をタダでもらえる
    if (!f.items.some((it) => it.k === 'b' && it.b === 'army') && f.items.length < FW * FH) addItem(f, 'b', 'army', 1);
    if (f.marches.length) active.add(P);
    return f;
  }

  // ---------- 戦闘力・部隊のレベル ----------
  function branchPower(P, b) { let p = 0; P.st.field.items.forEach((it) => { if (it.b === b) p += it.k === 's' ? sp(it.l) : bp(it.l); }); return p; }
  function soldiers(P, b) { return P.st.field.items.filter((it) => it.k === 's' && it.b === b); }
  function recalc(P) {   // logic の power()・出撃(ステージ)が使う st.lv / st.own を、フィールドから決めなおす
    const f = P.st.field, st = P.st;
    BRS.forEach((b) => { const has = f.items.some((it) => it.b === b && it.k === 'b'); if (has) st.own[b] = 1; st.lv[b] = lvFromPower(branchPower(P, b)); });
  }
  function before(key) { const P = S.players.get(key); if (!P) return; ensure(P); tickProd(P, now()); recalc(P); }

  // ---------- 養成所のはたらき ----------
  function tickProd(P, t) {
    const f = P.st.field; let changed = false;
    f.items.forEach((b) => {
      if (b.k !== 'b') return;
      if (!b.n) { b.n = t + CFG.PRODUCE_MS; changed = true; return; }
      let guard = 0;
      while (b.n <= t && guard++ < CFG.STORE_MAX) {
        const c = randFree(f); if (!c) { b.n = t + 2000; break; }
        addItem(f, 's', b.b, Math.min(f.cap[b.b], soldierLv(b.l)), c); b.n += CFG.PRODUCE_MS; changed = true;
      }
      if (b.n <= t) { b.n = t + CFG.PRODUCE_MS; changed = true; }
    });
    return changed;
  }

  // ---------- 画面に返す ----------
  function view(P) {
    const f = ensure(P), t = now(), pw = { army: branchPower(P, 'army'), air: branchPower(P, 'air'), navy: branchPower(P, 'navy') };
    const busy = {}; BRS.forEach((b) => { busy[b] = Math.max(0, Math.ceil((f.busy[b] - t) / 1000)); });
    return { now: t, w: FW, h: FH, items: f.items, cap: f.cap, capCost: { army: capCost(f.cap.army), air: capCost(f.cap.air), navy: capCost(f.cap.navy) }, maxCap: CFG.MAX_CAP,
      price: { army: kpPrice('army', f.bought.army), air: kpPrice('air', f.bought.air), navy: kpPrice('navy', f.bought.navy) }, barracks: f.items.filter((i) => i.k === 'b').length, maxBarracks: CFG.MAX_BARRACKS,
      produceMs: CFG.PRODUCE_MS, spd: CFG.SPEED, pw: pw, busy: busy, marches: f.marches.filter((m) => m.bk > t), results: f.mr, sp: Array.from({ length: CFG.MAX_CAP }, (_, i) => sp(i + 1)) };
  }
  async function stOf(P) {   // 保存の印をつけて、画面用の状態を返す
    if (X) { X.markP(P); return game.view(P); }
    const r = await game.handle(P.key, 'kwLoad', {}); return r.st;   // logic に書き出し口がない時は、kwLoad を通して保存の印をつける
  }
  async function out(P, extra) { recalc(P); const o = { status: 'success', st: await stOf(P), field: view(P) }; if (extra) for (const k in extra) o[k] = extra[k]; return o; }

  // ---------- 合体・移動 ----------
  function canMerge(f, a, b) { return a !== b && a.k === b.k && a.b === b.b && a.l === b.l && a.l < f.cap[a.b]; }
  function moveItem(f, it, x, y) {
    const g = grid(f), o = g.get(cellKey(x, y));
    if (!o) { it.x = x; it.y = y; return 'move'; }
    if (canMerge(f, it, o)) { o.l++; if (o.k === 'b') o.n = Math.min(o.n || 0, now() + CFG.PRODUCE_MS); f.items = f.items.filter((i) => i !== it); return 'merge'; }
    const ox = o.x, oy = o.y; o.x = it.x; o.y = it.y; it.x = ox; it.y = oy; return 'swap';
  }

  // ---------- 受け付け口 ----------
  async function handle(key, a, p) {
    p = p || {};
    const P = S.players.get(key); if (!P) return err('ログインしてください');
    const f = ensure(P), t = now(), st = P.st;
    tickProd(P, t); recalc(P);
    if (a === 'kwFieldSync') return out(P);
    if (a === 'kwMarchAck') { f.mr = f.mr.filter((r) => r.id !== String(p.id || '')); return out(P); }
    if (a === 'kwFieldMove') {
      const it = f.items.find((i) => i.id === String(p.id || '')); const x = Math.floor(Number(p.x)), y = Math.floor(Number(p.y));
      if (!it) return err('その兵（養成所）が見つかりません'); if (!(x >= 0 && x < FW && y >= 0 && y < FH)) return err('そこには置けません');
      if (x === it.x && y === it.y) return out(P);
      const g = grid(f), o = g.get(cellKey(x, y));
      if (o && o.k === it.k && o.b === it.b && o.l === it.l && !canMerge(f, it, o)) return err('合体できるレベルの上限です（上限を上げるには、ゴールドで「上限解放」）');
      const how = moveItem(f, it, x, y);
      return out(P, { how: how });
    }
    if (a === 'kwFieldSell') {
      const it = f.items.find((i) => i.id === String(p.id || '') && i.k === 's'); if (!it) return err('売れる兵が見つかりません');
      const g = Math.max(1, Math.round(sp(it.l) / 4)); f.items = f.items.filter((i) => i !== it); st.gold += g;
      return out(P, { sold: g });
    }
    if (a === 'kwFieldBuy') {
      const b = BRS.indexOf(p.branch) >= 0 ? p.branch : ''; if (!b) return err('部隊が正しくありません');
      if (f.items.filter((i) => i.k === 'b').length >= CFG.MAX_BARRACKS) return err('養成所は ' + CFG.MAX_BARRACKS + ' こまでです（合体して、レベルを上げましょう）');
      if (!randFree(f)) return err('フィールドがいっぱいです。兵を合体したり売ったりして、空きをつくってください');
      const price = kpPrice(b, f.bought[b]);
      const r = await hooks.kp(key, -price); if (!r || !r.ok) return err((r && r.msg) || 'KPが足りません');
      P.kp = r.point; f.bought[b]++; st.own[b] = 1;
      const it = addItem(f, 'b', b, 1, null); if (it) it.n = now() + CFG.PRODUCE_MS;
      return out(P, { bought: b });
    }
    if (a === 'kwFieldCap') {
      const b = BRS.indexOf(p.branch) >= 0 ? p.branch : ''; if (!b) return err('部隊が正しくありません');
      if (f.cap[b] >= CFG.MAX_CAP) return err('これ以上は上げられません（最大 Lv' + CFG.MAX_CAP + '）');
      const c = capCost(f.cap[b]); if (st.gold < c) return err('ゴールドが足りません（必要：' + c + '）');
      st.gold -= c; f.cap[b]++;
      return out(P, { cap: b });
    }
    if (a === 'kwMarch') return march(P, p, t);
    return err('不明な操作です');
  }

  // ---------- 出陣（行き＝到着までの時間・帰り＝同じ時間） ----------
  function bonusOf(P) { const A = P.st.ally ? S.allies.get(P.st.ally.id) : null; return A ? (allyLvOf(A.exp) - 1) * 0.02 : 0; }
  async function march(P, p, t) {
    const f = P.st.field, st = P.st, b = BRS.indexOf(p.branch) >= 0 ? p.branch : '', pid = String(p.pid || '');
    if (!b) return err('出陣する部隊をえらんでください');
    if (branchPower(P, b) <= 0 || !soldiers(P, b).length) return err('その部隊の兵がいません（養成所で兵を出しましょう）');
    if (f.busy[b] > t) return err('その部隊は出陣中です（あと ' + Math.ceil((f.busy[b] - t) / 1000) + ' 秒で帰ってきます）');
    if (f.marches.length >= 3) return err('同時に出陣できるのは3部隊までです');
    if (!st.base) return err('基地の場所が決まっていません');
    const today = dayId(t); if (!st.raids || st.raids.d !== today) st.raids = { d: today, n: 0 };
    if (st.raids.n >= KW.RAID_MAX) return err('今日の出陣は使いきりました（毎日0時に回復）');
    let tx, ty, name, camp = null, T = null;
    if (/^n\d+$/.test(pid)) {
      camp = S.npcs.find((c) => c.id === pid); if (!camp) return err('その相手はいません');
      if (camp.until > t) return err('この野営地は、いま立てなおし中です'); tx = camp.x; ty = camp.y; name = camp.name;
    } else {
      T = S.byPid.get(pid); if (!T || T === P || !T.st.base) return err('その基地は見つかりません');
      if (st.ally && T.st.ally && T.st.ally.id === st.ally.id) return err('同盟の仲間は攻撃できません');
      if (T.st.shield > t) return err('相手の基地は、シールド中です');
      if ((st.hit[pid] || 0) + KW.RAID_CD_MS > t) return err('同じ相手には、しばらく攻撃できません');
      ensure(T); recalc(T); const my = Math.max(1, branchPower(P, b) + st.stage * 15), df = totalPower(T);
      if (df < my * 0.3) return err('戦闘力の差が大きすぎます（弱い相手は攻撃できません）');
      tx = T.st.base.x; ty = T.st.base.y; name = T.name;
    }
    const dist = Math.hypot(st.base.x - tx, st.base.y - ty), dur = clamp(Math.round(dist / CFG.SPEED[b]), CFG.MARCH_MIN_S, CFG.MARCH_MAX_S);
    const m = { id: 'm' + t.toString(36) + Math.floor(rnd() * 99), b: b, tp: pid, tn: name, fx: st.base.x, fy: st.base.y, tx: tx, ty: ty, s: t, a: t + dur * 1000, bk: t + dur * 2000, st: 'go' };
    f.marches.push(m); f.busy[b] = m.bk; st.raids.n++; if (T) st.hit[pid] = t; active.add(P);
    return out(P, { march: m, secs: dur });
  }
  function totalPower(T) { let p = 0; BRS.forEach((b) => { p += branchPower(T, b); }); return p + T.st.stage * 40; }
  function casualties(P, b, pct) {   // 出陣した部隊の兵が、ひくいレベルから順に減る
    const list = soldiers(P, b).sort((x, y) => x.l - y.l), n = Math.floor(list.length * pct); const gone = list.slice(0, n);
    P.st.field.items = P.st.field.items.filter((i) => gone.indexOf(i) < 0); return n;
  }
  async function resolve(P, m, t) {
    const f = P.st.field, st = P.st; m.st = 'back';
    const camp = /^n\d+$/.test(m.tp) ? S.npcs.find((c) => c.id === m.tp) : null, T = camp ? null : S.byPid.get(m.tp);
    if (!camp && !T) return;
    if (T) { ensure(T); recalc(T); }
    const A = Math.max(1, (branchPower(P, m.b) + st.stage * 15) * (1 + bonusOf(P))), D = Math.max(1, camp ? camp.power : totalPower(T) * (1 + bonusOf(T)) * 1.1);
    const prob = (A * A) / (A * A + D * D), win = rnd() < prob; let loot = 0, pts = 0;
    if (win) {
      if (camp) { loot = 60 + Math.floor(camp.power / 5); camp.until = t + KW.NPC_REBUILD_MS; }
      else { loot = Math.min(T.st.gold, clamp(Math.floor(T.st.gold * 0.05), 20, 2500)); T.st.gold -= loot; T.st.shield = t + KW.SHIELD_MS; }
      st.gold += loot;
    }
    const lost = casualties(P, m.b, win ? CFG.CASUALTY.win : CFG.CASUALTY.lose);
    const log = (Q, k, s) => { Q.st.log.unshift({ t: t, k: k, s: String(s).slice(0, 90) }); Q.st.log = Q.st.log.slice(0, 20); };
    log(P, 'atk', (win ? '勝利！ ' : '敗北… ') + m.tn + (loot ? ' 💰+' + loot : ''));
    if (T) {
      log(T, 'def', win ? P.name + ' に攻め込まれ 💰' + loot + ' うばわれた' : P.name + ' の攻撃を撃退した！');
      if (X && st.ally && T.st.ally) pts = X.addWarPts(S.allies.get(st.ally.id), T.st.ally.id, win, D, P.name, T.name, t) || 0;
      recalc(T); const stT = await stOf(T);
      if (hooks.push) hooks.push(T.key, { t: 'st', st: stT, m: win ? '⚠️ ' + P.name + ' に攻め込まれました（💰-' + loot + '）' : '🛡️ ' + P.name + ' の攻撃を撃退しました！' });
    }
    const res = { id: m.id, b: m.b, win: win, loot: loot, pts: pts, prob: Math.round(prob * 100), my: Math.round(A), foe: Math.round(D), name: m.tn, npc: !!camp, lost: lost };
    f.mr.unshift(res); f.mr = f.mr.slice(0, 5);
    recalc(P);
    if (hooks.push) hooks.push(P.key, { t: 'march', res: res, st: await stOf(P), field: view(P) });
  }
  function tick() {   // 0.5秒ごとに呼ぶ：到着した出陣を戦闘にして、帰ってきた部隊を片づける
    const t = now();
    active.forEach((P) => {
      const f = P.st.field; if (!f) { active.delete(P); return; }
      f.marches.forEach((m) => { if (m.st === 'go' && m.a <= t) resolve(P, m, t).catch((e) => console.error('[march]', e && e.message)); });
      const n = f.marches.length; f.marches = f.marches.filter((m) => m.bk > t || m.st === 'go');
      if (!f.marches.length) active.delete(P);
      if (n !== f.marches.length && X) X.markP(P);
    });
  }

  // ---------- 初期化・名前 ----------
  function restore(rows) {   // logic の fix() が捨ててしまう field を、保存データから戻す（kwar-logic.js を書きかえない場合）
    (rows || []).forEach((r) => { try { const j = JSON.parse(String(r.j || '{}')), P = S.players.get(String(r.k)); if (P && j.field && j.field.v === 1) P.st.field = j.field; } catch (e) {} });
  }
  function init() { S.players.forEach((P) => { ensure(P); recalc(P); }); return S.players.size; }
  function needNames() { const l = []; S.players.forEach((P) => { if ((!P.st.nm || P.name === 'プレイヤー' || P.st.nm === 'プレイヤー') && !(tried.get(P.key) > now() - 3600000)) l.push(P.key); }); return l; }
  async function fillNames(identity, gapMs) {   // 名前が読み込まれていない人を、GASに聞いて直す（1人ずつ、ゆっくり）
    const keys = needNames(); let n = 0;
    for (const key of keys) {
      const P = S.players.get(key); if (!P) continue; tried.set(key, now());
      let info = null; try { info = await identity(key); } catch (e) {}
      const nm = info && !info.error && info.name ? String(info.name).split(' Before:')[0].trim().slice(0, 24) : '';
      if (nm) {
        P.name = nm; P.st.nm = nm; n++;
        const A = P.st.ally ? S.allies.get(P.st.ally.id) : null; if (A) { const m = A.mem.find((x) => x.k === key); if (m) { m.n = nm; if (X) X.markA(A); } }
        if (X) X.markP(P);
      }
      await new Promise((r) => setTimeout(r, gapMs == null ? 400 : gapMs));
    }
    return n;
  }
  return { handle: handle, before: before, view: view, ensure: ensure, tick: tick, init: init, restore: restore, fillNames: fillNames, needNames: needNames, CFG: CFG, _: { sp: sp, bp: bp, capCost: capCost, kpPrice: kpPrice, branchPower: branchPower, lvFromPower: lvFromPower, active: active } };
}
module.exports = { createField: createField, CFG: CFG, sp: sp, bp: bp, capCost: capCost, kpPrice: kpPrice, FW: FW, FH: FH };
