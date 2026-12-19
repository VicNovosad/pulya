// Проверка движка на примерах из правил. Запуск: node tests/engine.test.js
const assert = require('node:assert/strict');
const E = require('../pulya/engine.js');

const mk = (conv, n = 3, pool = 20, over = {}) => ({ n, pool, rules: { ...E.clone(E.PRESETS[conv]), ...over } });
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok  ' + name); };

// Игроки 0,1,2; сдаёт 2 → порядок рук 0,1,2. Разыгрывает 0, вистующие по очереди: 1, затем 2.
const game = (o) => ({ type: 'game', dealer: 2, decl: 0, ...o });

test('Сочи: шестерная сыграна, один вистует и берёт 4', () => {
  const S = E.compute(mk('sochi'), [game({ level: 6, whist: { 1: 'whist' }, tricks: 6 })]);
  assert.deepEqual(S.pool, [2, 0, 0]);
  assert.equal(S.whist[1][0], 8);
  assert.deepEqual(S.mount, [0, 0, 0]);
});

test('Сочи: все пас — только пуля', () => {
  const S = E.compute(mk('sochi'), [game({ level: 8, whist: {} })]);
  assert.deepEqual(S.pool, [6, 0, 0]);
  assert.equal(S.whist[1][0] + S.whist[2][0], 0);
});

test('Сочи: полвиста на шестерной и семерной — по 4 виста', () => {
  let S = E.compute(mk('sochi'), [game({ level: 6, whist: { 2: 'half' } })]);
  assert.equal(S.pool[0], 2); assert.equal(S.whist[2][0], 4);
  S = E.compute(mk('sochi'), [game({ level: 7, whist: { 1: 'half' } })]);
  assert.equal(S.pool[0], 4); assert.equal(S.whist[1][0], 4);
});

test('Ремиз без одной на шестерной, вистует один (пример из правил)', () => {
  const h = game({ level: 6, whist: { 1: 'whist' }, tricks: 5 });
  // Ленинград, джентльменский: по 14, гора 4
  let S = E.compute(mk('leningrad'), [h]);
  assert.equal(S.mount[0], 4); assert.equal(S.whist[1][0], 14); assert.equal(S.whist[2][0], 14);
  // Ленинград, жлобский: 24 и 4
  S = E.compute(mk('leningrad', 3, 20, { gentleman: false }), [h]);
  assert.equal(S.whist[1][0], 24); assert.equal(S.whist[2][0], 4);
  // Ростов, джентльменский: по 15, гора 2
  S = E.compute(mk('rostov'), [h]);
  assert.equal(S.mount[0], 2); assert.equal(S.whist[1][0], 15); assert.equal(S.whist[2][0], 15);
  // Ростов, жлобский: 20 и 10
  S = E.compute(mk('rostov', 3, 20, { gentleman: false }), [h]);
  assert.equal(S.whist[1][0], 20); assert.equal(S.whist[2][0], 10);
  // Сочи, жлобский: 5×2 + 2 = 12 и 2, гора 2
  S = E.compute(mk('sochi'), [h]);
  assert.equal(S.mount[0], 2); assert.equal(S.whist[1][0], 12); assert.equal(S.whist[2][0], 2);
});

test('Вчетвером при ремизе сдающий тоже пишет премию', () => {
  const S = E.compute(mk('sochi', 4), [{ type: 'game', dealer: 3, decl: 0, level: 7, whist: { 1: 'whist' }, tricks: 5 }]);
  assert.equal(S.mount[0], 8);           // без двух × 4
  assert.equal(S.whist[1][0], 5 * 4 + 8); // взятки + премия
  assert.equal(S.whist[2][0], 8);
  assert.equal(S.whist[3][0], 8);
});

test('Недобор виста: двое вистуют на шестерной, взяли 3 и 0 — второй пишет 2 в гору', () => {
  const S = E.compute(mk('sochi'), [game({ level: 6, whist: { 1: 'whist', 2: 'whist' }, tricks: 7, defTricks: { 1: 3 } })]);
  assert.deepEqual(S.mount, [0, 0, 2]);
  assert.equal(S.whist[1][0], 6); assert.equal(S.whist[2][0], 0);
  assert.equal(S.pool[0], 2);
});

test('Недобор виста: полуответственный вдвое меньше; на восьмерной отвечает второй', () => {
  let S = E.compute(mk('leningrad'), [game({ level: 6, whist: { 1: 'whist' }, tricks: 8 })]);
  assert.equal(S.mount[1], 2 * 2);  // 2 недобранные × (4 в гору / 2)
  S = E.compute(mk('sochi'), [game({ level: 8, whist: { 1: 'whist', 2: 'whist' }, tricks: 10 })]);
  assert.deepEqual(S.mount, [0, 0, 6]);
  S = E.compute(mk('rostov'), [game({ level: 9, whist: { 2: 'whist' }, tricks: 10 })]);
  assert.equal(S.mount[2], 4);
});

test('Десятерная проверяется: сыграна — 10 в пулю, без одной — гора и премии', () => {
  let S = E.compute(mk('sochi'), [game({ level: 10, whist: {}, tricks: 10 })]);
  assert.deepEqual(S.pool, [10, 0, 0]);
  S = E.compute(mk('sochi'), [game({ level: 10, whist: {}, tricks: 9 })]);
  assert.equal(S.mount[0], 10);
  assert.equal(S.whist[1][0], 5 + 10); assert.equal(S.whist[2][0], 5 + 10);
});

test('Мизер: сыгран — 10 в пулю; две взятки — 20 в гору (в Ленинграде 40)', () => {
  let S = E.compute(mk('sochi'), [{ type: 'misere', dealer: 2, decl: 1, tricks: 0 }]);
  assert.equal(S.pool[1], 10);
  S = E.compute(mk('sochi'), [{ type: 'misere', dealer: 2, decl: 1, tricks: 2 }]);
  assert.equal(S.mount[1], 20);
  S = E.compute(mk('leningrad'), [{ type: 'misere', dealer: 2, decl: 1, tricks: 2 }]);
  assert.equal(S.mount[1], 40);
});

test('Распасы в гору: Сочи 1 за взятку, ноль взяток — 1 в пулю; двойные ×2', () => {
  const st = mk('sochi');
  const h1 = { type: 'raspasy', dealer: 2, tricks: { 0: 0, 1: 4, 2: 6 }, mult: 1 };
  let S = E.compute(st, [h1]);
  assert.deepEqual(S.mount, [0, 4, 6]); assert.deepEqual(S.pool, [1, 0, 0]);
  assert.equal(E.nextRaspMult(st, [h1]), 2);
  assert.equal(E.nextRaspMult(st, [h1, h1, h1, h1]), 3);
  S = E.compute(st, [h1, { ...h1, mult: 2 }]);
  assert.deepEqual(S.mount, [0, 12, 18]); assert.deepEqual(S.pool, [3, 0, 0]);
  S = E.compute(mk('leningrad'), [h1]);
  assert.deepEqual(S.mount, [0, 8, 12]);
});

test('Распасы вчетвером: взятки прикупа пишет сдающий; сумма должна быть 10', () => {
  const st = mk('sochi', 4);
  const h = { type: 'raspasy', dealer: 3, tricks: { 0: 3, 1: 4, 2: 2, 3: 1 }, mult: 1 };
  assert.equal(E.validate(st, h), null);
  assert.deepEqual(E.compute(st, [h]).mount, [3, 4, 2, 1]);
  assert.equal(E.validate(st, { ...h, tricks: { 0: 3, 1: 4, 2: 2 } }), 'sum');
});

test('Ростов: распасы вистами (примеры из правил)', () => {
  const st = mk('rostov');
  let S = E.compute(st, [{ type: 'raspasy', dealer: 2, tricks: { 0: 2, 1: 3, 2: 5 }, mult: 1 }]);
  assert.equal(S.whist[0][1], 15); assert.equal(S.whist[0][2], 25);
  assert.equal(S.whist[1][2] + S.whist[2][1] + S.whist[1][0] + S.whist[2][0], 0);
  S = E.compute(st, [{ type: 'raspasy', dealer: 2, tricks: { 0: 0, 1: 1, 2: 9 }, mult: 1 }]);
  assert.equal(S.whist[0][1], 5); assert.equal(S.whist[0][2], 45); assert.equal(S.pool[0], 1);
  S = E.compute(st, [{ type: 'raspasy', dealer: 2, tricks: { 0: 2, 1: 2, 2: 6 }, mult: 1 }]);
  assert.equal(S.whist[0][2], 15); assert.equal(S.whist[1][2], 15);
  assert.deepEqual(S.mount, [0, 0, 0]);
});

test('Закрытие пули: излишек — помощь игроку с наибольшей пулей, висты ×10', () => {
  const st = mk('sochi', 3, 10);
  const hands = [
    game({ level: 10, whist: {}, tricks: 10 }),                       // 0 закрылся: 10
    { type: 'game', dealer: 0, decl: 1, level: 7, whist: {} },        // 1: 4
    { type: 'game', dealer: 1, decl: 2, level: 6, whist: {} },        // 2: 2
    game({ level: 6, whist: {} })                                     // 0 играет ещё: помощь игроку 1
  ];
  const S = E.compute(st, hands);
  assert.deepEqual(S.pool, [10, 6, 2]);
  assert.equal(S.whist[0][1], 20);
  assert.equal(S.over, false);
});

test('Закрытие пули: помощь переливается дальше, остаток списывается с горы', () => {
  const st = mk('sochi', 3, 10);
  const hands = [
    { type: 'manual', dealer: 0, items: [{ kind: 'pool', p: 0, v: 10 }, { kind: 'pool', p: 1, v: 8 }, { kind: 'pool', p: 2, v: 9 }, { kind: 'mount', p: 0, v: 3 }] },
    game({ level: 9, whist: {} })   // 8 очков: 1 → игроку 2, 2 → игроку 1, 3 с горы, 2 в гору остальным
  ];
  const S = E.compute(st, hands);
  assert.deepEqual(S.pool, [10, 10, 10]);
  assert.equal(S.whist[0][2], 10); assert.equal(S.whist[0][1], 20);
  assert.deepEqual(S.mount, [0, 2, 2]);
  assert.equal(S.over, true);
});

test('Ленинград: играют до общей суммы, помощи нет', () => {
  const st = mk('leningrad', 3, 10);
  let S = E.compute(st, [game({ level: 10, whist: {}, tricks: 10 }), game({ level: 10, whist: {}, tricks: 10 })]);
  assert.deepEqual(S.pool, [20, 0, 0]); assert.equal(S.over, false);
  S = E.compute(st, [1, 2, 3].map(() => game({ level: 10, whist: {}, tricks: 10 })));
  assert.equal(S.over, true);
});

test('Расчёт: пример ленинградки из правил (пули 40/60/52 при равных горах)', () => {
  const st = mk('leningrad', 3, 50);
  const S = E.compute(st, [{ type: 'manual', dealer: 0, items: [
    { kind: 'pool', p: 0, v: 40 }, { kind: 'pool', p: 1, v: 60 }, { kind: 'pool', p: 2, v: 52 },
    { kind: 'mount', p: 0, v: 100 }, { kind: 'mount', p: 1, v: 100 }, { kind: 'mount', p: 2, v: 100 }] }]);
  const r = E.settle(st, S);
  assert.ok(Math.abs(r.exact[0] + 213.33) < 0.01);
  assert.ok(Math.abs(r.exact[1] - 186.67) < 0.01);
  assert.ok(Math.abs(r.exact[2] - 26.67) < 0.01);
  assert.equal(r.total.reduce((a, b) => a + b, 0), 0);
});

test('Расчёт: формула от среднего совпадает с амнистией и делёжкой горы', () => {
  const st = mk('sochi', 4, 20);
  const S = E.compute(st, [{ type: 'manual', dealer: 0, items: [
    { kind: 'mount', p: 0, v: 12 }, { kind: 'mount', p: 1, v: 4 }, { kind: 'mount', p: 2, v: 30 }, { kind: 'mount', p: 3, v: 10 },
    { kind: 'whist', p: 0, on: 1, v: 40 }, { kind: 'whist', p: 2, on: 0, v: 16 }, { kind: 'whist', p: 3, on: 2, v: 50 }] }]);
  const r = E.settle(st, S);
  // вручную: амнистия на 4 → 8/0/26/6; каждый пишет на игрока гора×10/4 вистов
  const m = [8, 0, 26, 6].map(x => x * 10 / 4), w = [[0, 40, 0, 0], [0, 0, 0, 0], [16, 0, 0, 0], [0, 0, 50, 0]];
  const manual = [0, 1, 2, 3].map(i => {
    let s = 0;
    for (let j = 0; j < 4; j++) if (j !== i) s += (w[i][j] + m[j]) - (w[j][i] + m[i]);
    return s;
  });
  manual.forEach((x, i) => assert.ok(Math.abs(x - r.exact[i]) < 1e-9, `игрок ${i}: ${x} vs ${r.exact[i]}`));
  assert.equal(r.total.reduce((a, b) => a + b, 0), 0);
});

test('История: по одной записи на клетку за раздачу, цепочка нарастающим итогом', () => {
  const S = E.compute(mk('sochi'), [
    game({ level: 6, whist: { 1: 'whist' }, tricks: 5 }),
    game({ level: 6, whist: { 1: 'whist' }, tricks: 6 })
  ]);
  assert.deepEqual(S.whistLog[1][0], [12, 20]);
  assert.equal(S.hands[0].entries.filter(e => e.kind === 'whist' && e.p === 1).length, 1);
  assert.deepEqual(S.poolLog[0], [2]);
});

console.log(`\n${passed} проверок пройдено`);
