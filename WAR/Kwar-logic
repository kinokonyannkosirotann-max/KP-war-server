'use strict';
/* =====================================================================
   KP WAR ゲームの中身（サーバー側）
   ・画面も通信も持たない「計算だけ」の部分です（テストもここだけでできます）
   ・数字（強さ・値段・回数）は、いちばん上の KW と SHOP を書きかえるだけで調整できます
   ・★画面 war.js の CFG と、同じ式になっています（stageLen・upCost・goldOf・firstKp・power）
   ===================================================================== */
const KW = {
  ENERGY_MAX: 10, ENERGY_REGEN_MS: 360000, MAX_LV: 60, MAX_STAGE: 300,
  ALLY_COST: 3000, ALLY_MAX_MEM: 30, WAR_ATK: 3,
  WAR_REWARD: { win: 300, draw: 150, lose: 80 },
  AUTO_UNLOCK: { air: 15, navy: 30 },
  BRANCHES: ['army', 'air', 'navy'],
  WORLD: 2400,            // マップの広さ（正方形）
  ZONE_R: 220,            // 同盟の「枠」（円）の半径
  MIN_GAP: 26,            // 基地どうしの最小のきょり
  RELOC_CD_MS: 60000,     // ランダム転移の間隔
  RAID_MAX: 8, RAID_CD_MS: 300000, SHIELD_MS: 180000,   // 1日の攻撃回数／同じ相手への間隔／攻撃されたあとのシールド
  SUP_MAX: 5, SUP_AMTS: [500, 2000, 5000],              // 1日の支援回数／支援できる量
  NPC_N: 24, NPC_REBUILD_MS: 120000                     // 野営地の数／やられたあと立てなおす時間
};
const SHOP = {
  energy:  { name: '⚡ エナジー全回復',          kp: 100,   type: 'energy', desc: 'エナジーが満タンになります' },
  gold_s:  { name: '💰 ゴールド 1,000',          kp: 150,   type: 'gold',   amt: 1000,  desc: '部隊の強化に使えます' },
  gold_m:  { name: '💰 ゴールド 5,500',          kp: 600,   type: 'gold',   amt: 5500,  desc: 'おトクなまとめ買い' },
  gold_l:  { name: '💰 ゴールド 30,000',         kp: 3000,  type: 'gold',   amt: 30000, desc: 'いちばんおトク' },
  start50: { name: '🪖 開始兵 +50（次の出撃）',   kp: 200,   type: 'boost',  key: 'start', desc: '次に出撃する時、最初の兵が50人ふえる（最大5個）' },
  gold2:   { name: '✨ ゴールド2倍（次のクリア）', kp: 300,   type: 'boost',  key: 'gold2', desc: '次にクリアした時、ゴールドが2倍（最大5個）' },
  air:     { name: '✈️ 空軍を解放',              kp: 5000,  type: 'unlock', br: 'air',   desc: 'ステージ15のクリアでも無料で解放されます' },
  navy:    { name: '🚢 海軍を解放',              kp: 12000, type: 'unlock', br: 'navy',  desc: 'ステージ30のクリアでも無料で解放されます' }
};
const stageLen = (S) => Math.round(34 + Math.min(S, 60) * 0.4);
const upCost = (lv) => Math.round(40 * Math.pow(1.22, lv - 1));
const goldOf = (S) => 40 + 12 * S;
const firstKp = (S) => Math.min(200, 10 + 2 * S);
const JST = 9 * 3600000;
const roundId = (ms) => new Date(ms + JST).toISOString().slice(0, 10);
const roundEnd = (ms) => { const j = new Date(ms + JST); return Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate() + 1) - JST; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const err = (m) => ({ status: 'error', msg: m });
function hash(s) { let h = 2166136261; s = String(s); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function seeded(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---- セーブデータをきれいにする（GAS の kwFix_ と同じ形。基地・攻撃などの項目を足してあります）----
function fix(st) {
  st = (st && typeof st === 'object') ? st : {};
  const n = (v, lo, hi, d) => { v = Math.floor(Number(v)); return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
  const o = {
    v: 1, pid: String(st.pid || '').replace(/[^a-z0-9]/g, '').slice(0, 12), nm: String(st.nm || '').slice(0, 24),
    gold: n(st.gold, 0, 1e12, 100), stage: n(st.stage, 0, KW.MAX_STAGE, 0),
    energy: n(st.energy, 0, KW.ENERGY_MAX, KW.ENERGY_MAX), eAt: n(st.eAt, 0, 9e15, Date.now()),
    lv: {}, own: {}, boost: { start: 0, gold2: 0 }, ally: null, run: null, claimed: String(st.claimed || ''),
    base: null, bAt: n(st.bAt, 0, 9e15, 0), raids: { d: '', n: 0 }, sup: { d: '', n: 0 }, shield: n(st.shield, 0, 9e15, 0), hit: {}, log: []
  };
  KW.BRANCHES.forEach((b) => { o.lv[b] = n(st.lv && st.lv[b], 1, KW.MAX_LV, 1); o.own[b] = (b === 'army' || (st.own && st.own[b])) ? 1 : 0; });
  o.boost.start = n(st.boost && st.boost.start, 0, 5, 0); o.boost.gold2 = n(st.boost && st.boost.gold2, 0, 5, 0);
  if (st.ally && st.ally.id) o.ally = { id: String(st.ally.id).slice(0, 12), name: String(st.ally.name || '').slice(0, 12), tag: String(st.ally.tag || '').slice(0, 4) };
  if (st.run && st.run.tk) o.run = { tk: String(st.run.tk).slice(0, 12), s: n(st.run.s, 1, KW.MAX_STAGE, 1), b: String(st.run.b || 'army'), t: n(st.run.t, 0, 9e15, 0), sp: st.run.sp ? 50 : 0, g2: st.run.g2 ? 1 : 0 };
  if (st.base && isFinite(Number(st.base.x)) && isFinite(Number(st.base.y))) o.base = { x: clamp(Math.round(Number(st.base.x) * 10) / 10, 0, KW.WORLD), y: clamp(Math.round(Number(st.base.y) * 10) / 10, 0, KW.WORLD) };
  if (st.raids) o.raids = { d: String(st.raids.d || '').slice(0, 10), n: n(st.raids.n, 0, 999, 0) };
  if (st.sup) o.sup = { d: String(st.sup.d || '').slice(0, 10), n: n(st.sup.n, 0, 999, 0) };
  if (st.hit && typeof st.hit === 'object') Object.keys(st.hit).slice(0, 40).forEach((k) => { o.hit[String(k).slice(0, 12)] = n(st.hit[k], 0, 9e15, 0); });
  if (Array.isArray(st.log)) o.log = st.log.slice(0, 20).map((x) => ({ t: n(x && x.t, 0, 9e15, 0), k: String((x && x.k) || '').slice(0, 8), s: String((x && x.s) || '').slice(0, 90) }));
  return o;
}
function energy(st, t) {   // 時間がたった分だけ、エナジーを回復する
  if (st.energy >= KW.ENERGY_MAX) { st.energy = KW.ENERGY_MAX; st.eAt = t; return; }
  const g = Math.floor((t - st.eAt) / KW.ENERGY_REGEN_MS);
  if (g > 0) { st.energy = Math.min(KW.ENERGY_MAX, st.energy + g); st.eAt = st.energy >= KW.ENERGY_MAX ? t : st.eAt + g * KW.ENERGY_REGEN_MS; }
}
function power(st) { let p = 0; KW.BRANCHES.forEach((b) => { if (st.own[b]) p += Math.round(100 * Math.pow(st.lv[b] || 1, 1.15)); }); return p + st.stage * 40; }
const allyLv = (exp) => Math.min(10, 1 + Math.floor(Math.sqrt((exp || 0) / 400)));
const allyBonus = (A) => (A ? (allyLv(A.exp) - 1) * 0.02 : 0);
const allyPower = (A) => A.mem.reduce((s, m) => s + (Number(m.p) || 0), 0);

function createGame(hooks) {
  hooks = hooks || {};
  const now = () => (hooks.now ? hooks.now() : Date.now());
  const push = (key, ev) => { if (hooks.push) hooks.push(key, ev); };
  const players = new Map(), byPid = new Map(), allies = new Map(), war = new Map();
  const dirty = { p: new Set(), a: new Set(), w: new Set(), delA: new Set(), prune: '' };
  const WORLD = KW.WORLD, ZR = KW.ZONE_R;
  const rnd = Math.random;

  // ---- 野営地（NPCの基地）：毎回おなじ場所・おなじ強さ ----
  const npcs = []; {
    const r = seeded(20261128), names = ['盗賊の砦', '傭兵の陣地', '廃工場', '山賊の野営地', '密輸業者の港', '機械兵の工房', '反乱軍の拠点', '空賊の飛行場'];
    for (let i = 0; i < KW.NPC_N; i++) npcs.push({ id: 'n' + (i + 1), name: names[i % names.length] + ' ' + (Math.floor(i / names.length) + 1), x: Math.round(160 + r() * (WORLD - 320)), y: Math.round(160 + r() * (WORLD - 320)), power: Math.round(250 * Math.pow(1.17, i)), until: 0 });
  }

  // ---- 場所の道具 ----
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const zoneAt = (x, y, margin) => { for (const A of allies.values()) { if (A.zone && Math.hypot(A.zone.x - x, A.zone.y - y) <= ZR + (margin || 0)) return A; } return null; };
  function tooClose(x, y, except) { for (const P of players.values()) { const b = P.st.base; if (b && P !== except && Math.hypot(b.x - x, b.y - y) < KW.MIN_GAP) return true; } return false; }
  function freeSpot(near, radius, except) {   // ほかの基地・同盟の枠から離れた、あいている場所
    for (let i = 0; i < 120; i++) {
      let x, y;
      if (near) { const a = rnd() * 6.2832, r = 50 + rnd() * radius; x = near.x + Math.cos(a) * r; y = near.y + Math.sin(a) * r; }
      else { x = 80 + rnd() * (WORLD - 160); y = 80 + rnd() * (WORLD - 160); }
      x = clamp(Math.round(x * 10) / 10, 40, WORLD - 40); y = clamp(Math.round(y * 10) / 10, 40, WORLD - 40);
      if (zoneAt(x, y, 30) || tooClose(x, y, except)) continue;
      return { x: x, y: y };
    }
    return { x: Math.round(80 + rnd() * (WORLD - 160)), y: Math.round(80 + rnd() * (WORLD - 160)) };
  }
  function spotInZone(A, except) {
    for (let i = 0; i < 120; i++) {
      const a = rnd() * 6.2832, r = Math.sqrt(rnd()) * (ZR - 30);
      const x = Math.round((A.zone.x + Math.cos(a) * r) * 10) / 10, y = Math.round((A.zone.y + Math.sin(a) * r) * 10) / 10;
      if (!tooClose(x, y, except)) return { x: x, y: y };
    }
    return { x: A.zone.x, y: A.zone.y };
  }
  const allyOf = (P) => (P.st.ally ? allies.get(P.st.ally.id) || null : null);
  function ensureBase(P) {   // 基地がない人・枠の外にいる同盟の人・他の同盟の枠の中にいる人を、正しい場所へ
    const A = allyOf(P), b = P.st.base;
    if (A) { if (!b || Math.hypot(A.zone.x - b.x, A.zone.y - b.y) > ZR - 10) { P.st.base = spotInZone(A, P); markP(P); } }
    else if (!b || zoneAt(b.x, b.y, 0)) { P.st.base = freeSpot(b, 500, P); markP(P); }
  }
  function placeZone(A) {   // 同盟の枠の中心を決める（ほかの枠とかさならない場所）
    for (let gap = 60; gap >= 0; gap -= 30) {
      for (let i = 0; i < 300; i++) {
        const x = Math.round(ZR + 80 + rnd() * (WORLD - 2 * ZR - 160)), y = Math.round(ZR + 80 + rnd() * (WORLD - 2 * ZR - 160));
        let ok = true; for (const o of allies.values()) { if (o !== A && o.zone && Math.hypot(o.zone.x - x, o.zone.y - y) < 2 * ZR + gap) { ok = false; break; } }
        if (ok) return { x: x, y: y };
      }
    }
    return null;
  }

  // ---- 保存の印 ----
  const markP = (P) => dirty.p.add(P);
  const markA = (A) => dirty.a.add(A);

  // ---- 読み込み・書き出し ----
  function load(data) {
    (data.players || []).forEach((r) => {
      let st; try { st = fix(JSON.parse(String(r.j || '{}'))); } catch (e) { st = fix(null); }
      if (!st.pid || byPid.has(st.pid)) st.pid = newPid();
      const P = { key: String(r.k), pid: st.pid, name: st.nm || 'プレイヤー', kp: 0, st: st };
      players.set(P.key, P); byPid.set(P.pid, P);
    });
    (data.allies || []).forEach((r) => {
      let j = {}; try { j = JSON.parse(String(r.j || '{}')); } catch (e) {}
      const A = { id: String(r.id), name: String(r.name), tag: String(r.tag), leader: String(r.leader), notice: String(j.notice || ''), exp: Math.max(0, Math.floor(Number(j.exp) || 0)), mem: Array.isArray(j.mem) ? j.mem : [], zone: j.zone && isFinite(j.zone.x) ? { x: Number(j.zone.x), y: Number(j.zone.y) } : null, created: Number(r.created) || 0 };
      allies.set(A.id, A);
    });
    allies.forEach((A) => { if (!A.zone) { A.zone = placeZone(A) || { x: WORLD / 2, y: WORLD / 2 }; markA(A); } });
    (data.war || []).forEach((r) => {
      let j = {}; try { j = JSON.parse(String(r.j || '{}')); } catch (e) {}
      const row = { round: String(r.round), a: String(r.a), b: String(r.b), pa: Number(r.pa) || 0, pb: Number(r.pb) || 0, j: { use: j.use || {}, log: Array.isArray(j.log) ? j.log : [] } };
      if (!war.has(row.round)) war.set(row.round, []);
      war.get(row.round).push(row);
    });
    players.forEach((P) => { ensureBase(P); });
  }
  const serAlly = (A) => ({ id: A.id, name: A.name, tag: A.tag, leader: A.leader, j: JSON.stringify({ notice: A.notice, exp: A.exp, mem: A.mem, zone: A.zone }), created: A.created });
  function takeDirty() {
    const out = { players: [], allies: [], delAllies: [...dirty.delA], war: [], prune: dirty.prune };
    dirty.p.forEach((P) => out.players.push({ k: P.key, j: JSON.stringify(P.st) }));
    dirty.a.forEach((A) => { if (allies.get(A.id) === A) out.allies.push(serAlly(A)); });
    dirty.w.forEach((r) => out.war.push({ round: r.round, a: r.a, b: r.b, pa: r.pa, pb: r.pb, j: JSON.stringify(r.j) }));
    dirty.p.clear(); dirty.a.clear(); dirty.w.clear(); dirty.delA.clear(); dirty.prune = '';
    return out;
  }
  function redirty(batch) {   // 保存に失敗した時に、印を戻す
    batch.players.forEach((r) => { const P = players.get(r.k); if (P) dirty.p.add(P); });
    batch.allies.forEach((r) => { const A = allies.get(r.id); if (A) dirty.a.add(A); });
    batch.delAllies.forEach((id) => dirty.delA.add(id));
    batch.war.forEach((r) => { const row = (war.get(r.round) || []).find((x) => x.a === r.a); if (row) dirty.w.add(row); });
  }
  function newPid() { for (;;) { const s = Math.random().toString(36).slice(2, 10); if (s.length >= 6 && !byPid.has(s)) return s; } }

  function login(key, name, kp) {
    let P = players.get(key);
    if (!P) { const st = fix(null); st.pid = newPid(); P = { key: key, pid: st.pid, name: name, kp: kp, st: st }; players.set(key, P); byPid.set(P.pid, P); }
    P.name = name; P.kp = kp; P.st.nm = name;
    syncAlly(P); energy(P.st, now()); ensureBase(P); markP(P);
    return P;
  }
  function syncAlly(P) {   // 同盟がなくなっていた／追い出されていた時の後始末
    const st = P.st;
    if (!st.ally) return;
    const A = allies.get(st.ally.id);
    if (!A || !A.mem.some((m) => m.k === P.key)) { st.ally = null; markP(P); ensureBase(P); }
  }
  function remember(P, k, s) { P.st.log.unshift({ t: now(), k: k, s: String(s).slice(0, 90) }); P.st.log = P.st.log.slice(0, 20); }

  // ---- 画面に返す、自分の状態 ----
  function view(P) {
    const st = P.st, t = now(), A = allyOf(P), today = roundId(t);
    const shop = {}; Object.keys(SHOP).forEach((k) => { const it = SHOP[k]; shop[k] = { name: it.name, kp: it.kp, desc: it.desc, type: it.type, br: it.br || '' }; });
    return {
      name: P.name, pid: P.pid, gold: st.gold, stage: st.stage, energy: st.energy, eMax: KW.ENERGY_MAX,
      eIn: st.energy >= KW.ENERGY_MAX ? 0 : Math.max(0, Math.ceil((st.eAt + KW.ENERGY_REGEN_MS - t) / 1000)),
      lv: st.lv, own: st.own, boost: st.boost, ally: st.ally, allyBonus: allyBonus(A), power: power(st), point: P.kp, shop: shop,
      cfg: { allyCost: KW.ALLY_COST, autoUnlock: KW.AUTO_UNLOCK, maxMem: KW.ALLY_MAX_MEM, world: WORLD, zoneR: ZR, raidMax: KW.RAID_MAX, supMax: KW.SUP_MAX, supAmts: KW.SUP_AMTS },
      base: st.base, zone: A ? A.zone : null, relocIn: Math.max(0, Math.ceil((st.bAt + KW.RELOC_CD_MS - t) / 1000)),
      raidsLeft: KW.RAID_MAX - (st.raids.d === today ? st.raids.n : 0), supLeft: KW.SUP_MAX - (st.sup.d === today ? st.sup.n : 0),
      shield: Math.max(0, Math.ceil((st.shield - t) / 1000)), log: st.log.slice(0, 12)
    };
  }

  // ---- 同盟 ----
  function allyView(A, key) {
    const mem = A.mem.slice().sort((a, b) => (b.p || 0) - (a.p || 0)).map((m) => ({ name: m.n, power: m.p || 0, contrib: m.c || 0, leader: m.k === A.leader, me: m.k === key }));
    const lv = allyLv(A.exp);
    return { id: A.id, name: A.name, tag: A.tag, notice: A.notice, lv: lv, exp: A.exp, nextExp: lv >= 10 ? 0 : 400 * lv * lv, bonus: allyBonus(A), power: allyPower(A), count: A.mem.length, max: KW.ALLY_MAX_MEM, isLeader: A.leader === key, members: mem, zone: A.zone };
  }
  function syncMember(P) { const A = allyOf(P); if (!A) return; const m = A.mem.find((x) => x.k === P.key); if (m) { const p = power(P.st); if (m.p !== p || m.n !== P.name) { m.p = p; m.n = P.name; markA(A); } } }

  // ---- 同盟戦（毎日、日本時間0時で切りかわる）----
  function npcAlly(A, round) {
    const n = Math.max(3, Math.min(8, A.mem.length)), avg = Math.max(200, allyPower(A) / Math.max(1, A.mem.length));
    let seed = hash(round + A.id); const r = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const names = ['鉄壁の軍曹', '蒼き将軍', '疾風の大尉', '砲兵隊長', '空の騎士', '海の提督', '影の少佐', '古参の兵長'], mem = [];
    for (let i = 0; i < n; i++) mem.push({ k: 'npc' + i, n: 'NPC ' + names[i % names.length], p: Math.round(avg * (0.7 + r() * 0.45)), c: 0 });
    return { id: 'NPC', name: 'NPC連合軍', tag: 'NPC', mem: mem, exp: 0 };
  }
  function warEnsure(round, t) {
    if (!war.has(round)) {
      const keep = roundId(t - 3 * 86400000);
      [...war.keys()].forEach((k) => { if (k < keep) war.delete(k); });
      dirty.prune = keep;
      const al = [...allies.values()].filter((x) => x.mem.length > 0).sort((x, y) => allyPower(y) - allyPower(x)), rows = [];
      for (let i = 0; i < al.length; i += 2) rows.push({ round: round, a: al[i].id, b: i + 1 < al.length ? al[i + 1].id : 'NPC', pa: 0, pb: 0, j: { use: {}, log: [] } });
      war.set(round, rows); rows.forEach((r) => dirty.w.add(r));
    }
    return war.get(round);
  }
  function warRow(round, allyId) {
    const rows = war.get(round) || [];
    for (const r of rows) { if (r.a === allyId) return { r: r, side: 'A', foe: r.b }; if (r.b === allyId) return { r: r, side: 'B', foe: r.a }; }
    return null;
  }
  const foeOf = (foeId, A, round) => (foeId === 'NPC' ? null : allies.get(foeId)) || npcAlly(A, round);
  const npcPts = (F) => Math.round(F.mem.reduce((s, m) => s + 60 + (m.p || 0) / 40, 0) * KW.WAR_ATK * 0.6);
  const targetsOf = (F) => F.mem.slice().sort((a, b) => (b.p || 0) - (a.p || 0) || String(a.n).localeCompare(String(b.n))).slice(0, 8);
  const outcome = (m, f) => (m > f ? 'win' : (m < f ? 'lose' : 'draw'));
  function warStatus(A, P, t) {
    const round = roundId(t); warEnsure(round, t);
    const hit = warRow(round, A.id), out = { round: round, left: Math.max(0, Math.floor((roundEnd(t) - t) / 1000)), max: KW.WAR_ATK, reward: KW.WAR_REWARD };
    if (hit) {
      const F = foeOf(hit.foe, A, round), mine = hit.side === 'A' ? hit.r.pa : hit.r.pb, foeP = F.id === 'NPC' ? npcPts(F) : (hit.side === 'A' ? hit.r.pb : hit.r.pa);
      out.active = true; out.myPts = mine; out.foePts = foeP; out.left_atk = Math.max(0, KW.WAR_ATK - (hit.r.j.use[P.key] || 0));
      out.foe = { name: F.name, tag: F.tag, npc: F.id === 'NPC', power: allyPower(F), targets: targetsOf(F).map((m) => ({ name: m.n, power: m.p || 0 })) };
      out.log = hit.r.j.log.slice(0, 8);
    } else out.active = false;
    const prev = roundId(t - 86400000), ph = warRow(prev, A.id);
    if (ph) {
      const F = foeOf(ph.foe, A, prev), mine = ph.side === 'A' ? ph.r.pa : ph.r.pb, foeP = F.id === 'NPC' ? npcPts(F) : (ph.side === 'A' ? ph.r.pb : ph.r.pa), res = outcome(mine, foeP);
      out.prev = { round: prev, result: res, myPts: mine, foePts: foeP, kp: KW.WAR_REWARD[res], attacked: (ph.r.j.use[P.key] || 0) > 0, claimed: P.st.claimed === prev };
    }
    return out;
  }
  function addWarPts(A, foeAllyId, win, df, who, tname, t) {   // 基地への攻撃でも、今日の相手同盟なら同盟戦の得点になる
    const round = roundId(t); warEnsure(round, t);
    const hit = warRow(round, A.id);
    if (!hit || hit.foe !== foeAllyId) return 0;
    const pts = win ? 100 + Math.floor(df / 20) : 25;
    if (hit.side === 'A') hit.r.pa += pts; else hit.r.pb += pts;
    hit.r.j.log.unshift({ n: who, t: tname, w: win ? 1 : 0, pt: pts }); hit.r.j.log = hit.r.j.log.slice(0, 12);
    dirty.w.add(hit.r);
    return pts;
  }

  // ---- マップ ----
  function mapQuery(P, q) {
    const x0 = Number(q.x0), y0 = Number(q.y0), x1 = Number(q.x1), y1 = Number(q.y1);
    if (![x0, y0, x1, y1].every(isFinite)) return err('範囲が正しくありません');
    const t = now(), A = allyOf(P), round = roundId(t), hit = A ? warRow(round, A.id) : null, foeId = hit ? hit.foe : '';
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, list = [];
    players.forEach((O) => {
      const b = O.st.base; if (!b || b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) return;
      let rel = 'free'; if (O === P) rel = 'me'; else if (A && O.st.ally && O.st.ally.id === A.id) rel = 'ally'; else if (foeId && O.st.ally && O.st.ally.id === foeId) rel = 'war';
      list.push({ pid: O.pid, name: O.name, tag: O.st.ally ? O.st.ally.tag : '', x: b.x, y: b.y, power: power(O.st), rel: rel, shield: O.st.shield > t ? 1 : 0, d: Math.hypot(b.x - cx, b.y - cy) });
    });
    list.sort((a, b) => a.d - b.d); const bases = list.slice(0, 260).map((o) => { delete o.d; return o; });
    const zones = []; allies.forEach((Z) => { if (Z.zone && Z.zone.x + ZR >= x0 && Z.zone.x - ZR <= x1 && Z.zone.y + ZR >= y0 && Z.zone.y - ZR <= y1) zones.push({ id: Z.id, name: Z.name, tag: Z.tag, x: Z.zone.x, y: Z.zone.y, r: ZR, rel: A && Z.id === A.id ? 'ally' : (Z.id === foeId ? 'war' : 'free'), count: Z.mem.length }); });
    const camps = npcs.filter((c) => c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1).map((c) => ({ pid: c.id, name: c.name, x: c.x, y: c.y, power: c.power, rel: 'npc', shield: c.until > t ? 1 : 0 }));
    return { status: 'success', bases: bases, zones: zones, camps: camps };
  }

  // ---- 基地を動かす ----
  function baseMove(P, A, p) {
    const x = Math.round(Number(p.x) * 10) / 10, y = Math.round(Number(p.y) * 10) / 10;
    if (!A) return err('同盟に入っていない人は、「ランダム転移」だけ使えます');
    if (!isFinite(x) || !isFinite(y)) return err('場所が正しくありません');
    if (Math.hypot(A.zone.x - x, A.zone.y - y) > ZR - 12) return err('同盟の枠の中にだけ、移動できます');
    if (tooClose(x, y, P)) return err('ほかの基地に近すぎます');
    P.st.base = { x: x, y: y }; markP(P);
    return { status: 'success', st: view(P) };
  }
  function baseRandom(P, A, t) {
    if (P.st.bAt + KW.RELOC_CD_MS > t) return err('転移はあと ' + Math.ceil((P.st.bAt + KW.RELOC_CD_MS - t) / 1000) + ' 秒あとに使えます');
    P.st.base = A ? spotInZone(A, P) : freeSpot(P.st.base, 700, P);
    P.st.bAt = t; markP(P);
    return { status: 'success', st: view(P) };
  }

  // ---- 攻撃（襲撃）・物資の支援 ----
  function raid(P, A, pidT, t) {
    const st = P.st, today = roundId(t);
    if (st.raids.d !== today) st.raids = { d: today, n: 0 };
    if (st.raids.n >= KW.RAID_MAX) return err('今日の攻撃は使いきりました（毎日0時に回復）');
    const my = Math.max(1, power(st)); let T = null, camp = null, df, name;
    if (/^n\d+$/.test(pidT)) {
      camp = npcs.find((c) => c.id === pidT); if (!camp) return err('その相手はいません');
      if (camp.until > t) return err('この野営地は、いま立てなおし中です'); df = camp.power; name = camp.name;
    } else {
      T = byPid.get(pidT); if (!T || T === P) return err('その基地は見つかりません');
      if (A && T.st.ally && T.st.ally.id === A.id) return err('同盟の仲間は攻撃できません');
      if (T.st.shield > t) return err('相手の基地は、シールド中です');
      if ((st.hit[pidT] || 0) + KW.RAID_CD_MS > t) return err('同じ相手には、しばらく攻撃できません');
      df = power(T.st); name = T.name;
      if (df < my * 0.3) return err('戦闘力の差が大きすぎます（弱い相手は攻撃できません）');
    }
    const prob = (my * my) / (my * my + Math.max(1, df) * Math.max(1, df)), win = rnd() < prob; let loot = 0, pts = 0;
    st.raids.n++;
    if (win) {
      if (camp) { loot = 60 + Math.floor(camp.power / 5); camp.until = t + KW.NPC_REBUILD_MS; }
      else { loot = Math.min(T.st.gold, clamp(Math.floor(T.st.gold * 0.05), 20, 2500)); T.st.gold -= loot; }
      st.gold += loot;
    }
    if (T) {
      st.hit[pidT] = t; if (Object.keys(st.hit).length > 30) Object.keys(st.hit).forEach((k) => { if (st.hit[k] + 3600000 < t) delete st.hit[k]; });
      if (win) T.st.shield = t + KW.SHIELD_MS;
      remember(T, 'def', (win ? P.name + ' に攻め込まれ 💰' + loot + ' うばわれた' : P.name + ' の攻撃を撃退した！'));
      if (A && T.st.ally) pts = addWarPts(A, T.st.ally.id, win, df, P.name, T.name, t);
      markP(T); push(T.key, { t: 'st', st: view(T), m: win ? '⚠️ ' + P.name + ' に攻め込まれました（💰-' + loot + '）' : '🛡️ ' + P.name + ' の攻撃を撃退しました！' });
    }
    remember(P, 'atk', (win ? '勝利！ ' : '敗北… ') + name + (loot ? ' 💰+' + loot : ''));
    markP(P);
    return { status: 'success', st: view(P), res: { win: win, loot: loot, pts: pts, prob: Math.round(prob * 100), my: my, foe: df, name: name, npc: !!camp } };
  }
  function supply(P, A, pidT, amt, t) {
    if (!A) return err('同盟に入っていません');
    const T = byPid.get(pidT); amt = Math.floor(Number(amt));
    if (!T || T === P || !T.st.ally || T.st.ally.id !== A.id) return err('同盟の仲間にだけ、支援できます');
    if (KW.SUP_AMTS.indexOf(amt) < 0) return err('その量は送れません');
    const today = roundId(t); if (P.st.sup.d !== today) P.st.sup = { d: today, n: 0 };
    if (P.st.sup.n >= KW.SUP_MAX) return err('今日の支援は使いきりました（毎日0時に回復）');
    if (P.st.gold < amt) return err('ゴールドが足りません');
    P.st.gold -= amt; P.st.sup.n++; T.st.gold += amt; A.exp += Math.floor(amt / 10);
    const m = A.mem.find((x) => x.k === P.key); if (m) m.c = (m.c || 0) + amt;
    remember(P, 'sup', T.name + ' に 💰' + amt + ' を支援'); remember(T, 'sup', P.name + ' から 💰' + amt + ' の支援！');
    markP(P); markP(T); markA(A);
    push(T.key, { t: 'st', st: view(T), m: '🎁 ' + P.name + ' から 💰' + amt + ' の物資が届きました！' });
    return { status: 'success', st: view(P), sent: amt, to: T.name };
  }

  // ---- 受け付け口 ----
  async function handle(key, a, p) {
    p = p || {};
    const P = players.get(key); if (!P) return err('ログインしてください');
    const t = now(); syncAlly(P); energy(P.st, t);
    const st = P.st, A = allyOf(P);
    const done = (extra) => { markP(P); syncMember(P); const o = { status: 'success', st: view(P) }; if (extra) for (const k in extra) o[k] = extra[k]; return o; };
    const branch = () => { const b = String(p.branch || ''); return KW.BRANCHES.indexOf(b) >= 0 ? b : ''; };

    if (a === 'kwLoad') return done();
    if (a === 'kwStart') {
      const S = Math.floor(Number(p.stage)), b = branch();
      if (!(S >= 1 && S <= Math.min(KW.MAX_STAGE, st.stage + 1))) return err('そのステージには、まだ行けません');
      if (!b || !st.own[b]) return err('その部隊は、まだ解放されていません');
      if (st.energy < 1) return err('エナジーが足りません（ショップで回復できます）');
      st.energy -= 1; if (st.energy === KW.ENERGY_MAX - 1) st.eAt = t;
      const run = { tk: Math.random().toString(36).slice(2, 10), s: S, b: b, t: t, sp: st.boost.start > 0 ? 50 : 0, g2: st.boost.gold2 > 0 ? 1 : 0 };
      if (run.sp) st.boost.start--; if (run.g2) st.boost.gold2--;
      st.run = run; return done({ tk: run.tk, startPlus: run.sp, g2: run.g2 });
    }
    if (a === 'kwFail') { st.run = null; return done(); }
    if (a === 'kwClear') {
      const S = Math.floor(Number(p.stage)), run = st.run;
      if (!run || run.tk !== String(p.tk || '') || run.s !== S) return err('出撃の記録が見つかりません。もう一度出撃してください');
      const el = t - run.t;
      if (el < Math.round(stageLen(S) * 1000 * 0.45)) return err('クリアが早すぎます（記録されませんでした）');
      if (el > 45 * 60000) { st.run = null; markP(P); return err('時間がたちすぎました。もう一度出撃してください'); }
      const first = S > st.stage; let gold = goldOf(S) * (first ? 2 : 1); if (run.g2) gold *= 2;
      let kp = 0; if (first) { kp = firstKp(S); st.stage = S; }
      st.gold += gold; st.run = null;
      const unlocked = []; Object.keys(KW.AUTO_UNLOCK).forEach((b) => { if (!st.own[b] && st.stage >= KW.AUTO_UNLOCK[b]) { st.own[b] = 1; unlocked.push(b); } });
      if (kp && hooks.kp) hooks.kp(key, kp).then((r) => { if (r && r.ok) { P.kp = r.point; push(key, { t: 'kp', point: r.point }); } }).catch(() => {});   // KPは裏でGASに入れる（待たない）
      return done({ gold: gold, kp: kp, first: first, unlocked: unlocked });
    }
    if (a === 'kwUpgrade') {
      const b = branch(); if (!b || !st.own[b]) return err('その部隊は、まだ解放されていません');
      const times = Math.max(1, Math.min(10, Math.floor(Number(p.times)) || 1)); let n = 0;
      for (let i = 0; i < times; i++) { if (st.lv[b] >= KW.MAX_LV) break; const c = upCost(st.lv[b]); if (st.gold < c) break; st.gold -= c; st.lv[b]++; n++; }
      if (!n) return err(st.lv[b] >= KW.MAX_LV ? 'これ以上は強化できません（最大Lv）' : 'ゴールドが足りません');
      return done({ up: n });
    }
    if (a === 'kwBuy') {
      const it = SHOP[String(p.item || '')]; if (!it) return err('そんな商品はありません');
      if (P.kp < it.kp) return err('KPが足りません（いまのKP：' + P.kp + '）');
      if (it.type === 'unlock' && st.own[it.br]) return err('もう解放されています');
      if (it.type === 'energy' && st.energy >= KW.ENERGY_MAX) return err('エナジーはもう満タンです');
      if (it.type === 'boost' && st.boost[it.key] >= 5) return err('これ以上は持てません（最大5個）');
      const r = await hooks.kp(key, -it.kp); if (!r || !r.ok) return err((r && r.msg) || 'KPが足りません');
      P.kp = r.point;
      if (it.type === 'energy') { st.energy = KW.ENERGY_MAX; st.eAt = now(); } else if (it.type === 'gold') st.gold += it.amt; else if (it.type === 'boost') st.boost[it.key]++; else if (it.type === 'unlock') st.own[it.br] = 1;
      return done({ bought: p.item });
    }
    // ---- 同盟 ----
    if (a === 'kwAllyList') {
      const q = String(p.q || '').trim().toLowerCase();
      const list = [...allies.values()].filter((x) => !q || x.name.toLowerCase().indexOf(q) >= 0 || x.tag.toLowerCase() === q).sort((x, y) => allyPower(y) - allyPower(x)).slice(0, 30)
        .map((x) => ({ id: x.id, name: x.name, tag: x.tag, count: x.mem.length, max: KW.ALLY_MAX_MEM, power: allyPower(x), lv: allyLv(x.exp) }));
      return done({ list: list });
    }
    if (a === 'kwAllyInfo') return done({ ally: A ? allyView(A, key) : null });
    if (a === 'kwAllyCreate') {
      if (A) return err('すでに同盟に入っています');
      const name = String(p.name || '').replace(/[<>\r\n]/g, '').trim(), tag = String(p.tag || '').trim();
      if (name.length < 2 || name.length > 12) return err('同盟の名前は2〜12文字にしてください');
      if (!/^[A-Za-z0-9]{2,4}$/.test(tag)) return err('タグは英数字2〜4文字にしてください');
      if ([...allies.values()].some((x) => x.name.toLowerCase() === name.toLowerCase() || x.tag.toLowerCase() === tag.toLowerCase())) return err('その名前かタグは、もう使われています');
      if (P.kp < KW.ALLY_COST) return err('KPが足りません（同盟をつくるには ' + KW.ALLY_COST + ' KP が必要です）');
      const r = await hooks.kp(key, -KW.ALLY_COST); if (!r || !r.ok) return err((r && r.msg) || 'KPが足りません');
      P.kp = r.point;
      const id = 'A' + Math.random().toString(36).slice(2, 7).toUpperCase();
      const N = { id: id, name: name, tag: tag.toUpperCase(), leader: key, notice: '', exp: 0, mem: [{ k: key, n: P.name, p: power(st), c: 0, j: t }], zone: null, created: t };
      N.zone = placeZone(N);
      if (!N.zone) { hooks.kp(key, KW.ALLY_COST).then((x) => { if (x && x.ok) P.kp = x.point; }).catch(() => {}); return err('いま、新しい同盟の場所がありません（KPは返します）'); }
      allies.set(id, N); st.ally = { id: id, name: N.name, tag: N.tag };
      players.forEach((O) => { const b = O.st.base; if (O !== P && b && Math.hypot(N.zone.x - b.x, N.zone.y - b.y) <= ZR + 20) { O.st.base = freeSpot(b, 600, O); markP(O); push(O.key, { t: 'st', st: view(O), m: '🌀 新しい同盟の領地ができたため、基地が移動しました' }); } });
      st.base = spotInZone(N, P); markA(N);
      return done({ ally: allyView(N, key) });
    }
    if (a === 'kwAllyJoin') {
      if (A) return err('すでに同盟に入っています');
      const N = allies.get(String(p.allyId || '')); if (!N) return err('その同盟は見つかりません');
      if (N.mem.length >= KW.ALLY_MAX_MEM) return err('その同盟は満員です');
      N.mem.push({ k: key, n: P.name, p: power(st), c: 0, j: t }); st.ally = { id: N.id, name: N.name, tag: N.tag };
      st.base = spotInZone(N, P); markA(N);
      return done({ ally: allyView(N, key) });
    }
    if (a === 'kwAllyLeave') {
      if (!A) return err('同盟に入っていません');
      A.mem = A.mem.filter((m) => m.k !== key);
      if (!A.mem.length) { allies.delete(A.id); dirty.a.delete(A); dirty.delA.add(A.id); }
      else { if (A.leader === key) A.leader = A.mem.slice().sort((x, y) => (y.p || 0) - (x.p || 0))[0].k; markA(A); }
      st.ally = null; ensureBase(P);
      return done({ ally: null });
    }
    if (a === 'kwAllyKick') {
      if (!A || A.leader !== key) return err('追い出せるのは、同盟のリーダーだけです');
      const tn = String(p.name || '').trim().toLowerCase(), m = A.mem.find((x) => String(x.n).toLowerCase() === tn);
      if (!m) return err('そのメンバーはいません'); if (m.k === key) return err('自分は追い出せません');
      A.mem = A.mem.filter((x) => x.k !== m.k); markA(A);
      const O = players.get(m.k); if (O) { O.st.ally = null; ensureBase(O); markP(O); push(O.key, { t: 'st', st: view(O), m: '同盟から追放されました' }); }
      return done({ ally: allyView(A, key) });
    }
    if (a === 'kwAllyNotice') {
      if (!A || A.leader !== key) return err('お知らせを書けるのは、同盟のリーダーだけです');
      A.notice = String(p.text || '').replace(/[<>\r\n]/g, '').slice(0, 60); markA(A);
      return done({ ally: allyView(A, key) });
    }
    if (a === 'kwAllyDonate') {
      if (!A) return err('同盟に入っていません');
      const amt = Math.floor(Number(p.amount)); if (!(amt >= 100)) return err('寄付は100ゴールドから、できます');
      if (st.gold < amt) return err('ゴールドが足りません');
      st.gold -= amt; A.exp += amt; const m = A.mem.find((x) => x.k === key); if (m) m.c = (m.c || 0) + amt; markA(A);
      return done({ ally: allyView(A, key) });
    }
    // ---- 同盟戦 ----
    if (a === 'kwWarStatus') { if (!A) return err('同盟に入っていません'); return done({ war: warStatus(A, P, t) }); }
    if (a === 'kwWarAttack') {
      if (!A) return err('同盟に入っていません');
      const round = roundId(t); warEnsure(round, t); const hit = warRow(round, A.id);
      if (!hit) return err('今日は、この同盟の対戦相手がいません（次の日から参加できます）');
      const j = hit.r.j; if ((j.use[key] || 0) >= KW.WAR_ATK) return err('今日の攻撃は、もう使いきりました');
      const F = foeOf(hit.foe, A, round), tn = String(p.target || '').trim(), tg = targetsOf(F).find((m) => m.n === tn);
      if (!tg) return err('その相手はいません');
      const my = Math.max(1, power(st)), df = Math.max(1, Number(tg.p) || 1), prob = (my * my) / (my * my + df * df), win = rnd() < prob, pts = win ? 100 + Math.floor(df / 20) : 25;
      if (hit.side === 'A') hit.r.pa += pts; else hit.r.pb += pts;
      j.use[key] = (j.use[key] || 0) + 1; j.log.unshift({ n: P.name, t: tg.n, w: win ? 1 : 0, pt: pts }); j.log = j.log.slice(0, 12); dirty.w.add(hit.r);
      return done({ result: { win: win, pts: pts, prob: Math.round(prob * 100), my: my, foe: df, target: tg.n }, war: warStatus(A, P, t) });
    }
    if (a === 'kwWarClaim') {
      if (!A) return err('同盟に入っていません');
      const prev = roundId(t - 86400000); warEnsure(roundId(t), t); const hit = warRow(prev, A.id);
      if (!hit) return err('昨日の同盟戦の記録がありません'); if (st.claimed === prev) return err('もう受け取っています');
      if (!((hit.r.j.use[key] || 0) > 0)) return err('昨日の同盟戦に参加していないため、受け取れません');
      const F = foeOf(hit.foe, A, prev), mine = hit.side === 'A' ? hit.r.pa : hit.r.pb, foeP = F.id === 'NPC' ? npcPts(F) : (hit.side === 'A' ? hit.r.pb : hit.r.pa);
      const res = outcome(mine, foeP), kp = KW.WAR_REWARD[res]; st.claimed = prev;
      if (hooks.kp) hooks.kp(key, kp).then((r) => { if (r && r.ok) { P.kp = r.point; push(key, { t: 'kp', point: r.point }); } }).catch(() => {});
      return done({ claim: { result: res, kp: kp }, war: warStatus(A, P, t) });
    }
    // ---- マップ・基地・攻撃・支援 ----
    if (a === 'kwMap') return mapQuery(P, p);
    if (a === 'kwBaseMove') { const r = baseMove(P, A, p); if (r.status === 'success') done(); return r; }
    if (a === 'kwBaseRandom') { const r = baseRandom(P, A, t); if (r.status === 'success') done(); return r; }
    if (a === 'kwRaid') { const r = raid(P, A, String(p.pid || ''), t); if (r.status === 'success') syncMember(P); return r; }
    if (a === 'kwSupply') { const r = supply(P, A, String(p.pid || ''), p.amount, t); if (r.status === 'success') syncMember(P); return r; }
    return err('不明な操作です');
  }

  return { KW: KW, SHOP: SHOP, load: load, login: login, handle: handle, takeDirty: takeDirty, redirty: redirty, view: view, _s: { players: players, byPid: byPid, allies: allies, npcs: npcs, war: war } };
}
module.exports = { createGame: createGame, KW: KW, SHOP: SHOP, power: power, fix: fix, stageLen: stageLen, upCost: upCost, goldOf: goldOf, firstKp: firstKp };
