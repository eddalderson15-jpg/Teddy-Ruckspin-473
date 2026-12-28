import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../docs/model.js';

const now = new Date(2027, 0, 6);
const week = (x = {}) => ({ slots: { ...M.SAMPLE }, over: {}, done: {}, ...x });

test('week numbers hold across both clock changes', () => {
  for (let i = 0; i < 60; i++) assert.equal(M.weekNo(M.key(M.addDays(M.parse('2026-12-28'), i * 7)), '2026-12-28'), i + 1);
});
test('weekend set-up starts next Monday', () => {
  assert.equal(M.key(M.defaultStart(new Date(2027, 0, 9))), '2027-01-11');
  assert.equal(M.key(M.defaultStart(now)), '2027-01-04');
});
test('phases run Return, Build, Strength, Intensify, then repeat', () => {
  assert.deepEqual([1, 2, 3, 10, 11, 18, 19, 26, 27].map(w => M.phaseOf(w).n),
    ['Return', 'Return', 'Build', 'Build', 'Strength', 'Strength', 'Intensify', 'Intensify', 'Build']);
  assert.ok(M.phaseOf(6).deload);
});
test('return phase gives one session a day at most', () => {
  const g = M.generate(week(), M.phaseOf(1));
  for (let d = 0; d < 7; d++) assert.ok(g.slots.filter(s => s.d === d && g.plan[s.id] !== 'rest').length <= 1);
});
test('never two hard or two strength sessions in a day; bench days are spaced', () => {
  const g = M.generate(week(), M.phaseOf(4));
  for (let d = 0; d < 7; d++) {
    const t = g.slots.filter(s => s.d === d).map(s => M.T[g.plan[s.id]]);
    assert.ok(t.filter(x => x.hard).length <= 1 && t.filter(x => x.d === 'str').length <= 1);
  }
  const day = t => g.slots.find(s => g.plan[s.id] === t).d;
  assert.ok(Math.abs(day('upperA') - day('upperB')) >= 2);
});
test('a completed session keeps its type when availability changes', () => {
  const w = week({ done: { '0-am': { t: 'swimB', m: 45 } } });
  w.slots['1-pm'] = 0; w.slots['6-am'] = 180;
  assert.equal(M.generate(w, M.phaseOf(4)).plan['0-am'], 'swimB');
});
test('completing sessions never reshuffles the rest of the week', () => {
  for (let wk = 1; wk <= 12; wk++) {
    const ph = M.phaseOf(wk), before = M.generate(week(), ph);
    for (const s of before.slots) assert.deepEqual(M.generate(week({ done: { [s.id]: { t: before.plan[s.id], m: s.m } } }), ph).plan, before.plan);
  }
});
test('every session builds in every phase and length', () => {
  for (let wk = 1; wk <= 26; wk++) for (const t of Object.keys(M.T)) for (const m of M.MINS.filter(m => m >= Math.max(30, M.T[t].min))) {
    const txt = JSON.stringify(M.build(t, m, M.phaseOf(wk), wk, 100));
    assert.ok(txt.length > 5 && !/NaN|undefined|null|"-|\b0 ×/.test(txt), `${t} ${m} wk${wk}: ${txt}`);
  }
});
test('intervals fit the time available', () => {
  const s = M.build('bikeQ', 30, M.phaseOf(20), 20, 100).find(x => x[0] === 'Main set')[1][0];
  assert.match(s, /^1 × 10 min/);
});
test('readiness flags poor recovery only', () => {
  assert.equal(M.readiness({}), null);
  assert.equal(M.readiness({ sleep: 8, energy: 4, sore: 2 }).easy, false);
  assert.deepEqual(M.readiness({ sleep: 5, energy: 4 }).why, ['short sleep']);
});
test('imports the original artifact data', () => {
  const S = M.cleanState({
    settings: { start: '2026-12-14', testW: 100, gate: [true] }, weeks: { '2026-12-14': { slots: { '0-am': 45 }, done: { '0-am': true } } },
    log: [{ id: 'a', date: '2026-12-15', bw: 90, w: 0, r: 0, note: 'one' }, { id: 'b', date: '2026-12-15', bw: 0, w: 100, r: 5, note: 'two' }],
  }, M.defaults(now));
  assert.deepEqual(S.days['2026-12-15'], { bw: 90, w: 100, r: 5, note: 'one\ntwo' });
  assert.deepEqual(S.weeks['2026-12-14'].done['0-am'], {});
  assert.deepEqual(S.settings.gate, [true, false, false, false]);
});
test('import discards malformed values', () => {
  const S = M.cleanState({ settings: { testW: '<img>', amT: 'x' }, weeks: { bad: {}, '2027-01-04': { over: { '0-am': 'constructor', '<b>': 'z2' } } }, days: { '2027-13-40': {}, '2027-01-04': { energy: 99 } } }, M.defaults(now));
  assert.equal(S.settings.testW, 80);
  assert.deepEqual(Object.keys(S.weeks), ['2027-01-04']);
  assert.deepEqual(S.weeks['2027-01-04'].over, {});
  assert.deepEqual(S.days, { '2027-01-04': {} });
});
