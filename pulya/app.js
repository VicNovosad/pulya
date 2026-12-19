/* Пуля — интерфейс.
   Хранится только список раздач и настройки; пуля, гора и висты каждый раз
   пересчитываются движком (engine.js) с первой раздачи. Поэтому отмена,
   правка и удаление любой раздачи — это просто изменение списка. */
(function () {
  'use strict';

  var E = window.Pulya;
  var LS_KEY = 'pulya.state.v1';
  var CLOUD_DOC = 'pulya/current';
  var MAX_NAME = 14;
  var S1 = 0.38, S2 = 0.68; // границы «гора | пуля | висты» от центра листа

  var CONV = {
    sochi: { name: 'Сочи', hint: 'Вист ответственный и жлобский. Пуля у каждого своя; кто закрылся, пишет помощь остальным.' },
    leningrad: { name: 'Ленинград', hint: 'Гора и висты двойные, вист полуответственный и джентльменский. Играют до общей суммы пуль.' },
    rostov: { name: 'Ростов', hint: 'Распасы пишутся вистами, премия за ремиз — 10 вистов за взятку. Вист полуответственный и джентльменский.' }
  };
  var PROGS = [
    { v: [1, 2, 3], t: '×1 ×2 ×3' },
    { v: [1, 2, 2], t: '×1 ×2 ×2' },
    { v: [1, 2, 4], t: '×1 ×2 ×4' },
    { v: [1], t: 'не растут' }
  ];
  var WITHOUT = ['', 'одной', 'двух', 'трёх', 'четырёх', 'пяти', 'шести', 'семи', 'восьми', 'девяти', 'десяти'];
  var NOTE = {
    half: 'полвиста', underwhist: 'недобор виста', help: 'помощь',
    writeoff: 'списано за помощь', overflow: 'излишек помощи', zero: 'без взяток', manual: 'вручную'
  };
  var ICON_CYCLE = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.8h-2.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  var state, form, R, PV;
  var ui = { dialog: null, draft: null, askDelete: null, flash: null, note: null, storage: false, cloud: false };
  var cloud = { ref: null, ready: false, writing: false, dirty: false };
  var toastTimer = 0, noteTimer = 0;

  /* ───────── мелочи ───────── */
  function $(s) { return document.querySelector(s); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clampInt(v, lo, hi, def) {
    v = Math.round(Number(v));
    if (!isFinite(v)) return def;
    return Math.max(lo, Math.min(hi, v));
  }
  function plural(n, one, few, many) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b === 1) return one;
    if (b >= 2 && b <= 4) return few;
    return many;
  }
  function tricksWord(n) { return plural(n, 'взятка', 'взятки', 'взяток'); }
  function fmt(v) {
    var r = Math.round(v * 10) / 10;
    return (r < 0 ? '−' : '') + String(Math.abs(r)).replace('.', ',');
  }
  function signed(v) { var r = Math.round(v * 10) / 10; return (r > 0 ? '+' : '') + fmt(r); }
  function nm(p) { return state.settings.names[p] || ('Игрок ' + (p + 1)); }
  function short(s, k) { s = String(s); return s.length > k ? s.slice(0, k - 1) + '…' : s; }

  /* ───────── состояние ───────── */
  function defaultSettings() {
    return { n: 3, names: ['Игрок 1', 'Игрок 2', 'Игрок 3', 'Игрок 4'], conv: 'sochi', pool: 20, rules: E.clone(E.PRESETS.sochi), rate: '' };
  }
  function freshState() {
    return { v: 1, started: false, settings: defaultSettings(), hands: [], nextDealer: 0, updatedAt: 0, syncedAt: 0, seq: 1 };
  }
  function blankForm(type) {
    return {
      type: type || 'game', editId: null,
      decl: null, level: null, whist: {}, tricks: null, defA: null,
      mTricks: 0,
      rTricks: {}, rMult: null,
      man: { p: null, kind: 'pool', on: null, v: 0 }
    };
  }

  /* Всё, что пришло из хранилища, считаем недоверенным: берём только известные поля. */
  function cleanHand(h, n) {
    if (!h || typeof h !== 'object') return null;
    var o = { id: clampInt(h.id, 0, 1e9, 0), type: h.type, dealer: clampInt(h.dealer, 0, n - 1, 0) }, p;
    if (h.type === 'game') {
      o.decl = clampInt(h.decl, 0, n - 1, 0);
      o.level = clampInt(h.level, 6, 10, 6);
      o.whist = {};
      for (p = 0; p < n; p++) if (h.whist && ['pass', 'whist', 'half'].indexOf(h.whist[p]) >= 0) o.whist[p] = h.whist[p];
      if (h.tricks != null) o.tricks = clampInt(h.tricks, 0, 10, o.level);
      if (h.defTricks && typeof h.defTricks === 'object') {
        o.defTricks = {};
        for (p = 0; p < n; p++) if (h.defTricks[p] != null) o.defTricks[p] = clampInt(h.defTricks[p], 0, 10, 0);
      }
    } else if (h.type === 'misere') {
      o.decl = clampInt(h.decl, 0, n - 1, 0);
      o.tricks = clampInt(h.tricks, 0, 10, 0);
    } else if (h.type === 'raspasy') {
      o.tricks = {};
      for (p = 0; p < n; p++) if (h.tricks && h.tricks[p] != null) o.tricks[p] = clampInt(h.tricks[p], 0, 10, 0);
      o.mult = clampInt(h.mult, 1, 9, 1);
    } else if (h.type === 'manual') {
      o.items = (Array.isArray(h.items) ? h.items : []).slice(0, 20).map(function (it) {
        if (!it || ['pool', 'mount', 'whist'].indexOf(it.kind) < 0) return null;
        return { kind: it.kind, p: clampInt(it.p, 0, n - 1, 0), on: it.on == null ? null : clampInt(it.on, 0, n - 1, 0), v: clampInt(it.v, -9999, 9999, 0) };
      }).filter(Boolean);
    } else return null;
    return o;
  }
  function sanitize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var s = freshState(), src = raw.settings && typeof raw.settings === 'object' ? raw.settings : {}, i;
    var n = src.n === 4 ? 4 : 3;
    s.settings.n = n;
    if (Array.isArray(src.names)) {
      for (i = 0; i < 4; i++) if (typeof src.names[i] === 'string' && src.names[i].trim()) s.settings.names[i] = src.names[i].trim().slice(0, MAX_NAME);
    }
    s.settings.conv = E.PRESETS[src.conv] ? src.conv : 'sochi';
    s.settings.pool = clampInt(src.pool, 2, 999, 20);
    var rules = E.clone(E.PRESETS[s.settings.conv]), r = src.rules && typeof src.rules === 'object' ? src.rules : {};
    if (typeof r.responsible === 'boolean') rules.responsible = r.responsible;
    if (typeof r.gentleman === 'boolean') rules.gentleman = r.gentleman;
    if (Array.isArray(r.raspProg) && r.raspProg.length && r.raspProg.length <= 4 &&
        r.raspProg.every(function (x) { return x === 1 || x === 2 || x === 3 || x === 4; })) rules.raspProg = r.raspProg.slice();
    s.settings.rules = rules;
    s.settings.rate = typeof src.rate === 'string' || typeof src.rate === 'number' ? String(src.rate).slice(0, 8) : '';
    s.started = !!raw.started;
    s.hands = (Array.isArray(raw.hands) ? raw.hands : []).slice(0, 3000).map(function (h) { return cleanHand(h, n); }).filter(Boolean);
    var seq = 1;
    s.hands.forEach(function (h) { if (!h.id || h.id < seq) h.id = seq; seq = h.id + 1; });
    s.seq = seq;
    s.nextDealer = clampInt(raw.nextDealer, 0, n - 1, 0);
    s.updatedAt = Number(raw.updatedAt) || 0;
    s.syncedAt = Number(raw.syncedAt) || 0;
    return s;
  }

  /* ───────── сохранение ───────── */
  function probeStorage() {
    try { localStorage.setItem(LS_KEY + '.probe', '1'); localStorage.removeItem(LS_KEY + '.probe'); return true; }
    catch (e) { return false; }
  }
  function saveLocal() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); ui.storage = true; }
    catch (e) { ui.storage = false; }
  }
  function loadLocal() {
    try { return sanitize(JSON.parse(localStorage.getItem(LS_KEY))); } catch (e) { return null; }
  }
  function touch() {
    state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
    saveLocal();
    pushCloud();
  }

  /* На странице в Claude пуля дополнительно хранится на сервере: она переживает
     закрытие вкладки и видна с другого устройства. Вне Claude этого слоя нет. */
  function initCloud() {
    if (cloud.ref || !(window.claude && typeof window.claude.use === 'function')) return;
    var asked;
    try { asked = window.claude.use('db'); } catch (e) { return; }
    Promise.resolve(asked).then(function (db) {
      if (!db || cloud.ref) return;
      cloud.ref = db.doc(CLOUD_DOC);
      cloud.ref.onSnapshot(onRemote, function () { cloud.ref = null; cloud.ready = false; ui.cloud = false; renderTop(); });
    }).catch(function () {});
  }
  function onRemote(snap) {
    var meta = snap.metadata || {};
    if (meta.hasPendingWrites) return;
    var d = snap.exists ? snap.data() : null;
    var remoteAt = d ? Number(d.updatedAt) || 0 : 0;
    var unsynced = state.updatedAt > (state.syncedAt || 0);
    if (d && remoteAt > (state.syncedAt || 0) && !(unsynced && state.updatedAt >= remoteAt)) {
      var next = null;
      try { next = sanitize(JSON.parse(d.state)); } catch (e) { next = null; }
      if (next) {
        var changed = JSON.stringify(next.hands) !== JSON.stringify(state.hands);
        next.updatedAt = remoteAt; next.syncedAt = remoteAt;
        state = next;
        if (form.editId != null || changed) form = blankForm(form.type);
        if (state.started && ui.dialog === 'setup' && ui.draft && ui.draft.mode === 'new') { ui.dialog = null; ui.draft = null; }
        saveLocal();
        render();
        if (changed) toast('Пуля обновлена с другого устройства');
      }
    }
    if (!meta.fromCache) {
      cloud.ready = true;
      if (!ui.cloud) { ui.cloud = true; renderTop(); }
      if (state.started && state.updatedAt > Math.max(remoteAt, state.syncedAt || 0)) pushCloud();
    }
  }
  function pushCloud() {
    if (!cloud.ref || !cloud.ready || !state.started) return;
    if (cloud.writing) { cloud.dirty = true; return; }
    cloud.writing = true;
    var at = state.updatedAt, copy = JSON.parse(JSON.stringify(state));
    delete copy.syncedAt;
    cloud.ref.set({ v: 1, updatedAt: at, state: JSON.stringify(copy) }).then(function () {
      cloud.writing = false;
      state.syncedAt = Math.max(state.syncedAt || 0, at);
      saveLocal();
      if (cloud.dirty) { cloud.dirty = false; pushCloud(); }
    }, function (err) {
      cloud.writing = false; cloud.dirty = false;
      var code = err && err.code;
      if (code !== 'unavailable' && code !== 'resource_exhausted') { cloud.ready = false; ui.cloud = false; renderTop(); }
    });
  }

  /* ───────── форма → раздача ───────── */
  function editIndex() {
    if (form.editId == null) return -1;
    for (var i = 0; i < state.hands.length; i++) if (state.hands[i].id === form.editId) return i;
    return -1;
  }
  function dealer() { var i = editIndex(); return i >= 0 ? state.hands[i].dealer : state.nextDealer; }
  function handsBefore() { var i = editIndex(); return i >= 0 ? state.hands.slice(0, i) : state.hands; }

  function raspInfo() {
    var st = state.settings, d = dealer(), act = E.activePlayers(st.n, d);
    var dealerIn = st.n === 4 && st.rules.raspMode === 'mount';
    var who = dealerIn ? act.concat([d]) : act;
    var t = {}, sum = 0, unset = [];
    who.forEach(function (p) {
      var v = form.rTricks[p];
      if (v == null) { if (dealerIn && p === d) t[p] = 0; else unset.push(p); }
      else { t[p] = v; sum += v; }
    });
    var auto = null;
    if (unset.length === 1 && sum <= 10) { auto = unset[0]; t[auto] = 10 - sum; sum = 10; unset = []; }
    return { who: who, dealerIn: dealerIn, tricks: t, unset: unset, auto: auto, left: 10 - sum };
  }

  function gameShape(f, defs) {
    var st = defs.map(function (p) { return f.whist[p] || 'pass'; });
    var whisters = (st[0] === 'whist') + (st[1] === 'whist');
    var half = st.indexOf('half') >= 0;
    return { st: st, whisters: whisters, half: half, played: whisters > 0 || (f.level === 10 && !half) };
  }

  function candidate() {
    var f = form, st = state.settings, d = dealer(), act = E.activePlayers(st.n, d);
    if (f.type === 'game') {
      if (f.decl == null || act.indexOf(f.decl) < 0) return { need: 'Выберите, кто играет' };
      if (!f.level) return { need: 'Выберите контракт' };
      var defs = E.defenders(st.n, d, f.decl), sh = gameShape(f, defs);
      var h = { type: 'game', dealer: d, decl: f.decl, level: f.level, whist: {} };
      h.whist[defs[0]] = sh.st[0]; h.whist[defs[1]] = sh.st[1];
      if (sh.played) {
        h.tricks = f.tricks == null ? f.level : f.tricks;
        if (sh.whisters === 2) {
          var total = 10 - h.tricks;
          h.defTricks = {};
          h.defTricks[defs[0]] = f.defA == null ? Math.ceil(total / 2) : Math.min(f.defA, total);
        }
      }
      return { hand: h };
    }
    if (f.type === 'misere') {
      if (f.decl == null || act.indexOf(f.decl) < 0) return { need: 'Выберите, кто играет мизер' };
      return { hand: { type: 'misere', dealer: d, decl: f.decl, tricks: f.mTricks || 0 } };
    }
    if (f.type === 'raspasy') {
      var info = raspInfo();
      if (info.unset.length || info.left !== 0) return { need: 'Отметьте взятки: осталось ' + info.left };
      return { hand: { type: 'raspasy', dealer: d, tricks: info.tricks, mult: f.rMult || E.nextRaspMult(st, handsBefore()) } };
    }
    var m = f.man;
    if (m.p == null) return { need: 'Выберите игрока' };
    if (m.kind === 'whist' && (m.on == null || m.on === m.p)) return { need: 'Выберите, на кого вист' };
    if (!m.v) return { need: 'Укажите, сколько добавить или убрать' };
    return { hand: { type: 'manual', dealer: d, items: [{ kind: m.kind, p: m.p, on: m.kind === 'whist' ? m.on : null, v: m.v }] } };
  }

  function preview() {
    var c = candidate();
    if (!c.hand) return { need: c.need, entries: null };
    if (E.validate(state.settings, c.hand)) return { need: 'Проверьте взятки', entries: null };
    var hands = state.hands.slice(), idx = editIndex();
    if (idx >= 0) hands[idx] = Object.assign({}, c.hand, { id: form.editId });
    else { idx = hands.length; hands.push(c.hand); }
    return { hand: c.hand, entries: E.compute(state.settings, hands).hands[idx].entries };
  }

  function formFromHand(h) {
    var f = blankForm(h.type);
    f.editId = h.id;
    if (h.type === 'game') {
      f.decl = h.decl; f.level = h.level; f.whist = Object.assign({}, h.whist);
      f.tricks = h.tricks == null ? null : h.tricks;
      var defs = E.defenders(state.settings.n, h.dealer, h.decl);
      f.defA = h.defTricks && h.defTricks[defs[0]] != null ? h.defTricks[defs[0]] : null;
    } else if (h.type === 'misere') { f.decl = h.decl; f.mTricks = h.tricks || 0; }
    else if (h.type === 'raspasy') { f.rTricks = Object.assign({}, h.tricks); f.rMult = h.mult || 1; }
    else if (h.items && h.items[0]) f.man = Object.assign({}, h.items[0]);
    return f;
  }

  /* ───────── описания раздач ───────── */
  function describe(h) {
    if (h.type === 'game') {
      var defs = E.defenders(state.settings.n, h.dealer, h.decl);
      var st = defs.map(function (p) { return (h.whist && h.whist[p]) || 'pass'; });
      var whisters = defs.filter(function (p, i) { return st[i] === 'whist'; });
      var halfI = st.indexOf('half');
      var played = whisters.length > 0 || (h.level === 10 && halfI < 0);
      var T = h.tricks == null ? h.level : h.tricks, under = Math.max(0, h.level - T);
      var title = nm(h.decl) + ': ' + h.level + ' — ' + (!played ? 'без розыгрыша'
        : under ? 'без ' + WITHOUT[under] : 'сыграно, ' + T + ' ' + tricksWord(T));
      var sub;
      if (halfI >= 0) sub = 'Полвиста: ' + nm(defs[halfI]);
      else if (!whisters.length) sub = h.level === 10 ? 'Проверка без вистующих' : 'Оба пас';
      else if (whisters.length === 1) sub = 'Вист: ' + nm(whisters[0]);
      else {
        var a = h.defTricks && h.defTricks[defs[0]] != null ? h.defTricks[defs[0]] : Math.ceil((10 - T) / 2);
        sub = 'Вистуют оба: ' + nm(defs[0]) + ' ' + a + ', ' + nm(defs[1]) + ' ' + (10 - T - a);
      }
      return { title: title, sub: sub };
    }
    if (h.type === 'misere') {
      return { title: nm(h.decl) + ': мизер — ' + (h.tricks ? h.tricks + ' ' + tricksWord(h.tricks) : 'сыгран'), sub: '' };
    }
    if (h.type === 'raspasy') {
      var parts = [];
      for (var p = 0; p < state.settings.n; p++) if (h.tricks && h.tricks[p] != null) parts.push(nm(p) + ' ' + h.tricks[p]);
      return { title: 'Распасы' + (h.mult > 1 ? ' ×' + h.mult : ''), sub: parts.join(' · ') };
    }
    return { title: 'Запись вручную', sub: '' };
  }
  function entryWords(e) {
    var who = e.kind === 'whist' ? nm(e.p) + ' → ' + nm(e.on) : nm(e.p);
    var what = e.kind === 'pool' ? 'пуля' : e.kind === 'mount' ? 'гора' : 'висты';
    var why = e.notes.map(function (k) { return NOTE[k]; }).filter(Boolean).join(', ');
    return { who: who, what: what, why: why };
  }
  function entryLine(e) {
    var w = entryWords(e);
    return '<div class="pv ' + e.kind + '"><span class="who">' + esc(w.who) + '</span><span class="why">' + esc(w.what + (w.why ? ' · ' + w.why : '')) +
      '</span><span class="val">' + signed(e.v) + '</span></div>';
  }
  function entryShort(e) {
    var w = entryWords(e);
    return esc(w.who) + ': ' + esc(w.what) + ' <b class="' + e.kind + '">' + signed(e.v) + '</b>';
  }

  /* ───────── лист с пулей ───────── */
  function lerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
  function f1(v) { return (Math.round(v * 10) / 10).toString(); }
  function pt(p) { return f1(p[0]) + ',' + f1(p[1]); }
  function centroid(poly) {
    var a = 0, cx = 0, cy = 0;
    for (var i = 0; i < poly.length; i++) {
      var p = poly[i], q = poly[(i + 1) % poly.length], k = p[0] * q[1] - q[0] * p[1];
      a += k; cx += (p[0] + q[0]) * k; cy += (p[1] + q[1]) * k;
    }
    return [cx / (3 * a), cy / (3 * a)];
  }

  function geometry(w, h, n) {
    var mt = 46, mb = 48, ms = n === 4 ? 46 : 16;
    var x0 = ms, x1 = w - ms, y0 = mt, y1 = h - mb, W = x1 - x0, H = y1 - y0, d;
    if (W > H * 1.5) { d = (W - H * 1.5) / 2; x0 += d; x1 -= d; W = H * 1.5; }
    if (H > W * 1.15) { d = (H - W * 1.15) / 2; y0 += d; y1 -= d; H = W * 1.15; }
    var TL = [x0, y0], TR = [x1, y0], BR = [x1, y1], BL = [x0, y1], cx = (x0 + x1) / 2;
    var g = { outer: [TL, TR, BR, BL], u: Math.max(0.62, Math.min(1.3, Math.min(W, H) / 560)) };
    if (n === 3) {
      // Классическая пуля на троих: лучи из центра в нижние углы и в середину верхней стороны.
      var TM = [cx, y0], BM = [cx, y1];
      g.C = [cx, y0 + H * 0.42];
      g.spokes = [BL, BR, TM];
      g.sectors = [
        { p: 0, path: [BR, BL], main: [BR, BL], sections: [{ on: 2, a: BR, b: BM }, { on: 1, a: BM, b: BL }], tag: { x: cx, y: y1 + 31, rot: 0 } },
        { p: 1, path: [BL, TL, TM], main: [BL, TL], sections: [{ on: 0, a: BL, b: TL }, { on: 2, a: TL, b: TM }], tag: { x: x0 + W * 0.25, y: y0 - 14, rot: 0 } },
        { p: 2, path: [TM, TR, BR], main: [TR, BR], sections: [{ on: 1, a: TM, b: TR }, { on: 0, a: TR, b: BR }], tag: { x: x0 + W * 0.75, y: y0 - 14, rot: 0 } }
      ];
    } else {
      // На четверых: две диагонали, у каждого своя сторона листа.
      var cy = (y0 + y1) / 2;
      g.C = [cx, cy];
      g.spokes = [TL, TR, BR, BL];
      g.sectors = [
        { p: 0, a: BR, b: BL, on: [3, 2, 1], tag: { x: cx, y: y1 + 31, rot: 0 } },
        { p: 1, a: BL, b: TL, on: [0, 3, 2], tag: { x: x0 - 16, y: cy, rot: -90 } },
        { p: 2, a: TL, b: TR, on: [1, 0, 3], tag: { x: cx, y: y0 - 14, rot: 0 } },
        { p: 3, a: TR, b: BR, on: [2, 1, 0], tag: { x: x1 + 16, y: cy, rot: 90 } }
      ].map(function (s) {
        var m1 = lerp(s.a, s.b, 1 / 3), m2 = lerp(s.a, s.b, 2 / 3);
        return {
          p: s.p, path: [s.a, s.b], main: [s.a, s.b], tag: s.tag,
          sections: [{ on: s.on[0], a: s.a, b: m1 }, { on: s.on[1], a: m1, b: m2 }, { on: s.on[2], a: m2, b: s.b }]
        };
      });
    }
    return g;
  }

  function zoneText(c, o) {
    var u = o.u, fs = 34 * u, base = c[1] + fs * 0.34, out = '';
    var digits = String(Math.abs(o.value)).length + (o.value < 0 ? 1 : 0);
    out += '<text class="pl-lbl" x="' + f1(c[0]) + '" y="' + f1(c[1] - fs * 0.5) + '" font-size="' + f1(10.5 * u) + '">' + esc(o.label) + '</text>';
    out += '<text class="pl-num ' + o.cls + (o.value === 0 ? ' zero' : '') + (o.flash ? ' wrote' : '') + '" x="' + f1(c[0]) + '" y="' + f1(base) +
      '" font-size="' + f1(fs) + '">' + fmt(o.value) + '</text>';
    if (o.delta) {
      out += '<text class="pl-delta ' + o.cls + (o.pending ? ' pending' : '') + '" x="' + f1(c[0] + digits * fs * 0.21 + 5 * u) + '" y="' + f1(base) +
        '" font-size="' + f1(20 * u) + '">' + signed(o.delta) + '</text>';
    }
    if (o.chain && o.chain.length) {
      out += '<text class="pl-chain" x="' + f1(c[0]) + '" y="' + f1(base + 17 * u) + '" font-size="' + f1(16 * u) + '">' +
        o.chain.map(fmt).join(' · ') + ' ·</text>';
    }
    return out;
  }
  function prevTotals(log, k) { return log.slice(Math.max(0, log.length - 1 - k), Math.max(0, log.length - 1)); }

  function renderSheet() {
    var host = $('#sheet'), w = host.clientWidth, h = host.clientHeight;
    if (w < 160 || h < 160) return;
    var n = state.settings.n, g = geometry(w, h, n), C = g.C, u = g.u, d = dealer();
    function sc(p, s) { return lerp(C, p, s); }
    function seg(a, b, cls) { return '<line class="' + cls + '" x1="' + f1(a[0]) + '" y1="' + f1(a[1]) + '" x2="' + f1(b[0]) + '" y2="' + f1(b[1]) + '"/>'; }

    // Что показать рядом с числами: будущую запись (пока раздача набирается) или последнюю записанную.
    var deltas = {}, pending = false, last = R.hands[R.hands.length - 1];
    var src = PV && PV.entries && PV.entries.length ? (pending = true, PV.entries) : last ? last.entries : [];
    src.forEach(function (e) { deltas[e.kind + ':' + e.p + ':' + (e.on == null ? '' : e.on)] = e.v; });
    var flash = ui.flash || {};
    var bal = state.hands.length ? E.settle(state.settings, R).total : null;

    var lines = '<path class="pl-line" d="M' + g.outer.map(pt).join('L') + 'Z"/>';
    g.spokes.forEach(function (s) { lines += seg(C, s, 'pl-line'); });
    var sel = '', texts = '', hits = '', tags = '';
    var picked = form.type === 'manual' ? form.man.p : (form.type === 'game' || form.type === 'misere') ? form.decl : null;

    g.sectors.forEach(function (s) {
      var p = s.p, a = s.main[0], b = s.main[1], k;
      [S1, S2].forEach(function (z) {
        lines += '<polyline class="pl-thin" points="' + s.path.map(function (q) { return pt(sc(q, z)); }).join(' ') + '"/>';
      });
      s.sections.slice(1).forEach(function (x) { lines += seg(sc(x.a, S2), x.a, 'pl-thin'); });
      if (picked === p) sel += '<polygon class="pl-sel" points="' + [C].concat(s.path).map(pt).join(' ') + '"/>';

      k = 'mount:' + p + ':';
      texts += zoneText(centroid([C, sc(a, S1), sc(b, S1)]), {
        u: u, label: 'ГОРА', value: R.mount[p], cls: 'mount', chain: prevTotals(R.mountLog[p], 2),
        delta: deltas[k], pending: pending, flash: flash[k]
      });
      k = 'pool:' + p + ':';
      texts += zoneText(centroid([sc(a, S2), sc(b, S2), sc(b, S1), sc(a, S1)]), {
        u: u, label: R.closed[p] ? 'ПУЛЯ ЗАКРЫТА' : 'ПУЛЯ', value: R.pool[p], cls: 'pool', chain: prevTotals(R.poolLog[p], 2),
        delta: deltas[k], pending: pending, flash: flash[k]
      });
      s.sections.forEach(function (x) {
        k = 'whist:' + p + ':' + x.on;
        texts += zoneText(centroid([x.a, x.b, sc(x.b, S2), sc(x.a, S2)]), {
          u: u, label: '→ ' + short(nm(x.on), 9).toUpperCase(), value: R.whist[p][x.on], cls: 'whist',
          chain: prevTotals(R.whistLog[p][x.on], 2), delta: deltas[k], pending: pending, flash: flash[k]
        });
      });

      var t = s.tag;
      tags += '<text class="pl-name" transform="translate(' + f1(t.x) + ' ' + f1(t.y) + ') rotate(' + t.rot + ')" font-size="' + f1(27 * u) + '">' +
        '<tspan>' + esc(short(nm(p), 12)) + '</tspan>' +
        (bal ? '<tspan class="pl-bal ' + (bal[p] > 0 ? 'plus' : bal[p] < 0 ? 'minus' : '') + '" dx="9" font-size="' + f1(14 * u) + '">' + signed(bal[p]) + '</tspan>' : '') +
        (p === d ? '<tspan class="pl-deal" dx="9" font-size="' + f1(11.5 * u) + '">СДАЁТ</tspan>' : '') + '</text>';
      hits += '<polygon class="pl-hit" data-action="pick-player" data-p="' + p + '" points="' + [C].concat(s.path).map(pt).join(' ') + '"><title>' + esc(nm(p)) + '</title></polygon>';
    });

    var r = 21 * u;
    host.innerHTML =
      '<svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Пуля: гора, пуля и висты каждого игрока">' +
      '<defs><filter id="wob" x="-3%" y="-3%" width="106%" height="106%"><feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="2" seed="7" result="n"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" xChannelSelector="R" yChannelSelector="G"/></filter></defs>' +
      sel + '<g filter="url(#wob)">' + lines + '</g>' +
      '<circle class="pl-hub" cx="' + f1(C[0]) + '" cy="' + f1(C[1]) + '" r="' + f1(r) + '"/>' +
      '<text class="pl-hubtext" x="' + f1(C[0]) + '" y="' + f1(C[1] + r * 0.36) + '" font-size="' + f1(r * 1.15) + '">' + state.settings.pool + '</text>' +
      texts + tags + hits + '</svg>';
    ui.flash = null;
  }

  /* ───────── шапка ───────── */
  function renderTop() {
    var st = state.settings;
    var meta = CONV[st.conv].name + ' · ' + (st.rules.poolMode === 'sum'
      ? 'до суммы ' + st.pool * st.n + ', сейчас ' + R.poolTotal
      : 'пуля до ' + st.pool);
    var where = ui.cloud ? 'сохраняется в Claude' : ui.storage ? 'сохраняется на этом устройстве' : '';
    $('#meta').innerHTML = esc(meta) + ' · ' + (where ? esc(where) : '<span class="warn">не сохраняется: не закрывайте страницу</span>');
    $('#hist-count').textContent = state.hands.length;
  }

  /* ───────── панель ввода ───────── */
  function chip(label, action, attrs, pressed, cls, disabled) {
    return '<button type="button" class="chip' + (cls ? ' ' + cls : '') + '" data-action="' + action + '" ' + (attrs || '') +
      ' aria-pressed="' + (pressed ? 'true' : 'false') + '"' + (disabled ? ' disabled' : '') + '>' + label + '</button>';
  }
  function segBtn(label, action, attrs, pressed) {
    return '<button type="button" data-action="' + action + '" ' + (attrs || '') + ' aria-pressed="' + (pressed ? 'true' : 'false') + '">' + label + '</button>';
  }
  function row(label, body) { return '<div class="row"><div class="lab">' + label + '</div>' + body + '</div>'; }
  /* Игроки всегда стоят в одном порядке, чтобы палец помнил место; сдающий вчетвером недоступен. */
  function whoChips(act, picked) {
    var out = '';
    for (var p = 0; p < state.settings.n; p++) out += chip(esc(nm(p)), 'pick-player', 'data-p="' + p + '"', picked === p, '', act.indexOf(p) < 0);
    return '<div class="chips">' + out + '</div>';
  }
  function byIndex(a, b) { return a - b; }

  function gameFields(d, act) {
    var f = form, n = state.settings.n, h = '', v;
    h += row('Кто играет', whoChips(act, f.decl));
    h += row('Контракт', '<div class="chips big">' + [6, 7, 8, 9, 10].map(function (l) {
      return chip(l, 'set-level', 'data-v="' + l + '"', f.level === l);
    }).join('') + '</div>');
    if (f.decl == null || act.indexOf(f.decl) < 0 || !f.level) return h;

    var defs = E.defenders(n, d, f.decl), sh = gameShape(f, defs);
    h += row('Вист', defs.slice().sort(byIndex).map(function (p) {
      var i = defs.indexOf(p), at = 'data-p="' + p + '" data-v=';
      return '<div class="wrow"><span class="wname">' + esc(nm(p)) + '</span><div class="seg">' +
        segBtn('Пас', 'set-whist', at + '"pass"', sh.st[i] === 'pass') +
        segBtn('Вист', 'set-whist', at + '"whist"', sh.st[i] === 'whist') +
        (f.level <= 7 ? segBtn('½ виста', 'set-whist', at + '"half"', sh.st[i] === 'half') : '') +
        '</div></div>';
    }).join(''));
    if (!sh.played) {
      return h + '<p class="hint">' + (sh.half ? 'Полвиста: игра засчитана без розыгрыша.' : 'Оба пас: игра засчитана без розыгрыша.') + '</p>';
    }

    var T = f.tricks == null ? f.level : f.tricks, under = Math.max(0, f.level - T), chips = '';
    for (v = 0; v <= 10; v++) chips += chip(v, 'set-tricks', 'data-v="' + v + '"', T === v, v < f.level ? 'under' : '');
    h += row('Взял ' + esc(nm(f.decl)) + (under ? '<em class="bad">без ' + WITHOUT[under] + '</em>' : '<em class="ok">сыграно</em>'),
      '<div class="chips tight">' + chips + '</div>');
    if (f.level === 10 && !sh.whisters) h += '<p class="hint">Десятерная без вистующих проверяется: отметьте, сколько взято на самом деле.</p>';
    if (sh.whisters === 2) {
      var total = 10 - T, a = f.defA == null ? Math.ceil(total / 2) : Math.min(f.defA, total);
      chips = '';
      for (v = 0; v <= total; v++) chips += chip(v, 'set-defa', 'data-v="' + v + '"', a === v);
      h += row('Из ' + total + ' взял ' + esc(nm(defs[0])) + '<em>' + esc(nm(defs[1])) + ' — ' + (total - a) + '</em>',
        '<div class="chips tight">' + chips + '</div>');
    }
    return h;
  }

  function misereFields(act) {
    var f = form, t = f.mTricks || 0, chips = '';
    var h = row('Кто играет мизер', whoChips(act, f.decl));
    for (var v = 0; v <= 10; v++) chips += chip(v, 'set-mtricks', 'data-v="' + v + '"', t === v, v > 0 ? 'under' : '');
    h += row('Взял взяток' + (t ? '<em class="bad">' + t + ' ' + tricksWord(t) + ' — в гору</em>' : '<em class="ok">сыгран</em>'),
      '<div class="chips tight">' + chips + '</div>');
    return h;
  }

  function raspFields(d) {
    var st = state.settings, f = form, info = raspInfo(), h = '';
    var done = !info.unset.length && info.left === 0;
    h += '<div class="lab">Кто сколько взял<em class="' + (done ? 'ok' : info.left < 0 ? 'bad' : '') + '">' +
      (done ? 'все 10 взяток отмечены' : 'осталось ' + info.left) + '</em></div>';
    info.who.slice().sort(byIndex).forEach(function (p) {
      var isDealer = info.dealerIn && p === d, max = isDealer ? 2 : 10, others = 0, chips = '';
      info.who.forEach(function (q) { if (q !== p) others += f.rTricks[q] || 0; });
      for (var v = 0; v <= max; v++) {
        chips += chip(v, 'set-rtricks', 'data-p="' + p + '" data-v="' + v + '"', f.rTricks[p] === v,
          f.rTricks[p] == null && info.auto === p && info.tricks[p] === v ? 'auto' : '', v > 10 - others);
      }
      h += row(esc(nm(p)) + (isDealer ? '<em>сдающий: взятки прикупа</em>' : ''), '<div class="chips tight">' + chips + '</div>');
    });
    var auto = E.nextRaspMult(st, handsBefore()), mult = f.rMult || auto;
    if (st.rules.raspProg.length > 1 || mult > 1) {
      var opts = [1, 2, 3, 4].filter(function (x) { return x <= 3 || st.rules.raspProg.indexOf(4) >= 0; });
      var streak = E.raspStreak(handsBefore());
      h += row('Цена распасов' + '<em>' + (streak ? streak + 1 + '-е подряд' : 'первые') + '</em>', '<div class="chips">' + opts.map(function (x) {
        return chip('×' + x, 'set-rmult', 'data-v="' + x + '"', mult === x);
      }).join('') + '</div>');
    }
    h += '<p class="hint">' + (st.rules.raspMode === 'whist'
      ? 'Взявший меньше всех пишет на остальных по ' + st.rules.raspCost * mult + ' вистов за каждую их взятку.'
      : 'Взятка — ' + st.rules.raspCost * mult + ' в гору; без взяток — ' + st.rules.raspZeroPool * mult + ' в пулю.') + '</p>';
    return h;
  }

  function manualFields() {
    var m = form.man, n = state.settings.n, h = '', p, where = '';
    var who = '';
    for (p = 0; p < n; p++) who += chip(esc(nm(p)), 'pick-player', 'data-p="' + p + '"', m.p === p);
    h += row('Кому', '<div class="chips">' + who + '</div>');
    where += chip('Пуля', 'man-kind', 'data-kind="pool"', m.kind === 'pool');
    where += chip('Гора', 'man-kind', 'data-kind="mount"', m.kind === 'mount');
    h += row('Куда', '<div class="chips">' + where + '</div>');
    if (m.p != null) {
      var on = '';
      for (p = 0; p < n; p++) if (p !== m.p) on += chip('→ ' + esc(nm(p)), 'man-kind', 'data-kind="whist" data-on="' + p + '"', m.kind === 'whist' && m.on === p);
      h += row('или висты на', '<div class="chips">' + on + '</div>');
    }
    h += row('Сколько', '<div class="amount">' +
      chip('−10', 'man-add', 'data-d="-10"') + chip('−1', 'man-add', 'data-d="-1"') +
      '<output>' + signed(m.v) + '</output>' +
      chip('+1', 'man-add', 'data-d="1"') + chip('+10', 'man-add', 'data-d="10"') + '</div>');
    h += '<p class="hint">Для домашних правил и поправок. Запись ложится в историю отдельной строкой; минус уменьшает число на листе.</p>';
    return h;
  }

  function renderEntry() {
    var host = $('#entry'), old = host.querySelector('.entry-scroll'), top = old ? old.scrollTop : 0;
    var st = state.settings, d = dealer(), act = E.activePlayers(st.n, d), f = form;
    var ei = editIndex(), editing = ei >= 0, no = editing ? ei + 1 : state.hands.length + 1;
    var h = '<div class="entry-scroll">';
    h += '<div class="entry-head"><h2>Раздача ' + no + (editing ? ': исправление' : '') + '</h2>' +
      '<button type="button" class="dealer" data-action="cycle-dealer"' + (editing ? ' disabled' : '') +
      ' aria-label="Сдаёт ' + esc(nm(d)) + '. Нажмите, чтобы передать сдачу дальше"><span>сдаёт</span><b>' + esc(nm(d)) + '</b>' + (editing ? '' : ICON_CYCLE) + '</button></div>';
    if (R.over && !editing) {
      h += '<div class="banner"><span>Пуля закрыта</span><button type="button" class="tool" data-action="open-settle">Открыть расчёт</button></div>';
    }
    h += '<div class="seg" role="group" aria-label="Что сыграли">' +
      segBtn('Игра', 'set-type', 'data-type="game"', f.type === 'game') +
      segBtn('Мизер', 'set-type', 'data-type="misere"', f.type === 'misere') +
      segBtn('Распасы', 'set-type', 'data-type="raspasy"', f.type === 'raspasy') +
      segBtn('Вручную', 'set-type', 'data-type="manual"', f.type === 'manual') + '</div>';
    h += f.type === 'game' ? gameFields(d, act) : f.type === 'misere' ? misereFields(act) : f.type === 'raspasy' ? raspFields(d) : manualFields();
    if (PV.entries) {
      h += '<div class="preview"><div class="lab">Запишется</div>' +
        (PV.entries.length ? PV.entries.map(entryLine).join('') : '<p class="hint">Записи не изменятся.</p>') + '</div>';
    }
    var foot = ui.note
      ? '<p class="need done"><span>' + esc(ui.note.text) + '</span>' +
        (ui.note.undoId != null ? '<button type="button" class="link" data-action="undo" data-id="' + ui.note.undoId + '">Отменить</button>' : '') + '</p>'
      : PV.entries ? '' : '<p class="need">' + esc(PV.need) + '</p>';
    h += '</div><div class="entry-foot">' + foot + '<div class="foot-row">' +
      (editing ? '<button type="button" class="ghost" data-action="cancel-edit">Отмена</button>' : '') +
      '<button type="button" class="primary" data-action="commit"' + (PV.entries ? '' : ' disabled') + '>' +
      (editing ? 'Сохранить раздачу' : 'Записать раздачу') + '</button></div></div>';
    host.innerHTML = h;
    host.querySelector('.entry-scroll').scrollTop = top;
  }

  /* ───────── окна ───────── */
  var X_BTN = '<button type="button" class="x" data-action="close-dialog" aria-label="Закрыть">×</button>';

  function ruleSummary(d) {
    var r = d.rules, two = r.whistMult === 2;
    return [
      'Вист за взятку — ' + (two ? 'двойная цена игры (4, 8, 12, 16, 20).' : 'цена игры (2, 4, 6, 8, 10).'),
      'Ремиз — в гору ' + (r.mountMult === 2 ? 'двойная цена игры' : 'цена игры') + ' за каждую недобранную взятку; несыгранный мизер — ' + 10 * r.mountMult + ' за взятку.',
      'Премия за ремиз — ' + (r.consolation === 'flat10' ? '10 вистов' : 'как вист') + ' за взятку, пишут все остальные' + (d.n === 4 ? ', включая сдающего.' : '.'),
      r.raspMode === 'whist'
        ? 'Распасы — взявший меньше всех пишет ' + r.raspCost + ' вистов за каждую взятку соперников; без взяток — ' + r.raspZeroPool + ' в пулю.'
        : 'Распасы — ' + r.raspCost + ' в гору за взятку; без взяток — ' + r.raspZeroPool + ' в пулю.',
      r.poolMode === 'sum'
        ? 'Пуля общая: закрытия и помощи нет, играют до суммы ' + d.pool * d.n + '.'
        : 'Закрывший пулю отдаёт излишек помощью игроку с наибольшей пулей и пишет на него ' + r.poolPoint + ' вистов за очко; если помогать некому — списывает с горы.',
      'В расчёте очко пули — ' + r.poolPoint + ' вистов, очко горы — 10.'
    ];
  }

  function setupDialog() {
    var d = ui.draft, isNew = d.mode === 'new', h, i;
    h = '<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title" tabindex="-1"><div class="dlg-head"><h2 id="dlg-title">' +
      (isNew ? 'Новая пуля' : 'Правила и имена') + '</h2>' + (state.started ? X_BTN : '') + '</div><div class="dlg-body">';
    if (isNew) {
      h += row('Игроков', '<div class="chips">' + chip('Трое', 'draft-n', 'data-v="3"', d.n === 3) + chip('Четверо', 'draft-n', 'data-v="4"', d.n === 4) + '</div>');
    }
    var names = '';
    for (i = 0; i < d.n; i++) {
      names += '<div class="namefield"><input id="name-' + i + '" data-name="' + i + '" type="text" value="' + esc(d.names[i]) + '" maxlength="' + MAX_NAME +
        '" autocomplete="off" autocapitalize="words" spellcheck="false" aria-label="Имя игрока ' + (i + 1) + '">' +
        (isNew ? '<button type="button" class="mini" data-action="draft-dealer" data-p="' + i + '" aria-pressed="' + (d.firstDealer === i) + '">сдаёт первым</button>' : '') + '</div>';
    }
    h += row(isNew ? 'Имена по часовой стрелке' : 'Имена', '<div class="names">' + names + '</div>');
    h += row('Конвенция', '<div class="chips">' + Object.keys(CONV).map(function (k) {
      return chip(CONV[k].name, 'draft-conv', 'data-v="' + k + '"', d.conv === k);
    }).join('') + '</div><p class="hint">' + CONV[d.conv].hint + '</p>');
    h += row(d.rules.poolMode === 'sum' ? 'Пуля до, на каждого' : 'Пуля до',
      '<div class="pool-row"><div class="chips">' + [10, 20, 30, 50].map(function (v) {
        return chip(v, 'draft-pool', 'data-v="' + v + '"', d.pool === v);
      }).join('') + '</div><div class="stepper">' + chip('−', 'draft-pool-step', 'data-d="-2" aria-label="Меньше"') +
      '<output>' + d.pool + '</output>' + chip('+', 'draft-pool-step', 'data-d="2" aria-label="Больше"') + '</div></div>');
    h += '<button type="button" class="more" data-action="draft-adv" aria-expanded="' + d.adv + '">' + (d.adv ? 'Скрыть тонкости правил' : 'Тонкости правил') + '</button>';
    if (d.adv) {
      h += row('Недобор виста', '<div class="chips">' +
        chip('Ответственный', 'draft-rule', 'data-k="responsible" data-v="1"', d.rules.responsible) +
        chip('Полуответственный', 'draft-rule', 'data-k="responsible" data-v="0"', !d.rules.responsible) + '</div>');
      h += row('Ремиз при одном вистующем', '<div class="chips">' +
        chip('Жлобский вист', 'draft-rule', 'data-k="gentleman" data-v="0"', !d.rules.gentleman) +
        chip('Джентльменский', 'draft-rule', 'data-k="gentleman" data-v="1"', d.rules.gentleman) + '</div>');
      h += row('Распасы подряд', '<div class="chips">' + PROGS.map(function (o, k) {
        return chip(o.t, 'draft-prog', 'data-v="' + k + '"', JSON.stringify(o.v) === JSON.stringify(d.rules.raspProg));
      }).join('') + '</div>');
      h += '<ul class="rules-list">' + ruleSummary(d).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>';
    }
    if (!isNew && state.hands.length) h += '<p class="note">Смена правил пересчитывает всю пулю с первой раздачи.</p>';
    if (isNew && state.started && state.hands.length) {
      h += '<p class="note warn">Текущая пуля (' + state.hands.length + ' ' + plural(state.hands.length, 'раздача', 'раздачи', 'раздач') + ') будет стёрта.</p>';
    }
    h += '</div><div class="dlg-foot"><button type="button" class="primary" data-action="' + (isNew ? 'start-game' : 'save-settings') + '">' +
      (isNew ? 'Начать пулю' : 'Готово') + '</button></div></div>';
    return h;
  }

  function historyDialog() {
    var h = '<div class="dialog drawer" role="dialog" aria-modal="true" aria-labelledby="dlg-title" tabindex="-1"><div class="dlg-head"><h2 id="dlg-title">История раздач</h2>' + X_BTN + '</div><div class="dlg-body">';
    if (!state.hands.length) h += '<p class="empty">Пока ни одной раздачи. Первую запишите на панели «Раздача 1».</p>';
    else {
      h += '<ol class="hist" id="history-list">';
      for (var i = state.hands.length - 1; i >= 0; i--) {
        var hd = state.hands[i], ds = describe(hd), ent = R.hands[i].entries;
        h += '<li><div class="h-top"><span class="h-no">' + (i + 1) + '</span><span class="h-title">' + esc(ds.title) + '</span></div>' +
          (ds.sub ? '<div class="h-sub">' + esc(ds.sub) + '</div>' : '') +
          '<div class="h-ent">' + (ent.length ? ent.map(entryShort).join(' · ') : 'Без записей') + '</div><div class="h-act">' +
          (ui.askDelete === hd.id
            ? '<button type="button" class="mini danger" data-action="hand-delete-yes" data-id="' + hd.id + '">Да, удалить</button><button type="button" class="mini" data-action="hand-delete-no">Оставить</button>'
            : '<button type="button" class="mini" data-action="hand-edit" data-id="' + hd.id + '">Изменить</button><button type="button" class="mini" data-action="hand-delete" data-id="' + hd.id + '">Удалить</button>') +
          '</div></li>';
      }
      h += '</ol>';
    }
    return h + '</div></div>';
  }

  function parseRate(v) {
    var x = parseFloat(String(v == null ? '' : v).replace(',', '.'));
    return isFinite(x) && x > 0 ? x : null;
  }
  function settleTable() {
    var st = state.settings, r = E.settle(st, R), rate = parseRate(st.rate), h, p;
    h = '<table class="settle"><thead><tr><th scope="col">Игрок</th><th scope="col">Пуля</th><th scope="col">Гора</th><th scope="col">Висты</th><th scope="col">Итог</th>' +
      (rate ? '<th scope="col">Деньги</th>' : '') + '</tr></thead><tbody>';
    for (p = 0; p < st.n; p++) {
      var cls = r.total[p] > 0 ? 'plus' : r.total[p] < 0 ? 'minus' : '';
      h += '<tr><td>' + esc(nm(p)) + '</td>' +
        '<td>' + R.pool[p] + '<small>' + signed(r.poolPart[p]) + '</small></td>' +
        '<td>' + R.mount[p] + '<small>' + signed(r.mountPart[p]) + '</small></td>' +
        '<td>' + signed(r.whistPart[p]) + '</td>' +
        '<td class="total ' + cls + '">' + signed(r.total[p]) + '</td>' +
        (rate ? '<td class="' + cls + '">' + signed(Math.round(r.total[p] * rate * 100) / 100) + '</td>' : '') + '</tr>';
    }
    return h + '</tbody></table>';
  }
  function settleDialog() {
    var st = state.settings, n = st.n, status;
    if (!state.hands.length) status = 'Раздач пока нет, поэтому у всех по нулям.';
    else if (R.over) status = 'Пуля закрыта, это окончательный расчёт.';
    else if (st.rules.poolMode === 'sum') status = 'Пуля не доиграна: сумма ' + R.poolTotal + ' из ' + st.pool * n + '. Так выглядел бы расчёт, если закончить сейчас.';
    else status = 'Пуля ещё не закрыта. Так выглядел бы расчёт, если закончить сейчас.';
    return '<div class="dialog wide" role="dialog" aria-modal="true" aria-labelledby="dlg-title" tabindex="-1"><div class="dlg-head"><h2 id="dlg-title">Расчёт</h2>' + X_BTN +
      '</div><div class="dlg-body"><p class="note">' + esc(status) + '</p>' +
      '<div class="tablewrap" id="settle-table">' + settleTable() + '</div>' +
      '<p class="note">Итог в вистах. Очко пули — плюс ' + st.rules.poolPoint + ' вистов, очко горы — минус 10; и пуля, и гора считаются от среднего по столу (мелкая строка под числом). Это то же самое, что амнистия и делёж горы на всех.</p>' +
      '<div class="rate"><label for="rate">Цена виста</label><input id="rate" type="text" inputmode="decimal" autocomplete="off" maxlength="8" placeholder="например, 1" value="' + esc(st.rate) + '">' +
      '<span class="note">Необязательно: добавит столбец с деньгами.</span></div>' +
      '</div><div class="dlg-foot"><button type="button" class="primary" data-action="copy-settle">Скопировать итог</button></div></div>';
  }
  function settleText() {
    var st = state.settings, r = E.settle(st, R), rate = parseRate(st.rate), out = [];
    out.push('Пуля, ' + CONV[st.conv].name + ', до ' + st.pool + '. Раздач: ' + state.hands.length);
    for (var p = 0; p < st.n; p++) {
      out.push(nm(p) + ': ' + signed(r.total[p]) + (rate ? ' (' + signed(Math.round(r.total[p] * rate * 100) / 100) + ')' : '') +
        ' — пуля ' + R.pool[p] + ', гора ' + R.mount[p] + ', висты ' + signed(r.whistPart[p]));
    }
    return out.join('\n');
  }

  function renderDialog() {
    var root = $('#dialog-root');
    if (!ui.dialog) { root.innerHTML = ''; return; }
    var body = root.querySelector('.dlg-body'), top = body ? body.scrollTop : 0;
    root.innerHTML = '<div class="scrim" data-action="scrim"></div>' +
      (ui.dialog === 'setup' ? setupDialog() : ui.dialog === 'history' ? historyDialog() : settleDialog());
    body = root.querySelector('.dlg-body');
    if (body) body.scrollTop = top;
  }
  function openDialog(name) {
    ui.dialog = name; ui.askDelete = null;
    $('#dialog-root').innerHTML = '';
    renderDialog();
    var dlg = $('#dialog-root .dialog');
    if (dlg) dlg.focus({ preventScroll: true });
  }
  function closeDialog() {
    if (ui.dialog === 'setup' && !state.started) return;
    ui.dialog = null; ui.draft = null; ui.askDelete = null;
    renderDialog();
  }
  function openSetup(mode) {
    var s = state.settings;
    ui.draft = {
      mode: mode, n: s.n, names: s.names.slice(), conv: s.conv, pool: s.pool, rules: E.clone(s.rules),
      firstDealer: 0, adv: false
    };
    openDialog('setup');
  }
  function draftNames() {
    var d = ui.draft, out = [];
    for (var i = 0; i < 4; i++) out.push((d.names[i] || '').trim().slice(0, MAX_NAME) || ('Игрок ' + (i + 1)));
    return out;
  }

  function toast(text, undoId) {
    clearTimeout(toastTimer);
    $('#toast-root').innerHTML = '<div class="toast"><span>' + esc(text) + '</span>' +
      (undoId != null ? '<button type="button" data-action="undo" data-id="' + undoId + '">Отменить</button>' : '') + '</div>';
    toastTimer = setTimeout(function () { $('#toast-root').innerHTML = ''; }, undoId != null ? 8000 : 2800);
  }

  /* Подтверждение записи с кнопкой отмены — прямо над «Записать», под тем же пальцем. */
  function note(text, undoId) {
    clearTimeout(noteTimer);
    ui.note = { text: text, undoId: undoId == null ? null : undoId };
    noteTimer = setTimeout(function () { ui.note = null; if (state) renderEntry(); }, undoId != null ? 9000 : 3500);
    renderEntry();
  }

  /* ───────── общий цикл ───────── */
  function render() {
    R = E.compute(state.settings, state.hands);
    PV = preview();
    renderTop();
    renderSheet();
    renderEntry();
    renderDialog();
  }

  function removeHand(id) {
    var i = -1;
    state.hands.forEach(function (h, k) { if (h.id === id) i = k; });
    if (i < 0) return false;
    var h = state.hands[i];
    if (i === state.hands.length - 1) state.nextDealer = h.dealer;
    state.hands.splice(i, 1);
    if (form.editId === id) form = blankForm();
    return true;
  }

  var actions = {
    'set-type': function (ds) { form.type = ds.type; },
    'pick-player': function (ds) {
      var p = Number(ds.p), m = form.man;
      if (form.type === 'manual') {
        m.p = p;
        if (m.on === p) { m.on = null; m.kind = 'pool'; }
      } else if (form.type === 'game' || form.type === 'misere') {
        if (E.activePlayers(state.settings.n, dealer()).indexOf(p) < 0) { toast(nm(p) + ' сдаёт и в этой раздаче не играет'); return false; }
        if (form.decl !== p) { form.decl = p; form.whist = {}; form.defA = null; }
      } else return false;
    },
    'set-level': function (ds) {
      form.level = Number(ds.v); form.tricks = null; form.defA = null;
      if (form.level > 7) Object.keys(form.whist).forEach(function (k) { if (form.whist[k] === 'half') form.whist[k] = 'pass'; });
    },
    'set-whist': function (ds) {
      var p = Number(ds.p), defs = E.defenders(state.settings.n, dealer(), form.decl), other = defs[0] === p ? defs[1] : defs[0];
      form.whist[p] = ds.v;
      if (ds.v === 'half') form.whist[other] = 'pass';
      if (ds.v === 'whist' && form.whist[other] === 'half') form.whist[other] = 'pass';
      form.defA = null;
    },
    'set-tricks': function (ds) { form.tricks = Number(ds.v); form.defA = null; },
    'set-defa': function (ds) { form.defA = Number(ds.v); },
    'set-mtricks': function (ds) { form.mTricks = Number(ds.v); },
    'set-rtricks': function (ds) {
      var p = Number(ds.p), v = Number(ds.v);
      if (form.rTricks[p] === v) delete form.rTricks[p]; else form.rTricks[p] = v;
    },
    'set-rmult': function (ds) { form.rMult = Number(ds.v); },
    'man-kind': function (ds) { form.man.kind = ds.kind; form.man.on = ds.on == null ? null : Number(ds.on); },
    'man-add': function (ds) { form.man.v = clampInt(form.man.v + Number(ds.d), -999, 999, 0); },
    'cycle-dealer': function () {
      state.nextDealer = (state.nextDealer + 1) % state.settings.n;
      form.decl = null; form.whist = {}; form.rTricks = {}; form.defA = null;
      touch();
    },
    'commit': function () {
      var c = preview();
      if (!c.entries) return false;
      var idx = editIndex(), hand = c.hand, flash = {};
      c.entries.forEach(function (e) { flash[e.kind + ':' + e.p + ':' + (e.on == null ? '' : e.on)] = true; });
      if (idx >= 0) {
        hand.id = form.editId;
        state.hands[idx] = hand;
        form = blankForm();
        touch(); ui.flash = flash; render();
        note('Раздача ' + (idx + 1) + ' исправлена');
      } else {
        hand.id = state.seq++;
        state.hands.push(hand);
        state.nextDealer = (hand.dealer + 1) % state.settings.n;
        form = blankForm();
        touch(); ui.flash = flash; render();
        note('Раздача ' + state.hands.length + ' записана', hand.id);
      }
      return false;
    },
    'cancel-edit': function () { form = blankForm(); },
    'undo': function (ds) {
      if (removeHand(Number(ds.id))) { touch(); ui.note = null; render(); note('Запись отменена'); }
      return false;
    },
    'open-history': function () { openDialog('history'); return false; },
    'open-settle': function () { openDialog('settle'); return false; },
    'open-settings': function () { openSetup('edit'); return false; },
    'open-new': function () { openSetup('new'); return false; },
    'close-dialog': function () { closeDialog(); return false; },
    'scrim': function () { closeDialog(); return false; },
    'hand-edit': function (ds) {
      var id = Number(ds.id), h = state.hands.filter(function (x) { return x.id === id; })[0];
      if (!h) return false;
      form = formFromHand(h);
      ui.dialog = null; ui.askDelete = null;
    },
    'hand-delete': function (ds) { ui.askDelete = Number(ds.id); renderDialog(); return false; },
    'hand-delete-no': function () { ui.askDelete = null; renderDialog(); return false; },
    'hand-delete-yes': function (ds) {
      ui.askDelete = null;
      if (removeHand(Number(ds.id))) touch();
    },
    'draft-n': function (ds) { ui.draft.n = Number(ds.v) === 4 ? 4 : 3; if (ui.draft.firstDealer >= ui.draft.n) ui.draft.firstDealer = 0; renderDialog(); return false; },
    'draft-dealer': function (ds) { ui.draft.firstDealer = Number(ds.p); renderDialog(); return false; },
    'draft-conv': function (ds) {
      if (!E.PRESETS[ds.v]) return false;
      ui.draft.conv = ds.v; ui.draft.rules = E.clone(E.PRESETS[ds.v]);
      renderDialog(); return false;
    },
    'draft-pool': function (ds) { ui.draft.pool = clampInt(ds.v, 2, 999, 20); renderDialog(); return false; },
    'draft-pool-step': function (ds) { ui.draft.pool = clampInt(ui.draft.pool + Number(ds.d), 2, 999, 20); renderDialog(); return false; },
    'draft-adv': function () { ui.draft.adv = !ui.draft.adv; renderDialog(); return false; },
    'draft-rule': function (ds) { ui.draft.rules[ds.k === 'gentleman' ? 'gentleman' : 'responsible'] = ds.v === '1'; renderDialog(); return false; },
    'draft-prog': function (ds) { var o = PROGS[Number(ds.v)]; if (o) ui.draft.rules.raspProg = o.v.slice(); renderDialog(); return false; },
    'start-game': function () {
      var d = ui.draft, s = freshState();
      s.started = true;
      s.settings = { n: d.n, names: draftNames(), conv: d.conv, pool: d.pool, rules: E.clone(d.rules), rate: state.settings.rate || '' };
      s.nextDealer = clampInt(d.firstDealer, 0, d.n - 1, 0);
      s.syncedAt = state.syncedAt || 0;
      s.updatedAt = state.updatedAt || 0;
      state = s; form = blankForm();
      ui.dialog = null; ui.draft = null;
      touch();
    },
    'save-settings': function () {
      var d = ui.draft, s = state.settings;
      s.names = draftNames(); s.conv = d.conv; s.pool = d.pool; s.rules = E.clone(d.rules);
      ui.dialog = null; ui.draft = null;
      touch();
    },
    'copy-settle': function () {
      var text = settleText();
      try {
        navigator.clipboard.writeText(text).then(function () { toast('Итог скопирован'); }, function () { toast('Не получилось скопировать: выделите таблицу вручную'); });
      } catch (e) { toast('Не получилось скопировать: выделите таблицу вручную'); }
      return false;
    }
  };

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target.closest('[data-action]') : null;
    if (!t || t.disabled) return;
    var fn = actions[t.getAttribute('data-action')];
    if (!fn) return;
    var ds = {};
    for (var i = 0; i < t.attributes.length; i++) {
      var a = t.attributes[i];
      if (a.name.indexOf('data-') === 0) ds[a.name.slice(5)] = a.value;
    }
    if (fn(ds) !== false) render();
  });
  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t.getAttribute && t.getAttribute('data-name') != null && ui.draft) ui.draft.names[Number(t.getAttribute('data-name'))] = t.value;
    else if (t.id === 'rate') {
      state.settings.rate = t.value.slice(0, 8);
      var box = $('#settle-table');
      if (box) box.innerHTML = settleTable();
    }
  });
  document.addEventListener('change', function (ev) { if (ev.target.id === 'rate') touch(); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && ui.dialog) closeDialog(); });

  // Выгрузка страницы в Markdown отдаёт всю историю, даже если окно истории закрыто.
  addEventListener('claude:export', function (e) {
    try {
      e.detail.setRows('#history-list', state.hands.map(function (h, i) {
        var ds = describe(h);
        return {
          'Раздача': String(i + 1), 'Что сыграли': ds.title, 'Подробности': ds.sub,
          'Записи': R.hands[i].entries.map(function (x) { var w = entryWords(x); return w.who + ': ' + w.what + ' ' + signed(x.v); }).join('; ')
        };
      }));
    } catch (err) {}
  });

  document.addEventListener('touchstart', function () {}, { passive: true });

  var raf = 0;
  function onResize() { cancelAnimationFrame(raf); raf = requestAnimationFrame(function () { if (state) renderSheet(); }); }
  if (window.ResizeObserver) new ResizeObserver(onResize).observe($('#sheet'));
  else addEventListener('resize', onResize);

  /* ───────── запуск ───────── */
  function start(data) {
    ui.storage = probeStorage();
    var hot = data && data.state ? sanitize(data.state) : null, loc = loadLocal();
    state = hot && loc ? (loc.updatedAt > hot.updatedAt ? loc : hot) : hot || loc || freshState();
    form = blankForm();
    if (data && data.form && typeof data.form === 'object') {
      try { form = Object.assign(blankForm(), JSON.parse(JSON.stringify(data.form))); } catch (e) { form = blankForm(); }
      if (editIndex() < 0) form.editId = null;
    }
    render();
    if (!state.started) openSetup('new');
    initCloud();
    addEventListener('load', initCloud);
  }

  var hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) { try { hot.snapshot(function () { return { state: state, form: form }; }); } catch (e) {} }
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});

  // Вне Claude страница ставится на экран «Домой» и работает без сети.
  if ('serviceWorker' in navigator && window.top === window.self && location.protocol === 'https:') {
    try { navigator.serviceWorker.register('sw.js').catch(function () {}); } catch (e) {}
  }
})();
