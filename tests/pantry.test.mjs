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

test('an every-week meal sets its own reminder level, from what it uses', () => {
  const recs = [meal('a', [['oats', 250], ['greek_yoghurt', 500]], { weekly: true }), meal('b', [['greek_yoghurt', 250]], { weekly: true }), meal('c', [['rice_dry', 500]])];
  const use = C.weeklyUse(recs, {}, cat);
  assert.deepEqual([...use], [['oats', 250], ['greek_yoghurt', 750]]);
  const low = C.lowStock({ oats: { g: 250 }, greek_yoghurt: { g: 400 } }, cat, use);
  assert.deepEqual(low.map((x) => [x.id, x.short]), [['greek_yoghurt', 350]]);
  assert.deepEqual(C.lowStock({ oats: { g: null } }, cat, use).map((x) => x.id), ['greek_yoghurt']);
});

test('every-week meals are on the shopping list once, planned or not', () => {
  const recs = [meal('a', [['chicken_mince', 500]], { weekly: true })];
  const buy = (plan, pantry) => C.shoppingList(C.withWeekly(plan, recs, {}), cat, {}, new Set(), pantry).buy;
  assert.equal(buy([], {})[0].packs, 1);
  assert.equal(buy([{ recipe: recs[0], adj: {} }], {})[0].packs, 1);
  assert.equal(buy([{ recipe: recs[0], adj: {} }], { chicken_mince: { g: 500 } }).length, 0);
});

test('a file with ingredients, prices and stock only fills gaps', () => {
  const mine = C.makeIngredient({ name: 'Tofu' }, 'own-mine');
  const state = { custom: [mine], prices: { oats: { price: 9, amount: 1, unit: 'kg' } }, pantry: { oats: { g: 70 } } };
  const data = { format: 'meals-pack', recipes: [meal('a', [['own-tofu', 300], ['own-new', 5]])],
    ingredients: [{ id: 'own-tofu', name: 'tofu' }, { id: 'own-new', name: 'New thing', each: 1, tsp: 5, pack: 6, packLabel: '6 pack' }],
    prices: { oats: { price: 1, amount: 500, unit: 'g' }, 'own-tofu': { price: 2, amount: 300, unit: 'g', brand: 'B' } },
    stock: [{ id: 'oats', g: 500 }, { id: 'own-tofu', g: 300 }, { id: 'own-new', g: 1, min: 1 }] };
  const out = C.mergePack(state, data, ingredients);
  assert.deepEqual(out.custom.map((x) => x.id), ['own-mine', 'own-new']);
  assert.deepEqual([out.custom[1].pack, out.custom[1].packLabel, out.custom[1].tsp], [6, '6 pack', 5]);
  assert.equal(out.prices.oats.price, 9);
  assert.equal(out.prices['own-mine'].brand, 'B');
  assert.deepEqual(out.pantry, { oats: { g: 70 }, 'own-new': { g: 0, min: 1 } });
  assert.deepEqual(out.ask, [{ id: 'own-mine', g: 300 }, { id: 'own-new', g: 1 }]);
  assert.deepEqual(out.recipes[0].items.map((i) => i.ing), ['own-mine', 'own-new']);
  assert.equal(state.custom.length, 1);
});

test('a plain recipe file still imports and changes nothing else', () => {
  const state = { custom: [], prices: {}, pantry: { oats: { g: 70 } } };
  const out = C.mergePack(state, { format: 'meals-pack', recipes: [meal('a', [['oats', 10]])] }, ingredients);
  assert.deepEqual([out.custom, out.prices, out.pantry, out.ask], [[], {}, state.pantry, []]);
});

test('a locked file opens only with its code, however it is typed', async () => {
  const box = await C.lockPack({ a: 'é 1' }, 'abcd-efgh');
  assert.ok(!JSON.stringify(box).includes('é'));
  assert.deepEqual(await C.unlockPack(box, ' ABCD efgh '), { a: 'é 1' });
  await assert.rejects(C.unlockPack(box, 'abcd-efgx'), /code/);
});

test('every-week meals stay out of the three-week rotation', () => {
  const recs = [meal('a', [['beef_lean', 400]], { weekly: true }), meal('b', [['beef_lean', 400]])];
  assert.ok(!C.fillRotation(recs, {}, cat, {}, {}, { mode: 'casual', perWeek: 1, now: 0 }).weeks.flat().includes('a'));
});

test('day and week macros add up one serve of each meal and flag meals without macros', () => {
  const recs = [meal('a', [['oats', 100]]), meal('b', [['oats', 100]], { kcal: 300, p: 10 }), meal('x', [], { noMacros: true, kcal: 0 })];
  const week = [['a', 'b'], ['a', 'x', 'gone'], [], [], [], [], ['a', 'a']];
  const w = C.weekMacros(week, recs, {}, cat);
  assert.deepEqual(w.days[0], { kcal: 800, p: 50, c: 100, f: 20, missing: [] });
  assert.deepEqual([w.days[1].kcal, w.days[1].missing, w.days[6].kcal, w.count], [500, ['x'], 1000, 3]);
  assert.equal(Math.round(w.avg.kcal), 767);
  assert.deepEqual(w.avg.missing, ['x']);
  assert.equal(C.servesPlanned(week, 'a'), 4);
  assert.equal(C.dayIndex('2026-12-06'), 6);
});

test('a file can bring a week, but never replaces one already set', () => {
  const data = { format: 'meals-pack', recipes: [meal('a', [['oats', 10]])], week: [['a', 'nope'], [], [], [], [], [], []], stock: [{ id: 'oats', g: 500, oldMin: 2 }] };
  const out = C.mergePack({ pantry: { oats: { g: 5, min: 2 } } }, data, ingredients);
  assert.deepEqual(out.week[0], ['a']);
  assert.deepEqual(out.pantry.oats, { g: 5 });
  const mine = [[], [], [], [], [], [], ['a']];
  assert.equal(C.mergePack({ week: mine, pantry: { oats: { g: 5, min: 3 } } }, data, ingredients).week, mine);
});

test('seasonings and switched-off items need no macros', () => {
  assert.ok(C.AISLES.includes('Seasonings'));
  const salt = ingredients.find((x) => x.id === 'salt');
  assert.equal(salt.aisle, 'Seasonings');
  assert.equal(C.tracksMacros(salt), false);
  assert.equal(C.needsMacros(salt), false);
  const paprika = C.makeIngredient({ name: 'Paprika', aisle: 'Seasonings' }, 'own-p');
  assert.equal(C.needsMacros(paprika), false);
  const stock = C.makeIngredient({ name: 'Stock cube', aisle: 'Pantry', noMacros: true }, 'own-s');
  assert.equal(stock.noMacros, true);
  assert.equal(C.needsMacros(stock), false);
  const tofu = C.makeIngredient({ name: 'Tofu', aisle: 'Pantry' }, 'own-t');
  assert.equal(C.needsMacros(tofu), true);
  assert.equal('noMacros' in tofu, false);
  // The switch can be turned off and back on, and leaving it out keeps it as it was.
  let custom = C.editIngredient([], [tofu], 'own-t', { noMacros: true });
  assert.equal(custom[0].noMacros, true);
  custom = C.editIngredient(custom, custom, 'own-t', { name: 'Firm tofu' });
  assert.equal(custom[0].noMacros, true);
  custom = C.editIngredient(custom, custom, 'own-t', { noMacros: false });
  assert.equal('noMacros' in custom[0], false);
  assert.equal(C.defaultUseBy(salt, '2026-01-01'), '2027-01-01');
});
