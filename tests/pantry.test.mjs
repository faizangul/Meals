import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../core.js';

const { ingredients } = JSON.parse(readFileSync(new URL('../data/ingredients.json', import.meta.url), 'utf8'));
const cat = C.indexCatalogue(ingredients);
const TODAY = '2026-12-01';

const item = (ing, g, extra = {}) => ({ text: ing, name: ing, ing, q: g, unit: 'g', g, optional: false, ...extra });
const meal = (id, ings, over = {}) => ({ id, name: id, servings: 2, kcal: 500, p: 40, c: 50, f: 10, tags: ['savoury'], items: ings.map(([i, g]) => item(i, g)), steps: [], ...over });

test('dates are local calendar days and cross months cleanly', () => {
  assert.equal(C.addDays('2026-11-29', 3), '2026-12-02');
  assert.equal(C.daysBetween('2026-12-01', '2026-12-04'), 3);
  assert.equal(C.daysBetween('2026-12-04', '2026-12-01'), -3);
  assert.equal(C.dayKey(new Date(2026, 11, 1, 23, 30)), '2026-12-01');
});

test('a default use-by follows the aisle', () => {
  assert.equal(C.defaultUseBy(cat.get('chicken_breast'), TODAY), '2026-12-04');
  assert.equal(C.defaultUseBy(cat.get('rice_dry'), TODAY), C.addDays(TODAY, 180));
});

test('buying more keeps the earlier use-by and adds the amount', () => {
  let p = C.addToPantry({}, cat.get('chicken_breast'), 500, TODAY, '2026-12-02');
  p = C.addToPantry(p, cat.get('chicken_breast'), 1000, TODAY, '2026-12-05');
  assert.deepEqual(p.chicken_breast, { g: 1500, useBy: '2026-12-02' });
});

test('expiring items come soonest first and include anything past its date', () => {
  const p = { spinach: { g: 100, useBy: '2026-11-30' }, chicken_breast: { g: 500, useBy: '2026-12-03' }, rice_dry: { g: 900, useBy: '2027-05-01' } };
  const soon = C.expiringSoon(p, cat, TODAY, 3);
  assert.deepEqual(soon.map((x) => [x.id, x.left]), [['spinach', -1], ['chicken_breast', 2]]);
});

test('shopping list only buys the shortfall', () => {
  const r = meal('a', [['chicken_breast', 1000]]);
  const ch = cat.get('chicken_breast');
  const l = C.shoppingList([{ recipe: r, adj: {} }], cat, {}, new Set(), { chicken_breast: { g: 1000 - ch.pack + 1, useBy: TODAY } });
  assert.equal(l.buy.length, 1);
  assert.equal(l.buy[0].packs, 1);
  assert.equal(l.buy[0].short, ch.pack - 1);
});

test('enough at home moves an item off the list', () => {
  const r = meal('a', [['chicken_breast', 400]]);
  const l = C.shoppingList([{ recipe: r, adj: {} }], cat, {}, new Set(), { chicken_breast: { g: 600, useBy: TODAY } });
  assert.equal(l.buy.length, 0);
  assert.equal(l.owned[0].atHome, 400);
});

test('an amount marked unknown counts as enough', () => {
  const r = meal('a', [['chicken_breast', 400]]);
  const l = C.shoppingList([{ recipe: r, adj: {} }], cat, {}, new Set(), { chicken_breast: { g: null } });
  assert.equal(l.buy.length, 0);
});

test('a staple below its minimum is added even with no meals planned', () => {
  const l = C.shoppingList([], cat, {}, new Set(), { rice_dry: { g: 200, min: 1000 } });
  assert.equal(l.buy.length, 1);
  assert.equal(l.buy[0].low, true);
  assert.equal(l.buy[0].short, 800);
});

test('cooking takes the amount used out of the pantry', () => {
  const r = meal('a', [['chicken_breast', 400], ['spinach', 100]]);
  const v = C.viewRecipe(r, {}, cat);
  const { pantry, used } = C.useFromPantry({ chicken_breast: { g: 1000, useBy: TODAY }, spinach: { g: 100, useBy: TODAY }, rice_dry: { g: 50, min: 500 } }, v);
  assert.equal(pantry.chicken_breast.g, 600);
  assert.equal(pantry.spinach, undefined);
  assert.equal(pantry.rice_dry.g, 50);
  assert.deepEqual(used.sort(), ['chicken_breast', 'spinach']);
});

test('a staple used up stays listed at zero so it gets restocked', () => {
  const r = meal('a', [['rice_dry', 500]]);
  const { pantry } = C.useFromPantry({ rice_dry: { g: 300, min: 1000 } }, C.viewRecipe(r, {}, cat));
  assert.equal(pantry.rice_dry.g, 0);
});

test('suggestions favour meals that use food about to go off', () => {
  const recs = [meal('a', [['beef_lean', 400]]), meal('b', [['spinach', 200], ['chicken_breast', 400]])];
  const plain = C.suggest(recs, {}, cat, {}, {}, { mode: 'casual', type: 'meal', seed: 1, now: 0 });
  const boosted = C.suggest(recs, {}, cat, {}, {}, { mode: 'casual', type: 'meal', seed: 1, now: 0, useSoon: ['spinach'] });
  const at = (l) => l.find((x) => x.recipe.id === 'b').score;
  assert.ok(at(boosted) > at(plain));
  assert.match(boosted.find((x) => x.recipe.id === 'b').why[0], /spinach before it goes off/);
});

test('rotation never repeats a meal across the three weeks when there are enough', () => {
  const recs = Array.from({ length: 12 }, (_, i) => meal(`m${i}`, [[i % 2 ? 'chicken_breast' : 'beef_lean', 400], ['spinach', 100]]));
  const { weeks, short } = C.fillRotation(recs, {}, cat, {}, {}, { mode: 'casual', perWeek: 4, seed: 1, now: 0 });
  assert.equal(short, false);
  assert.deepEqual(weeks.map((w) => w.length), [4, 4, 4]);
  assert.equal(new Set(weeks.flat()).size, 12);
});

test('rotation leaves out meals rated 1 star and diet exclusions', () => {
  const recs = [meal('ok', [['beef_lean', 400]]), meal('hated', [['beef_lean', 400]]), meal('fish', [['prawns', 400]], { tags: ['seafood'] })];
  const history = { hated: { log: [{ at: 0, stars: 1 }] } };
  const { weeks, short } = C.fillRotation(recs, history, cat, {}, {}, { mode: 'casual', perWeek: 1, diet: ['seafood'], now: 100 * 86400000 });
  assert.equal(short, true);
  assert.ok(weeks.flat().every((id) => id === 'ok'));
});

test('within a week, meals that share perishables are preferred', () => {
  const recs = [meal('a', [['chicken_breast', 400], ['spinach', 100]]), meal('b', [['chicken_breast', 400], ['spinach', 100]]), meal('c', [['prawns', 400], ['mushrooms', 100]]), meal('d', [['beef_lean', 400], ['zucchini', 100]])];
  const { weeks } = C.fillRotation(recs, {}, cat, {}, {}, { mode: 'casual', perWeek: 2, seed: 3, now: 0 });
  const withA = weeks.find((w) => w.includes('a'));
  if (withA[0] === 'a' || withA[0] === 'b') assert.deepEqual([...withA].sort(), ['a', 'b']);
  assert.deepEqual(C.sharedPerishables(['a', 'b'], recs, cat).map((x) => x.ingredient.id).sort(), ['chicken_breast', 'spinach']);
});

test('the week number cycles A, B, C from the start Monday', () => {
  assert.equal(C.weekStart('2026-12-03'), '2026-11-30');
  assert.equal(C.rotationWeek('2026-11-30', '2026-12-06'), 0);
  assert.equal(C.rotationWeek('2026-11-30', '2026-12-07'), 1);
  assert.equal(C.rotationWeek('2026-11-30', '2026-12-21'), 0);
  assert.equal(C.rotationWeek('2026-11-30', '2026-11-29'), 2);
});

test('swap options skip meals already in the rotation and rank shared ingredients first', () => {
  const recs = [meal('a', [['chicken_breast', 400]]), meal('b', [['beef_lean', 400]]), meal('c', [['chicken_breast', 300]]), meal('d', [['prawns', 300]])];
  const opts = C.swapOptions([['a', 'b'], [], []], 0, 'b', recs, {}, cat, []);
  assert.deepEqual(opts.map((o) => o.recipe.id), ['c', 'd']);
  assert.deepEqual(opts[0].shared, ['Chicken breast']);
});

test('your own ingredient is cleaned up and gets sensible defaults', () => {
  const tofu = C.makeIngredient({ name: '  Firm   tofu ', aisle: 'Dairy & eggs', kcal: '144', p: '15', c: '', f: 'x' }, 'own-1');
  assert.equal(tofu.name, 'Firm tofu');
  assert.deepEqual([tofu.kcal, tofu.p, tofu.c, tofu.f], [144, 15, 0, 0]);
  assert.equal(tofu.pack, 100);
  assert.equal(C.makeIngredient({ name: 'Bao bun', each: '35' }).pack, 35);
  assert.equal(C.makeIngredient({ name: 'Thing', aisle: 'Nope' }).aisle, 'Pantry');
  assert.throws(() => C.makeIngredient({ name: ' ' }), /name/);
});

test('a typed recipe line finds your own ingredient first, even with brackets in the name', () => {
  const own = C.makeIngredient({ name: 'Gochujang (paste)', kcal: 200 }, 'own-g');
  const rows = C.withOwn([own], ingredients);
  assert.equal(C.parseIngredientLine('2 tbsp gochujang (paste)', rows).ing, 'own-g');
  const egg = C.makeIngredient({ name: 'Duck egg', each: 70 }, 'own-e');
  assert.equal(C.gramsOf(6, 'pcs', egg), 420);
});

test('your own ingredient is priced, stocked and costed like any other', () => {
  const tofu = C.makeIngredient({ name: 'Tofu', aisle: 'Dairy & eggs' }, 'own-t');
  const c2 = C.indexCatalogue(C.withOwn([tofu], ingredients));
  const r = meal('t', [['own-t', 300]]);
  const prices = { 'own-t': { price: 4, amount: 450, unit: 'g' } };
  const l = C.shoppingList([{ recipe: r, adj: {} }], c2, prices);
  assert.equal(l.buy[0].cost, 4);
  assert.equal(C.defaultUseBy(tofu, TODAY), '2026-12-08');
});
