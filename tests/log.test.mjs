import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../core.js';

const { ingredients } = JSON.parse(readFileSync(new URL('../data/ingredients.json', import.meta.url), 'utf8'));
const cat = C.indexCatalogue(ingredients);
const DAY = '2026-12-03';
const item = (ing, g, extra = {}) => ({ text: ing, name: ing, ing, q: g, unit: 'g', g, optional: false, ...extra });
const stew = { id: 'stew', name: 'Stew', servings: 4, kcal: 500, p: 40, c: 50, f: 10, items: [item('chicken_breast', 600), item('rice_dry', 400), item('spinach', 100), item('oats', 50, { optional: true })] };
const start = () => ({ pantry: { chicken_breast: { g: 1000, useBy: DAY }, rice_dry: { g: 300, min: 1000 }, spinach: { g: null } }, batches: [], log: [] });
const cook = (s, made, more = {}) => C.saveMade(s, { kind: 'cook', id: 'b1', day: DAY, ...more }, stew, {}, { serves: 4, ...made }, cat, 100);
const plain = { kcal: 500, p: 40, c: 50, f: 10 };

test('cooking the usual amounts keeps the recipe macros exactly and takes them from the pantry', () => {
  const s = cook(start(), {});
  assert.deepEqual(s.entry.per, plain);
  assert.equal(s.entry.left, 4);
  assert.equal(s.pantry.chicken_breast.g, 400);
  assert.deepEqual(s.pantry.rice_dry, { g: 0, min: 1000 });
  assert.equal(s.pantry.spinach.g, null);
  assert.deepEqual(s.entry.took, { chicken_breast: 600, rice_dry: 300 });
});

test('the amounts really used move the macros by those ingredients only', () => {
  const s = cook(start(), { used: { 0: 800 }, extra: [{ id: 'oats', g: 40 }] });
  const ch = cat.get('chicken_breast'), oats = cat.get('oats');
  assert.ok(Math.abs(s.entry.per.p - (40 + (50 * ch.p) / 100 + (10 * oats.p) / 100)) < 1e-9);
  assert.equal(s.pantry.chicken_breast.g, 200);
  const none = cook(start(), { used: { 1: 0 } });
  assert.equal(none.pantry.rice_dry.g, 300);
  assert.ok(none.entry.per.c < 50);
});

test('half a batch uses half the ingredients at the same macros per serve', () => {
  const s = cook(start(), { serves: 2 });
  assert.deepEqual(s.entry.per, plain);
  assert.equal(s.pantry.chicken_breast.g, 700);
});

test('undo puts back exactly what came out, not what was asked for', () => {
  const s = C.undoMade(cook(start(), {}), 'cook', 'b1');
  assert.equal(s.pantry.chicken_breast.g, 1000);
  assert.equal(s.pantry.rice_dry.g, 300);
  assert.equal(s.batches.length, 0);
});

test('correcting a batch changes the pantry by the difference, the serves left and what was already eaten', () => {
  let s = C.eatServe(cook(start(), {}), 'b1', { id: 'e1', day: DAY }, 200);
  assert.equal(s.batches[0].left, 3);
  s = cook(s, { serves: 5, used: { 0: 700 } }, { edit: 'b1' });
  assert.equal(s.pantry.chicken_breast.g, 300);
  assert.equal(s.batches.length, 1);
  assert.equal(s.batches[0].left, 4);
  assert.deepEqual(s.log[0].per, s.batches[0].per);
});

test('a hand count since then is never disturbed by undo or a correction', () => {
  let s = cook(start(), {});
  s = { ...s, pantry: C.countPantry(s.pantry, { chicken_breast: 350 }, cat, DAY, 500) };
  assert.equal(C.undoMade(s, 'cook', 'b1').pantry.chicken_breast.g, 350);
  assert.equal(C.undoMade(s, 'cook', 'b1').pantry.rice_dry.g, 300);
  assert.equal(cook(s, { used: { 0: 900 } }, { edit: 'b1' }).pantry.chicken_breast.g, 350);
});

test('eating a cooked serve counts its macros, leaves the pantry alone and can be undone', () => {
  const made = cook(start(), {});
  const s = C.eatServe(made, 'b1', { id: 'e1', day: DAY });
  assert.equal(C.dayEaten(s.log, DAY).kcal, 500);
  assert.equal(C.dayEaten(s.log, '2026-12-02').count, 0);
  assert.deepEqual(s.pantry, made.pantry);
  const back = C.undoMade(s, 'eat', 'e1');
  assert.equal(back.batches[0].left, 4);
  assert.equal(back.log.length, 0);
  assert.equal(C.eatServe({ ...s, batches: [{ ...s.batches[0], left: 0 }] }, 'b1', { id: 'x', day: DAY }).log.length, 1);
});

test('a meal made fresh takes one serve from the pantry; counting only the macros takes nothing', () => {
  const opts = { kind: 'eat', id: 'e', day: DAY };
  assert.equal(C.saveMade(start(), opts, stew, {}, { serves: 1 }, cat).pantry.chicken_breast.g, 850);
  const s = C.saveMade(start(), opts, stew, {}, { serves: 1, fromPantry: false }, cat);
  assert.equal(s.pantry.chicken_breast.g, 1000);
  assert.equal(C.dayEaten(s.log, DAY).p, 40);
});

test('meals without macros are named, not counted as zero; typed macros are used as they are', () => {
  const opts = { kind: 'eat', id: 'e', day: DAY };
  const s = C.saveMade(start(), opts, { ...stew, noMacros: true }, {}, { serves: 1 }, cat);
  assert.deepEqual(C.dayEaten(s.log, DAY).missing, ['Stew']);
  const t = C.saveMade(start(), { ...opts, name: 'Pizza' }, { id: null, name: '', servings: 1, kcal: 0, p: 0, c: 0, f: 0, items: [] }, {}, { serves: 1, macros: { kcal: 800, p: 30, c: 90, f: 30 } }, cat);
  assert.equal(C.dayEaten(t.log, DAY).kcal, 800);
  assert.equal(t.log[0].name, 'Pizza');
});

test('the same meal planned twice needs logging twice, and anything else is extra', () => {
  const log = [{ meal: 'a', day: DAY }, { meal: 'z', day: DAY }, { meal: 'a', day: '2026-12-02' }];
  const { planned, extra } = C.dayRows(['a', 'a', 'b'], log, DAY);
  assert.deepEqual(planned.map((x) => !!x.entry), [true, false, false]);
  assert.deepEqual(extra.map((x) => x.meal), ['z']);
});

test('counting keeps minimums and dates, adds new items, and gives a fresh date after running out', () => {
  const p = C.countPantry({ oats: { g: 500, min: 200, useBy: '2027-01-01' }, rice_dry: { g: 0, useBy: '2026-01-01' } }, { oats: 120, rice_dry: 900, spinach: 0, nope: 5 }, cat, DAY, 7);
  assert.deepEqual(p.oats, { g: 120, min: 200, useBy: '2027-01-01', at: 7 });
  assert.ok(p.rice_dry.useBy > DAY);
  assert.equal(p.spinach.g, 0);
  assert.equal(p.nope, undefined);
});

test('a fresh meal is bought for the days it is on; a batch is bought whole', () => {
  const sachet = { id: 'q', name: 'Q', weekly: true, servings: 2, items: [item('oats', 90)] };
  const week = [['q', 'stew'], [], [], [], [], [], []];
  assert.equal(C.oneAtATime(sachet), true);
  assert.equal(C.oneAtATime(stew), false);
  assert.equal(C.oneAtATime({ ...stew, fresh: true }), true);
  const use = C.weeklyUse([sachet, { ...stew, weekly: true }], {}, cat, week);
  assert.equal(use.get('oats'), 45);
  assert.equal(use.get('chicken_breast'), 600);
});
