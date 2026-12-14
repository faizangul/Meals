import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../core.js';

const { ingredients } = JSON.parse(readFileSync(new URL('../data/ingredients.json', import.meta.url), 'utf8'));
const cat = C.indexCatalogue(ingredients);
const MON = '2026-12-07';
const item = (ing, g) => ({ text: ing, name: ing, ing, q: g, unit: 'g', g, optional: false });
const meal = (id, ings, over = {}) => ({ id, name: id, servings: 4, kcal: 500, p: 40, c: 50, f: 10, tags: [], items: ings.map(([i, g]) => item(i, g)), steps: [], own: true, weekly: true, ...over });
const bowl = meal('Bowl', [['chicken_breast', 800], ['rice_dry', 400], ['salt', 2]]);
const wrap = meal('Wrap', [['chicken_breast', 600]]);

test('weekdays come out in local time', () => {
  assert.equal(C.weekdayOf(MON), 1);
  assert.equal(C.WEEKDAYS[C.weekdayOf('2026-12-13')], 'Sun');
});

test('no cook days: the shop list is exactly what it was', () => {
  const recipes = [bowl, wrap];
  const a = C.shopWithPlan(recipes, {}, {}, cat, {}, {}, [], MON);
  const b = C.nextShop(recipes, {}, cat, {}, {}, []);
  assert.equal(a.plan, null);
  assert.deepEqual(a.buy, b.buy);
  assert.equal(a.total, b.total);
});

test('cooking twice a week: meat is bought close to each cook, not all at once', () => {
  // Bowl on Wed and Sat, eaten over 3 days. Chicken keeps 3 days, rice 180.
  const cook = { Bowl: { days: [3, 6], over: 3 } };
  const p = C.cookPlan([bowl], {}, cook, cat, {}, {}, MON, 7);
  assert.deepEqual(p.cooks.map((c) => c.day), ['2026-12-09', '2026-12-12']);
  // Two trips: the day before Wed takes in both rice needs (keeps), Sat's chicken can't be bought Tue? It can (Sat − 3 = Wed > Tue).
  assert.deepEqual(p.shops.map((s) => s.day), ['2026-12-08', '2026-12-11']);
  const first = new Map(p.shops[0].buy.map((r) => [r.ingredient.id, r]));
  assert.ok(first.has('chicken_breast') && first.has('rice_dry'));
  const second = new Map(p.shops[1].buy.map((r) => [r.ingredient.id, r]));
  assert.ok(second.has('chicken_breast'));
  // The first rice pack covers Saturday too, so it isn't bought twice.
  assert.ok(!second.has('rice_dry') || first.get('rice_dry').packs * first.get('rice_dry').packG < 800);
  // Eating days follow the cook.
  assert.deepEqual(p.timeline.filter((d) => d.eating.length).map((d) => d.day), ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
});

test('a pantry that already covers the first cook means no shop before it', () => {
  const cook = { Bowl: { days: [3], over: 4 } };
  const p = C.cookPlan([bowl], {}, cook, cat, {}, { chicken_breast: { g: 1000 }, rice_dry: { g: 1000 }, salt: { g: null } }, MON, 7);
  assert.equal(p.shops.length, 0);
  const wed = p.timeline.find((d) => d.day === '2026-12-09').cooks[0];
  const after = new Map(wed.after.map((x) => [x.ingredient.id, x.g]));
  assert.equal(after.get('chicken_breast'), 200);
  assert.equal(after.get('rice_dry'), 600);
  assert.equal(after.get('salt'), null); // "some" stays some
});

test('serves come from the meal\'s servings and scale what is bought', () => {
  const cook = { Wrap: { days: [2], over: 2 } };
  const two = C.cookPlan([wrap], { Wrap: { servings: 2 } }, cook, cat, {}, {}, MON, 7);
  const four = C.cookPlan([wrap], {}, cook, cat, {}, {}, MON, 7);
  assert.equal(two.shops[0].buy[0].g * 2, four.shops[0].buy[0].g);
  assert.equal(two.cooks[0].serves, 2);
});

test('meals off the regular list, or with no days, are not planned', () => {
  const cook = { Bowl: { days: [3] }, Wrap: { days: [] } };
  assert.deepEqual(C.planned([{ ...bowl, weekly: false }, wrap], cook), []);
});

test('with a plan, the shop list is the next trip plus anything added', () => {
  const cook = { Bowl: { days: [3], over: 4 } };
  const l = C.shopWithPlan([bowl, wrap], {}, cook, cat, {}, {}, ['milk'], MON);
  assert.equal(l.day, '2026-12-08');
  const ids = l.buy.map((r) => r.ingredient.id);
  assert.ok(ids.includes('chicken_breast') && ids.includes('rice_dry') && ids.includes('milk'));
  // Wrap has no cook days, so one round of it still joins the list, merged into the same chicken row.
  assert.equal(ids.filter((x) => x === 'chicken_breast').length, 1);
  const chicken = l.buy.find((r) => r.ingredient.id === 'chicken_breast');
  assert.deepEqual(chicken.recipes.sort(), ['Bowl', 'Wrap']);
});

test('a cook already made today is not bought again, and still shows with its eating days', () => {
  const cook = { Bowl: { days: [1], over: 3 } };
  const batches = [{ id: 'b1', meal: 'Bowl', day: MON, serves: 4, left: 4 }];
  const p = C.cookPlan([bowl], {}, cook, cat, {}, { chicken_breast: { g: 0 }, rice_dry: { g: 0 } }, MON, 7, batches);
  assert.equal(p.shops.length, 0);
  assert.equal(p.timeline[0].cooks[0].cooked, true);
  assert.deepEqual(p.timeline.filter((d) => d.eating.length).map((d) => d.day), [MON, '2026-12-08', '2026-12-09']);
  const l = C.shopWithPlan([bowl], {}, cook, cat, {}, { chicken_breast: { g: 0 }, rice_dry: { g: 0 } }, [], MON, batches);
  // Nothing today; the next shop is for next Monday's cook.
  assert.equal(l.day, '2026-12-13');
});

test('one weekly shop buys what keeps; a top-up only for what would not', () => {
  // Cook Sun and Wed, weekly shop Saturday. Today is Monday.
  const cook = { Bowl: { days: [0, 3], over: 3 } };
  const p = C.cookPlan([bowl], {}, cook, cat, {}, {}, MON, 14, [], { shopDay: 6 });
  const days = p.shops.map((s) => [s.day, s.top]);
  // Tue 8: top-up, Wed's cook comes before the first Saturday. Sat 12: the weekly shop.
  // Tue 15: top-up for chicken only, which won't keep from Saturday to Wednesday.
  assert.deepEqual(days, [['2026-12-08', true], ['2026-12-12', false], ['2026-12-15', true], ['2026-12-19', false]]);
  // Saturday: chicken for Sunday, and rice for both (Tuesday's pack left 600 g of the 800 g needed). No top-up for rice.
  const sat = p.shops[1].buy.map((r) => r.ingredient.id).sort();
  assert.deepEqual(sat, ['chicken_breast', 'rice_dry']);
  const tue = p.shops[2];
  assert.deepEqual(tue.buy.map((r) => r.ingredient.id), ['chicken_breast']);
  assert.deepEqual(tue.why.map((x) => x.id), ['chicken_breast']);
});

test('freezing meat on the weekly shop removes the mid-week top-up', () => {
  const cook = { Bowl: { days: [0, 3], over: 3 } };
  const p = C.cookPlan([bowl], {}, cook, cat, {}, {}, MON, 14, [], { shopDay: 6, freeze: true });
  assert.deepEqual(p.shops.map((s) => [s.day, s.top]), [['2026-12-08', true], ['2026-12-12', false], ['2026-12-19', false]]);
  // Saturday buys chicken for both Sunday and Wednesday: 1.6 kg in 1 kg packs.
  const chicken = p.shops[1].buy.find((r) => r.ingredient.id === 'chicken_breast');
  assert.equal(chicken.packs, 2);
});

test('a cook on the weekly shop day itself is bought that morning', () => {
  const cook = { Bowl: { days: [6], over: 4 } };
  const p = C.cookPlan([bowl], {}, cook, cat, {}, {}, MON, 7, [], { shopDay: 6 });
  assert.deepEqual(p.shops.map((s) => [s.day, s.top]), [['2026-12-12', false]]);
});

test('the export for Claude: own meals in full, cookbook by name, items without pantry amounts', () => {
  const book = { ...meal('book-1', [['rice_dry', 100]]), own: false, name: 'Book curry', steps: ['secret step'] };
  const own = { ...bowl, id: 'own-x', name: 'My bowl', steps: ['Cook it'] };
  const st = {
    target: { kcal: 2200, p: 160, c: 220, f: 70 }, shopDay: 6, freezeMeat: true,
    cook: { 'own-x': { days: [0, 3], over: 4 } }, adjust: { 'own-x': { servings: 4 } },
    pantry: { rice_dry: { g: 500, note: 'Sunrice', min: 1000 }, chicken_breast: { g: 0 } },
    prices: { rice_dry: { price: 4, amount: 1, unit: 'kg' } }, stores: { rice_dry: 'Aldi' }, custom: [], extra: [], dropped: [],
  };
  const x = C.exportForClaude(st, [own, book, meal('book-2', [['rice_dry', 1]], { own: false, weekly: false })], cat, MON);
  assert.equal(x.format, 'meals-export');
  assert.deepEqual(x.settings.weeklyShopDay, 'Sat');
  assert.deepEqual(x.meals.map((m) => m.name), ['My bowl', 'Book curry']);
  const mine = x.meals[0];
  assert.deepEqual(mine.cookDays, ['Sun', 'Wed']);
  assert.equal(mine.servingsPerCook, 4);
  assert.equal(mine.ingredients.length, 3);
  assert.equal(x.meals[1].ingredients, undefined);
  assert.equal(x.meals[1].steps, undefined);
  assert.ok(!JSON.stringify(x).includes('secret step'));
  const rice = x.items.find((i) => i.id === 'rice_dry');
  assert.equal(rice.brand, 'Sunrice');
  assert.equal(rice.store, 'Aldi');
  assert.equal(rice.keepAtLeastG, 1000);
  assert.ok(!('g' in rice));
  assert.equal(x.items.find((i) => i.id === 'salt').trackMacros, false);
});

test('a meal on the plan and one off it that share an item buy whole packs once, by total grams', () => {
  // Cheese: 100 g for the planned meal + 40 g for the unplanned one = 1 pack of 500 g, not 2.
  const pasta = meal('Pasta', [['chicken_breast', 500], ['salt', 2]], { servings: 4 });
  const eggs = meal('Eggs', [['salt', 1]], { servings: 1 });
  const cook = { Pasta: { days: [0], over: 4 } };
  const prices = { salt: { price: 2, amount: 1000, unit: 'g' } };
  const l = C.shopWithPlan([pasta, eggs], {}, cook, cat, prices, {}, [], MON, [], { shopDay: 6 });
  const salt = l.buy.find((r) => r.ingredient.id === 'salt');
  assert.equal(salt.packs, 1);
  assert.equal(salt.cost, 2);
  assert.deepEqual(salt.recipes.sort(), ['Eggs', 'Pasta']);
});

test('something added by hand that the plan buys anyway is bought once', () => {
  const pasta = meal('Pasta', [['chicken_breast', 500]], { servings: 4 });
  const prices = { chicken_breast: { price: 9, amount: 500, unit: 'g' } };
  const l = C.shopWithPlan([pasta], {}, { Pasta: { days: [0], over: 4 } }, cat, prices, {}, ['chicken_breast'], MON, [], { shopDay: 6 });
  const chicken = l.buy.find((r) => r.ingredient.id === 'chicken_breast');
  assert.equal(chicken.packs, 1);
  assert.equal(l.total, 9);
});

test('loading a saved setup replaces its items, prices, stores and plan, and leaves pantry amounts alone', () => {
  const r = { ...meal('own-m', [['own-e', 100]]), name: 'Eggs' };
  const data = {
    format: 'meals-pack', version: 2, recipes: [r],
    ingredients: [{ id: 'own-e', name: 'Egg', aisle: 'Dairy & eggs', kcal: 143, p: 12, c: 1, f: 10, each: 50 }],
    prices: { 'own-e': { price: 5, amount: 12, unit: 'pcs' } }, stores: { 'own-e': ' Aldi ' }, brands: { 'own-e': 'Free range' }, descriptions: { 'own-e': 'Large' },
    plan: { cook: { 'own-m': { days: [0], over: 4 } }, servings: { 'own-m': 4 }, shopDay: 6, freezeMeat: true },
  };
  const before = {
    custom: [{ ...C.makeIngredient({ name: 'Egg' }, 'own-e') }, C.makeIngredient({ name: 'Other' }, 'own-o')],
    prices: { 'own-e': { price: 9, amount: 1, unit: 'pcs' } }, stores: {}, pantry: { 'own-e': { g: 300, useBy: '2026-12-20' } },
    cook: {}, adjust: {}, shopDay: 3, freezeMeat: false, dropped: ['own-e'],
  };
  const x = C.applySetup(before, data, ingredients);
  assert.equal(x.custom.find((i) => i.id === 'own-e').each, 50);
  assert.ok(x.custom.some((i) => i.id === 'own-o'));
  assert.equal(x.prices['own-e'].price, 5);
  assert.equal(x.stores['own-e'], 'Aldi');
  assert.deepEqual(x.pantry['own-e'], { g: 300, useBy: '2026-12-20', note: 'Free range', desc: 'Large' });
  assert.deepEqual(x.cook['own-m'], { days: [0], over: 4 });
  assert.equal(x.adjust['own-m'].servings, 4);
  assert.equal(x.shopDay, 6);
  assert.equal(x.freezeMeat, true);
  assert.deepEqual(x.dropped, []);
  assert.equal(x.recipes.length, 1);
});

test('a saved setup can remove items from the phone, and they stay removed', () => {
  const data = { format: 'meals-pack', version: 2, recipes: [{ ...meal('own-m', [['own-oats', 50]]), name: 'Oats' }], ingredients: [], drop: ['own-milk'] };
  const before = {
    custom: [C.makeIngredient({ name: 'Milk' }, 'own-milk'), C.makeIngredient({ name: 'Oats' }, 'own-oats')],
    prices: { 'own-milk': { price: 3, amount: 1000, unit: 'ml' } }, stores: { 'own-milk': 'Coles' },
    pantry: { 'own-milk': { g: 500 }, 'own-oats': { g: 200 } }, extra: ['own-milk'], ticked: ['own-milk'], dropped: [],
  };
  const x = C.applySetup(before, data, ingredients);
  assert.deepEqual(x.custom.map((i) => i.id), ['own-oats']);
  assert.equal(x.prices['own-milk'], undefined);
  assert.equal(x.stores['own-milk'], undefined);
  assert.equal(x.pantry['own-milk'], undefined);
  assert.deepEqual(x.pantry['own-oats'], { g: 200 });
  assert.deepEqual(x.extra, []);
  assert.deepEqual(x.ticked, []);
  assert.deepEqual(x.dropped, ['own-milk']);
});

test('a batch is eaten until the same meal is cooked again', () => {
  // Sunday and Thursday cooks, 4 serves eaten over 4 days: Sun–Wed, then Thu–Sat.
  const cook = { Bowl: { days: [0, 4], over: 4 } };
  const p = C.cookPlan([bowl], {}, cook, cat, {}, {}, '2026-12-13', 7);
  const eating = p.timeline.map((d) => `${C.WEEKDAYS[C.weekdayOf(d.day)]}:${d.eating.map((e) => e.from.slice(8)).join('+')}`);
  assert.deepEqual(eating, ['Sun:13', 'Mon:13', 'Tue:13', 'Wed:13', 'Thu:17', 'Fri:17', 'Sat:17']);
});

test('a one-serve meal eaten fresh today counts as made, so it is not bought again', () => {
  const egg = { ...meal('Egg', [['chicken_breast', 100]]), servings: 1 };
  const cook = { Egg: { days: [0, 1, 2, 3, 4, 5, 6], over: 1 } };
  const log = [{ id: 'x', meal: 'Egg', day: MON, serves: 1 }];
  const p = C.cookPlan([egg], {}, cook, cat, {}, { chicken_breast: { g: 0 } }, MON, 2, [], { log });
  assert.equal(p.timeline[0].cooks[0].cooked, true);
  // Only tomorrow's breakfast needs buying.
  assert.equal(p.shops.length, 1);
  assert.equal(p.shops[0].buy[0].g, 100);
  // Eating a serve from a batch is not making it.
  const q = C.cookPlan([egg], {}, cook, cat, {}, {}, MON, 1, [], { log: [{ ...log[0], batch: 'b' }] });
  assert.equal(q.timeline[0].cooks[0].cooked, false);
});

test('an item can keep longer than its section, which saves a top-up', () => {
  const salad = meal('Salad', [['own-tom', 35]], { servings: 1 });
  const tom = C.makeIngredient({ name: 'Cherry Tomatoes', aisle: 'Fruit & veg', keeps: '10' }, 'own-tom');
  assert.equal(tom.keeps, 10);
  assert.equal(C.keepsFor(tom), 10);
  assert.equal(C.keepsFor({ aisle: 'Fruit & veg' }), 5);
  const cat2 = C.indexCatalogue([tom, ...ingredients]);
  const cook = { Salad: { days: [5], over: 1 } }; // Friday, six days after Saturday's shop
  const fresh = C.cookPlan([salad], {}, cook, C.indexCatalogue([{ ...tom, keeps: undefined }, ...ingredients]), {}, {}, '2026-12-12', 7, [], { shopDay: 6 });
  assert.equal(fresh.shops[0].top, true);
  const keeps = C.cookPlan([salad], {}, cook, cat2, {}, {}, '2026-12-12', 7, [], { shopDay: 6 });
  assert.equal(keeps.shops[0].top, false);
  assert.equal(C.editIngredient([tom], [tom], 'own-tom', { keeps: '' })[0].keeps, undefined);
});

test('week macros: eaten Monday to today, and what the plan gives in a whole week', () => {
  const log = [
    { meal: 'a', day: '2026-12-07', serves: 1, per: { kcal: 500, p: 40, c: 50, f: 10 } },
    { meal: 'a', day: '2026-12-08', serves: 2, per: { kcal: 500, p: 40, c: 50, f: 10 } },
    { meal: 'a', day: '2026-12-06', serves: 1, per: { kcal: 999, p: 99, c: 99, f: 99 } }, // last week's Sunday
  ];
  const w = C.weekEaten(log, '2026-12-09');
  assert.deepEqual([w.kcal, w.p, w.days, w.logged, w.from], [1500, 120, 3, 2, '2026-12-07']);
  // Bowl twice a week, 4 serves (its servings), at 500 kcal a serve.
  const p = C.plannedWeek([bowl, wrap], {}, { Bowl: { days: [0, 4], over: 4 } }, cat);
  assert.equal(p.serves, 8);
  assert.equal(p.kcal, 4000);
  assert.equal(p.p, 320);
});

test('bulk meat put in the freezer keeps for months, and thawing gives it its usual days', () => {
  const mince = cat.get('chicken_breast');
  let p = C.putAway({}, mince, 1500, MON, true);
  assert.deepEqual(p.chicken_breast, { g: 1500, useBy: C.addDays(MON, 90), frozen: true });
  // Fresh added on top: the fresh date is the one to watch, and it isn't all frozen any more.
  const mixed = C.putAway(p, mince, 500, MON, false);
  assert.equal(mixed.chicken_breast.g, 2000);
  assert.equal(mixed.chicken_breast.useBy, C.addDays(MON, 3));
  assert.equal(mixed.chicken_breast.frozen, undefined);
  p = C.setFrozen(p, mince, false, '2026-12-10');
  assert.deepEqual(p.chicken_breast, { g: 1500, useBy: '2026-12-13' });
  p = C.setFrozen(p, mince, true, '2026-12-10');
  assert.equal(p.chicken_breast.frozen, true);
});

test('bulk stock in the pantry shrinks the next weekly shop', () => {
  // Three jars of sauce-like stock already at home: the plan buys none of it.
  const cook = { Bowl: { days: [0], over: 4 } };
  const none = C.cookPlan([bowl], {}, cook, cat, {}, {}, MON, 14, [], { shopDay: 6 });
  const bulk = C.cookPlan([bowl], {}, cook, cat, {}, { rice_dry: { g: 3000 }, chicken_breast: { g: 2000, frozen: true } }, MON, 14, [], { shopDay: 6, freeze: true });
  const ids = (p) => p.shops.flatMap((s) => s.buy.map((r) => r.ingredient.id));
  assert.ok(ids(none).includes('rice_dry') && ids(none).includes('chicken_breast'));
  assert.ok(!ids(bulk).includes('rice_dry') && !ids(bulk).includes('chicken_breast'));
});

test('a jar keeps for months sealed, and only a week once a cook opens it', () => {
  const pesto = { ...C.makeIngredient({ name: 'Pesto', aisle: 'Pantry', keeps: 180, opened: 7 }, 'own-pesto') };
  const sauce = { ...C.makeIngredient({ name: 'Sauce', aisle: 'Pantry', opened: 7 }, 'own-sauce') };
  const c2 = C.indexCatalogue([pesto, sauce]);
  const prices = { 'own-pesto': { price: 2, amount: 190, unit: 'g' }, 'own-sauce': { price: 2, amount: 500, unit: 'g' } };
  let p = { 'own-pesto': { g: 380, useBy: '2027-06-01' }, 'own-sauce': { g: 1500, useBy: '2027-06-01' } };
  // A cook uses 85 g of pesto (one jar open) and a whole jar of sauce (two still sealed).
  p = { 'own-pesto': { ...p['own-pesto'], g: 295 }, 'own-sauce': { ...p['own-sauce'], g: 1000 } };
  p = C.markOpened(p, { 'own-pesto': 85, 'own-sauce': 500 }, c2, prices, MON);
  assert.deepEqual(p['own-pesto'], { g: 295, useBy: C.addDays(MON, 7), opened: true });
  assert.deepEqual(p['own-sauce'], { g: 1000, useBy: '2027-06-01' });
  // Finishing the open jar leaves one sealed jar: not opened any more.
  p = C.markOpened({ ...p, 'own-pesto': { ...p['own-pesto'], g: 190 } }, { 'own-pesto': 105 }, c2, prices, '2026-12-10');
  assert.deepEqual(p['own-pesto'], { g: 190, useBy: C.addDays('2026-12-10', 180) });
  // The weekly shop can buy jars for a cook more than a week away: sealed keep time decides.
  assert.equal(C.keepsFor(pesto), 180);
});

test('a serve costs its share of each priced pack, dearest first; unpriced items are listed, not counted', () => {
  const r = meal('Bowl', [['chicken_breast', 400], ['rice_dry', 200], ['salt', 4]]);
  const prices = { chicken_breast: { price: 10, amount: 1, unit: 'kg' }, rice_dry: { price: 2, amount: 1000, unit: 'g' } };
  const sc = C.serveCosts(C.viewRecipe(r, {}, cat, prices));
  assert.deepEqual(sc.rows.map((x) => x.id), ['chicken_breast', 'rice_dry']);
  assert.equal(sc.rows[0].g, 100);
  assert.equal(sc.rows[0].cost, 1);
  assert.equal(sc.rows[1].cost, 0.1);
  assert.ok(Math.abs(sc.total - 1.1) < 1e-9);
  assert.ok(Math.abs(sc.rows[0].share - 1 / 1.1) < 1e-9);
  assert.deepEqual(sc.unpriced, ['Salt']);
});

test('a usual week costs each planned meal\'s serves a week times its cost a serve', () => {
  const r = meal('Bowl', [['chicken_breast', 400], ['rice_dry', 200]]);
  const prices = { chicken_breast: { price: 10, amount: 1, unit: 'kg' }, rice_dry: { price: 2, amount: 1000, unit: 'g' } };
  const w = C.weekCost([r, meal('Other', [['rice_dry', 100]], { weekly: false })], { Bowl: { servings: 4 } }, { Bowl: { days: [0, 4], over: 4 } }, cat, prices);
  assert.equal(w.meals.length, 1);
  assert.equal(w.meals[0].serves, 8);
  assert.ok(Math.abs(w.total - 8.8) < 1e-9);
});

test('what you ate this week costs its meals by the serve and other food by the pack share; last week is left out', () => {
  const r = meal('Bowl', [['chicken_breast', 400], ['rice_dry', 200]]);
  const prices = { chicken_breast: { price: 10, amount: 1, unit: 'kg' }, rice_dry: { price: 2, amount: 1000, unit: 'g' } };
  const log = [
    { id: 'a', meal: 'Bowl', day: '2026-12-14', serves: 2 },
    { id: 'b', meal: 'Bowl', day: '2026-12-15', serves: 1, without: ['rice_dry'] },
    { id: 'c', food: 'rice_dry', g: 500, day: '2026-12-15', serves: 1 },
    { id: 'd', meal: 'Bowl', day: '2026-12-13', serves: 5 },
  ];
  const ec = C.weekEatenCost(log, '2026-12-15', [r], {}, cat, prices);
  assert.ok(Math.abs(ec.total - (2.2 + 1 + 1)) < 1e-9);
  assert.deepEqual(ec.unpriced, []);
});

test('this month counts from the 1st; a month of the plan is about 4.35 weeks', () => {
  const r = meal('Bowl', [['rice_dry', 400]]);
  const prices = { rice_dry: { price: 2, amount: 1000, unit: 'g' } };
  const log = [{ id: 'a', meal: 'Bowl', day: '2026-12-01', serves: 1 }, { id: 'b', meal: 'Bowl', day: '2026-11-30', serves: 1 }, { id: 'c', meal: 'Bowl', day: '2026-12-14', serves: 1 }];
  assert.equal(C.monthStart('2026-12-14'), '2026-12-01');
  const mc = C.weekEatenCost(log, '2026-12-14', [r], {}, cat, prices, C.monthStart('2026-12-14'));
  assert.ok(Math.abs(mc.total - 0.4) < 1e-9);
  assert.ok(Math.abs(C.WEEKS_A_MONTH - 4.345) < 0.001);
});

test('one serve a day: each cook lasts until the next, so Sun + Thu makes 4 then 3, and a week is 7 serves', () => {
  assert.equal(C.daysToNextCook([0, 4], 0), 4);
  assert.equal(C.daysToNextCook([0, 4], 4), 3);
  assert.equal(C.daysToNextCook([3], 3), 7);
  const cook = { Bowl: { days: [0, 4], over: 4, daily: true } };
  const p = C.cookPlan([bowl], {}, cook, cat, {}, {}, '2026-12-13', 7);
  const made = p.timeline.flatMap((d) => d.cooks.map((c) => [C.WEEKDAYS[C.weekdayOf(d.day)], c.serves]));
  assert.deepEqual(made, [['Sun', 4], ['Thu', 3]]);
  assert.equal(C.plannedWeek([bowl], {}, cook, cat).serves, 7);
  const prices = { chicken_breast: { price: 10, amount: 1, unit: 'kg' } };
  assert.equal(C.weekCost([bowl], {}, cook, cat, prices).meals[0].serves, 7);
});

test('meals with a meal of the day come in day order, and a saved setup carries the slots', () => {
  const rs = ['Pesto', 'Oats', 'Yoghurt', 'Spag', 'Other'].map((n) => meal(n, [['rice_dry', 100]]));
  const slots = { Pesto: 'dinner', Oats: 'breakfast', Yoghurt: 'snack', Spag: 'lunch' };
  assert.deepEqual(C.daySlots(rs, slots).map((r) => r.id), ['Oats', 'Spag', 'Pesto', 'Yoghurt']);
  const data = { format: 'meals-pack', version: 2, recipes: [rs[0]], ingredients: [], plan: { slots: { Pesto: 'dinner', Nope: 'lunch' } } };
  const x = C.applySetup({ slots: { Pesto: 'lunch', Keep: 'snack' } }, data, ingredients);
  assert.deepEqual(x.slots, { Keep: 'snack', Pesto: 'dinner' });
});
