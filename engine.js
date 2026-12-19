/* Пуля — движок подсчёта преферанса. Чистые функции, без DOM.
   Работает и в браузере (window.Pulya), и в Node (require) — для тестов. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Pulya = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Цена игры (в пулю) и обязательства вистующих по взяткам.
  var PRICE = { 6: 2, 7: 4, 8: 6, 9: 8, 10: 10 };
  var OBLIGATION = { 6: 4, 7: 2, 8: 1, 9: 1, 10: 1 };

  /* Конвенции. Каждое поле — отдельное правило, его можно поменять в настройках.
     whistMult    — вист за взятку = цена игры × whistMult
     mountMult    — в гору за недобранную взятку = цена игры × mountMult (мизер: 10 × mountMult)
     poolPoint    — сколько вистов стоит очко пули при расчёте (очко горы всегда 10)
     consolation  — 'price': премия за ремиз = вист за взятку; 'flat10': 10 вистов за взятку
     responsible  — true: недобор виста в гору полностью; false: наполовину
     gentleman    — true: при ремизе с одним вистующим висты за взятки делятся пополам с пасовавшим
     raspMode     — 'mount': взятки на распасах в гору; 'whist': вистами (Ростов)
     raspCost     — цена взятки на распасах
     raspZeroPool — сколько пишет в пулю игрок без взяток
     raspProg     — множители для распасов подряд
     poolMode     — 'each': у каждого своя пуля, излишек уходит помощью; 'sum': играют до общей суммы */
  var PRESETS = {
    sochi: {
      whistMult: 1, mountMult: 1, poolPoint: 10, consolation: 'price',
      responsible: true, gentleman: false,
      raspMode: 'mount', raspCost: 1, raspZeroPool: 1, raspProg: [1, 2, 3], poolMode: 'each'
    },
    leningrad: {
      whistMult: 2, mountMult: 2, poolPoint: 20, consolation: 'price',
      responsible: false, gentleman: true,
      raspMode: 'mount', raspCost: 2, raspZeroPool: 2, raspProg: [1, 2, 3], poolMode: 'sum'
    },
    rostov: {
      whistMult: 1, mountMult: 1, poolPoint: 10, consolation: 'flat10',
      responsible: false, gentleman: true,
      raspMode: 'whist', raspCost: 5, raspZeroPool: 1, raspProg: [1], poolMode: 'each'
    }
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function clamp(v, a, b) { v = Number(v); if (!isFinite(v)) v = a; return Math.max(a, Math.min(b, v)); }
  function zeros(n) { var a = []; for (var i = 0; i < n; i++) a.push(0); return a; }
  function grid(n, make) {
    var m = [];
    for (var i = 0; i < n; i++) { m.push([]); for (var j = 0; j < n; j++) m[i].push(make()); }
    return m;
  }

  /* Кто играет раздачу, по часовой стрелке от сдающего.
     Вчетвером сдающий сидит на прикупе и в раздаче не участвует. */
  function activePlayers(n, dealer) {
    var out = [];
    for (var k = 1; k <= n; k++) {
      var p = (dealer + k) % n;
      if (n === 4 && p === dealer) continue;
      out.push(p);
    }
    return out;
  }

  /* Вистующие в порядке заявки: первым говорит сидящий слева от разыгрывающего. */
  function defenders(n, dealer, decl) {
    var act = activePlayers(n, dealer);
    var i = act.indexOf(decl);
    if (i < 0) return [];
    return [act[(i + 1) % 3], act[(i + 2) % 3]];
  }

  function raspStreak(hands) {
    var s = 0;
    for (var i = hands.length - 1; i >= 0 && hands[i].type === 'raspasy'; i--) s++;
    return s;
  }

  /* Множитель для следующих распасов с учётом уже сыгранных подряд. */
  function nextRaspMult(settings, hands) {
    var prog = settings.rules.raspProg || [1];
    return prog[Math.min(raspStreak(hands), prog.length - 1)] || 1;
  }

  function validate(settings, h) {
    var n = settings.n;
    if (!h || h.dealer == null || h.dealer < 0 || h.dealer >= n) return 'dealer';
    var act = activePlayers(n, h.dealer);
    if (h.type === 'game') {
      if (act.indexOf(h.decl) < 0) return 'decl';
      if (!PRICE[h.level]) return 'level';
      var d = defenders(n, h.dealer, h.decl);
      var a = (h.whist && h.whist[d[0]]) || 'pass', b = (h.whist && h.whist[d[1]]) || 'pass';
      var half = (a === 'half') + (b === 'half');
      if (half && (h.level > 7 || a === 'whist' || b === 'whist' || half > 1)) return 'half';
      return null;
    }
    if (h.type === 'misere') return act.indexOf(h.decl) < 0 ? 'decl' : null;
    if (h.type === 'raspasy') {
      var sum = 0, t = h.tricks || {};
      for (var i = 0; i < act.length; i++) sum += Number(t[act[i]]) || 0;
      if (n === 4 && settings.rules.raspMode === 'mount') {
        var dt = Number(t[h.dealer]) || 0;
        if (dt > 2) return 'dealerTricks';
        sum += dt;
      }
      return sum === 10 ? null : 'sum';
    }
    if (h.type === 'manual') return h.items && h.items.length ? null : 'empty';
    return 'type';
  }

  /* Проигрывает все раздачи с начала и возвращает состояние пули. */
  function compute(settings, hands) {
    var n = settings.n, R = settings.rules, target = Number(settings.pool) || 0;
    var S = {
      n: n,
      pool: zeros(n), mount: zeros(n), whist: grid(n, function () { return 0; }),
      poolLog: [], mountLog: [], whistLog: grid(n, function () { return []; }),
      hands: [], closed: [], over: false
    };
    for (var i0 = 0; i0 < n; i0++) { S.poolLog.push([]); S.mountLog.push([]); }

    var cur = null, touched = null;

    function note(kind, p, on, v, why) {
      var key = kind + ':' + p + ':' + (on == null ? '' : on);
      var e = touched[key];
      if (!e) { e = touched[key] = { kind: kind, p: p, on: on == null ? null : on, v: 0, notes: [] }; cur.push(e); }
      e.v += v;
      if (why && e.notes.indexOf(why) < 0) e.notes.push(why);
    }
    function rawPool(p, v, why) { if (!v) return; S.pool[p] += v; note('pool', p, null, v, why); }
    function rawMount(p, v, why) { if (!v) return; S.mount[p] += v; note('mount', p, null, v, why); }
    function addWhist(p, on, v, why) { if (!v || p === on) return; S.whist[p][on] += v; note('whist', p, on, v, why); }

    /* Запись в пулю с закрытием: излишек уходит помощью игроку с наибольшей
       незакрытой пулей (при равенстве — ближайшему по часовой стрелке), за неё
       пишутся висты; если помогать некому — списывается с горы. */
    function addPool(p, v, why) {
      if (v <= 0) return;
      if (R.poolMode !== 'each' || target <= 0) { rawPool(p, v, why); return; }
      var take = Math.min(v, Math.max(0, target - S.pool[p]));
      rawPool(p, take, why);
      var rest = v - take, j, k;
      while (rest > 0) {
        var best = -1;
        for (k = 1; k < n; k++) {
          j = (p + k) % n;
          if (S.pool[j] < target && (best < 0 || S.pool[j] > S.pool[best])) best = j;
        }
        if (best < 0) break;
        var give = Math.min(rest, target - S.pool[best]);
        rawPool(best, give, 'help');
        addWhist(p, best, give * R.poolPoint, 'help');
        rest -= give;
      }
      if (rest > 0) {
        var off = Math.min(rest, Math.max(0, S.mount[p]));
        rawMount(p, -off, 'writeoff');
        rest -= off;
        if (rest > 0) for (j = 0; j < n; j++) if (j !== p) rawMount(j, rest, 'overflow');
      }
    }

    function scoreGame(h) {
      var P = PRICE[h.level], O = OBLIGATION[h.level], D = h.decl;
      var defs = defenders(n, h.dealer, D);
      var st = [(h.whist && h.whist[defs[0]]) || 'pass', (h.whist && h.whist[defs[1]]) || 'pass'];
      var whisters = defs.filter(function (p, i) { return st[i] === 'whist'; });
      var halfer = st[0] === 'half' ? defs[0] : st[1] === 'half' ? defs[1] : null;
      var wv = P * R.whistMult;
      var T = h.tricks == null ? h.level : clamp(h.tricks, 0, 10);
      // Десятерная без вистующих проверяется: её всё равно разыгрывают.
      var checked = h.level === 10 && !whisters.length && halfer == null;

      if (!whisters.length && !checked) {
        addPool(D, P, 'game');
        if (halfer != null && h.level <= 7) addWhist(halfer, D, (O / 2) * wv, 'half');
        return;
      }

      var defTotal = 10 - T, under = Math.max(0, h.level - T), dt = {};
      if (whisters.length === 2) {
        var a = h.defTricks && isFinite(Number(h.defTricks[defs[0]])) && h.defTricks[defs[0]] != null
          ? Number(h.defTricks[defs[0]]) : Math.ceil(defTotal / 2);
        a = clamp(a, 0, defTotal);
        dt[defs[0]] = a; dt[defs[1]] = defTotal - a;
      }

      if (under === 0) addPool(D, P, 'game');
      else rawMount(D, under * P * R.mountMult, 'remise');

      // Висты за взятки.
      if (whisters.length === 2) {
        addWhist(defs[0], D, dt[defs[0]] * wv, 'tricks');
        addWhist(defs[1], D, dt[defs[1]] * wv, 'tricks');
      } else if (whisters.length === 1 && !(under > 0 && R.gentleman)) {
        addWhist(whisters[0], D, defTotal * wv, 'tricks');
      } else {
        addWhist(defs[0], D, defTotal * wv / 2, 'tricks');
        addWhist(defs[1], D, defTotal * wv / 2, 'tricks');
      }

      // Премия за ремиз: пишут все, кроме разыгрывающего (вчетвером и сдающий).
      if (under > 0) {
        var c = under * (R.consolation === 'flat10' ? 10 : wv);
        for (var p = 0; p < n; p++) if (p !== D) addWhist(p, D, c, 'consolation');
      }

      // Недобор вистующих.
      var short = O - defTotal;
      if (under === 0 && whisters.length && short > 0) {
        var pen = P * R.mountMult * (R.responsible ? 1 : 0.5);
        if (whisters.length === 1) rawMount(whisters[0], short * pen, 'underwhist');
        else if (h.level <= 7) {
          var s0 = Math.max(0, O / 2 - dt[defs[0]]), s1 = Math.max(0, O / 2 - dt[defs[1]]);
          if (s0 > 0 && s1 > 0) { rawMount(defs[0], s0 * pen, 'underwhist'); rawMount(defs[1], s1 * pen, 'underwhist'); }
          else rawMount(s0 > 0 ? defs[0] : defs[1], short * pen, 'underwhist');
        } else rawMount(defs[1], short * pen, 'underwhist'); // на 8–10 отвечает второй вистующий
      }
    }

    function scoreMisere(h) {
      var t = clamp(h.tricks || 0, 0, 10);
      if (t === 0) addPool(h.decl, 10, 'misere');
      else rawMount(h.decl, t * 10 * R.mountMult, 'misere');
    }

    function scoreRaspasy(h) {
      var act = activePlayers(n, h.dealer), t = h.tricks || {}, m = Number(h.mult) || 1, i, p;
      function tr(q) { return clamp(t[q] || 0, 0, 10); }
      if (R.raspMode === 'whist') {
        var min = Math.min(tr(act[0]), tr(act[1]), tr(act[2]));
        var win = act.filter(function (q) { return tr(q) === min; });
        for (i = 0; i < act.length; i++) {
          p = act[i];
          if (tr(p) === min) continue;
          for (var w = 0; w < win.length; w++) addWhist(win[w], p, R.raspCost * m * tr(p) / win.length, 'rasp');
        }
        for (i = 0; i < act.length; i++) if (tr(act[i]) === 0) addPool(act[i], R.raspZeroPool * m, 'zero');
        if (n === 4) addPool(h.dealer, R.raspZeroPool * m, 'zero');
        return;
      }
      var who = n === 4 ? act.concat([h.dealer]) : act;
      for (i = 0; i < who.length; i++) {
        p = who[i];
        if (tr(p) > 0) rawMount(p, tr(p) * R.raspCost * m, 'rasp');
      }
      for (i = 0; i < who.length; i++) if (tr(who[i]) === 0) addPool(who[i], R.raspZeroPool * m, 'zero');
    }

    function scoreManual(h) {
      (h.items || []).forEach(function (it) {
        var v = Number(it.v) || 0;
        if (it.p == null || it.p < 0 || it.p >= n) return;
        if (it.kind === 'pool') rawPool(it.p, v, 'manual');
        else if (it.kind === 'mount') rawMount(it.p, v, 'manual');
        else if (it.kind === 'whist' && it.on != null && it.on >= 0 && it.on < n) addWhist(it.p, it.on, v, 'manual');
      });
    }

    for (var hi = 0; hi < hands.length; hi++) {
      var h = hands[hi];
      cur = []; touched = {};
      if (!validate(settings, h)) {
        if (h.type === 'game') scoreGame(h);
        else if (h.type === 'misere') scoreMisere(h);
        else if (h.type === 'raspasy') scoreRaspasy(h);
        else if (h.type === 'manual') scoreManual(h);
      }
      var entries = cur.filter(function (e) { return e.v !== 0; });
      entries.forEach(function (e) {
        if (e.kind === 'pool') S.poolLog[e.p].push(S.pool[e.p]);
        else if (e.kind === 'mount') S.mountLog[e.p].push(S.mount[e.p]);
        else S.whistLog[e.p][e.on].push(S.whist[e.p][e.on]);
      });
      S.hands.push({ id: h.id, entries: entries });
    }

    var total = 0;
    for (var q = 0; q < n; q++) { S.closed.push(target > 0 && S.pool[q] >= target); total += S.pool[q]; }
    S.poolTotal = total;
    S.over = target > 0 && (R.poolMode === 'each'
      ? S.closed.every(Boolean)
      : total >= target * n);
    return S;
  }

  /* Итог в вистах. Очко пули = +poolPoint вистов, очко горы = −10 вистов,
     оба считаются от среднего по столу (это то же, что амнистия и делёж горы на всех). */
  function settle(settings, S) {
    var n = S.n, R = settings.rules, i, j;
    var avgPool = 0, avgMount = 0;
    for (i = 0; i < n; i++) { avgPool += S.pool[i] / n; avgMount += S.mount[i] / n; }
    var out = { whistPart: [], poolPart: [], mountPart: [], exact: [], total: [] };
    for (i = 0; i < n; i++) {
      var w = 0;
      for (j = 0; j < n; j++) w += S.whist[i][j] - S.whist[j][i];
      var pp = R.poolPoint * (S.pool[i] - avgPool), mp = -10 * (S.mount[i] - avgMount);
      out.whistPart.push(w); out.poolPart.push(pp); out.mountPart.push(mp);
      out.exact.push(w + pp + mp);
    }
    // Округление до целых так, чтобы сумма осталась нулевой.
    var r = out.exact.map(function (x) { return Math.round(x); });
    var diff = -r.reduce(function (a, b) { return a + b; }, 0);
    while (diff !== 0) {
      var sgn = diff > 0 ? 1 : -1, best = 0, bestErr = -Infinity;
      for (i = 0; i < n; i++) {
        var err = (out.exact[i] - r[i]) * sgn;
        if (err > bestErr) { bestErr = err; best = i; }
      }
      r[best] += sgn; diff -= sgn;
    }
    out.total = r;
    return out;
  }

  return {
    PRICE: PRICE, OBLIGATION: OBLIGATION, PRESETS: PRESETS,
    clone: clone, activePlayers: activePlayers, defenders: defenders,
    raspStreak: raspStreak, nextRaspMult: nextRaspMult,
    validate: validate, compute: compute, settle: settle
  };
});
