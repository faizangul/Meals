import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.js';

const D = '2026-12-09';
const day = (n) => C.addDays(D, n);
const ran = (n, at, feel = 'good') => ({ type: 'run', id: `r${n}${at}`, day: day(n), at, feel });

test('the plan runs from walk/run intervals to a marathon in four stages', () => {
  const P = C.RUN_PLAN;
  assert.equal(P[0].stage, 0);
  assert.equal(P[0].cont, 1);
  assert.equal(P[C.stageEnd(0)].title, 'Run 30 min nonstop');
  assert.match(P[C.stageEnd(1)].title, /10 km/);
  assert.match(P[C.stageEnd(2)].title, /Half marathon/);
  assert.match(P.at(-1).title, /Marathon/);
  // Every week has three runs, and the index matches the position.
  P.forEach((s, i) => assert.equal(s.i, i));
  for (const s of P) assert.ok(s.n >= 1 && s.n <= 3);
  // Nonstop running in stage 1 never more than doubles from one week to the next... except none at all.
  const weekly = new Map();
  for (const s of P) { const k = `${s.stage}-${s.week}`; weekly.set(k, (weekly.get(k) || 0) + s.steps.filter((x) => x.do !== 'walk').reduce((t, x) => t + x.s, 0)); }
  const v = [...weekly.values()];
  for (let i = 1; i < v.length - 1; i++) assert.ok(v[i] <= v[i - 1] * 1.4 + 1, `week ${i} jumps from ${v[i - 1] / 60} to ${v[i] / 60} min`);
});

test('start levels point at the right sessions', () => {
  assert.equal(C.RUN_PLAN[C.RUN_STARTS[1].at].cont, 5);
  assert.equal(C.RUN_PLAN[C.RUN_STARTS[2].at].cont, 20);
  assert.equal(C.RUN_PLAN[C.RUN_STARTS[3].at].stage, 1);
});

test('today: a run, then a rest day after running, and rest after three runs in a week', () => {
  const run = { ...C.blankRun(), start: day(-10), at: 3 };
  assert.equal(C.runToday(run, D).what, 'run');
  assert.equal(C.runToday({ ...run, log: [ran(-1, 2)] }, D).what, 'rest');
  assert.equal(C.runToday({ ...run, log: [ran(0, 2)] }, D).what, 'done');
  assert.equal(C.runToday({ ...run, log: [ran(-6, 0), ran(-4, 1), ran(-2, 2)] }, D).what, 'rest');
  assert.equal(C.runToday({ ...run, log: [ran(-7, 0), ran(-4, 1), ran(-2, 2)] }, D).what, 'run');
});

test('pain means two clear days off', () => {
  const run = { ...C.blankRun(), at: 3, log: [ran(-2, 3, 'pain')] };
  assert.equal(C.runToday(run, D).what, 'hurt');
  assert.equal(C.runToday(run, day(1)).what, 'run');
});

test('logging: easy or good moves on, hard or pain repeats the session', () => {
  let run = { ...C.blankRun(), at: 5 };
  run = C.logRun(run, { day: D, id: 'a', feel: 'good' });
  assert.equal(run.at, 6);
  assert.equal(run.log[0].at, 5);
  run = C.logRun(run, { day: day(2), id: 'b', feel: 'hard' });
  assert.equal(run.at, 6);
  run = C.logRun(run, { day: day(4), id: 'c', feel: 'pain', km: 2.4, tags: ['route'] });
  assert.equal(run.at, 6);
  assert.equal(run.log[2].km, 2.4);
  run = C.logRun(run, { day: day(6), id: 'd', feel: 'easy' });
  assert.equal(run.at, 7);
  // Undo the newest puts the plan back on that session; undoing an older one leaves the plan where it is.
  assert.equal(C.undoRunLog(run, 'd').at, 6);
  assert.equal(C.undoRunLog(run, 'a').at, 7);
  assert.equal(C.undoRunLog(run, 'a').log.length, 3);
});

test('the plan never runs past the marathon', () => {
  let run = { ...C.blankRun(), at: C.RUN_PLAN.length - 1 };
  run = C.logRun(run, { day: D, id: 'm', feel: 'good' });
  assert.equal(run.at, C.RUN_PLAN.length);
  assert.equal(C.runToday(run, day(2)).what, 'finished');
});

test('a long break steps back one, two or four weeks', () => {
  const run = { ...C.blankRun(), at: 20 };
  assert.equal(C.stepBack(run, 10), null);
  assert.deepEqual(C.stepBack(run, 15), { weeks: 1, to: 17, gap: 15 });
  assert.equal(C.stepBack(run, 30).to, 14);
  assert.equal(C.stepBack(run, 60).to, 8);
  assert.equal(C.stepBack({ ...run, at: 2 }, 60).to, 0);
  assert.equal(C.stepBack({ ...run, at: 0 }, 60), null);
});

test('strength: two a week, and not while hurt', () => {
  const run = { ...C.blankRun(), at: 3, log: [{ type: 'str', id: 's1', day: day(-3) }] };
  assert.equal(C.runToday(run, D).strNow, true);
  assert.equal(C.runToday({ ...run, log: [...run.log, { type: 'str', id: 's2', day: day(-1) }] }, D).strNow, false);
  assert.equal(C.runToday({ ...run, log: [{ type: 'str', id: 's3', day: D }] }, D).strNow, false);
  assert.equal(C.strengthLevel(0), 0);
  assert.equal(C.strengthLevel(C.stageEnd(0) + 1), 1);
  assert.equal(C.strengthLevel(C.RUN_PLAN.length), 2);
});

test('timer position comes from elapsed time alone', () => {
  const steps = C.runSteps(C.RUN_PLAN[0]);
  assert.equal(steps[0].label, 'Warm-up walk');
  assert.deepEqual(C.timerAt(steps, 0), { k: 0, left: 300, done: false });
  assert.deepEqual(C.timerAt(steps, 330), { k: 1, left: 30, done: false });
  assert.equal(C.timerAt(steps, 1e6).done, true);
  assert.equal(C.liveElapsed({ started: 1000, pauses: 2000 }, 13000), 10);
  assert.equal(C.liveElapsed({ started: 1000, pauses: 0, paused: 6000 }, 99000), 5);
});

test('forecast: finish lines at three runs a week for a new starter', () => {
  const f = C.runForecast({ ...C.blankRun(), start: D, at: 0 }, D);
  assert.equal(f.length, 4);
  assert.equal(f[0].left, 30);
  assert.equal(f[0].day, day(70));
  assert.equal(f[3].day, day(Math.ceil((162 / 3) * 7)));
  assert.ok(f.every((x) => !x.done));
});

test('badges come from the log', () => {
  const run = { ...C.blankRun(), at: 30, log: [ran(-5, 12), { ...ran(-1, C.stageEnd(0)), tags: ['parkrun'] }] };
  const got = C.runBadges(run).filter((b) => b.got).map((b) => b.name);
  assert.deepEqual(got, ['First run', '5 min nonstop', '10 min nonstop', '20 min nonstop', '30 min nonstop', 'First parkrun']);
});
