import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../core.js';

const { ingredients } = JSON.parse(readFileSync(new URL('../data/ingredients.json', import.meta.url), 'utf8'));
const cat = C.indexCatalogue(ingredients);
const DAY = '2026-12-07';
const item = (ing, g, extra = {}) => ({ text: ing, name: ing, ing, q: g, unit: 'g', g, optional: false, ...extra });
const salt = ingredients.find((x) => x.staple && !x.free).id;
const stew = { id: 'stew', name: 'Stew', servings: 4, kcal: 500, p: 40, c: 50, f: 10, items: [item('chicken_breast', 600), item('rice_dry', 400), item('spinach', 100), item('oats', 50, { optional: true }), item(salt, 2)] };

test('can cook when everything counted is there, ignoring staples and optional lines', () => {
  const c = C.canCook(stew, {}, cat, { chicken_breast: { g: 600 }, rice_dry: { g: 1000 }, spinach: { g: null } });
  assert.equal(c.ok, true);
  assert.equal(c.serves, 4);
  assert.deepEqual(c.items.map((x) => x.ingredient.id), ['chicken_breast', 'rice_dry', 'spinach']);
});

test('missing and short ingredients are named, with how many serves the pantry covers', () => {
  const c = C.canCook(stew, {}, cat, { chicken_breast: { g: 300 }, rice_dry: { g: 1000 } });
  assert.equal(c.ok, false);
  assert.deepEqual(c.missing, [cat.get('spinach').name]);
  assert.deepEqual(c.short, [cat.get('chicken_breast').name]);
  assert.equal(c.serves, 0);
  assert.deepEqual(C.missingIdx(c), [2]);
  const half = C.canCook(stew, {}, cat, { chicken_breast: { g: 300 }, rice_dry: { g: 1000 }, spinach: { g: 100 } });
  assert.equal(half.serves, 2);
});

test('a meal with no ingredient list (macros typed in) can always be had', () => {
  const c = C.canCook({ id: 'x', name: 'Ready meal', servings: 1, kcal: 400, p: 40, c: 30, f: 10, items: [] }, {}, cat, {});
  assert.equal(c.ok, true);
  assert.equal(c.serves, 1);
});

test('eating without an ingredient takes off exactly its macros and is noted', () => {
  const s0 = { pantry: { chicken_breast: { g: 1000 }, rice_dry: { g: 1000 } }, batches: [], log: [] };
  const made = C.madeWithout(stew, [2], 1);
  const s = C.saveMade(s0, { kind: 'eat', id: 'e1', day: DAY }, stew, {}, made, cat, 100);
  const sp = cat.get('spinach');
  for (const k of ['kcal', 'p', 'c', 'f']) assert.ok(Math.abs(s.entry.per[k] - Math.max(0, stew[k] - (25 * sp[k]) / 100)) < 1e-9, k);
  assert.deepEqual(s.entry.without, ['spinach']);
  assert.equal(s.pantry.chicken_breast.g, 850);
  assert.equal(s.pantry.rice_dry.g, 900);
  const plain = C.saveMade(s0, { kind: 'eat', id: 'e2', day: DAY }, stew, {}, C.madeWithout(stew, [], 1), cat, 100);
  assert.deepEqual(plain.entry.per, { kcal: 500, p: 40, c: 50, f: 10 });
  assert.equal(plain.entry.without, undefined);
});

test('a batch cooked without something passes that on to each serve eaten', () => {
  const s0 = { pantry: {}, batches: [], log: [] };
  const s1 = C.saveMade(s0, { kind: 'cook', id: 'b1', day: DAY }, stew, {}, C.madeWithout(stew, [2], 4), cat, 100);
  const s2 = C.eatServe(s1, 'b1', { id: 'e1', day: DAY });
  assert.deepEqual(s2.log[0].without, ['spinach']);
  assert.deepEqual(s2.log[0].per, s1.entry.per);
  assert.equal(s2.batches[0].left, 3);
});

test('eating some of a pantry item logs its macros and can be undone', () => {
  const ch = cat.get('chicken_breast');
  const s = C.eatFood({ pantry: { chicken_breast: { g: 500 } }, batches: [], log: [] }, ch, 200, { id: 'f1', day: DAY }, 100);
  assert.equal(s.pantry.chicken_breast.g, 300);
  assert.ok(Math.abs(s.entry.per.p - ch.p * 2) < 1e-9);
  assert.equal(C.dayEaten(s.log, DAY).count, 1);
  const back = C.undoMade(s, 'eat', 'f1');
  assert.equal(back.pantry.chicken_breast.g, 500);
  assert.equal(back.log.length, 0);
});

test('throwing out costs the share of the price, never more than is there, and undoes', () => {
  const ch = cat.get('chicken_breast');
  const prices = { chicken_breast: { price: 10, amount: 1, unit: 'kg' } };
  const s = C.wasteFood({ pantry: { chicken_breast: { g: 300 } } }, ch, 500, prices, { id: 'w1', day: DAY });
  assert.equal(s.pantry.chicken_breast.g, 0);
  assert.equal(s.entry.g, 300);
  assert.ok(Math.abs(s.entry.cost - 3) < 1e-9);
  assert.deepEqual(C.wasteSince(s.waste, '2026-12-01'), { count: 1, cost: 3, unpriced: 0 });
  assert.equal(C.wasteSince(s.waste, '2026-12-08').count, 0);
  assert.equal(C.undoWaste(s, 'w1').pantry.chicken_breast.g, 300);
  const np = C.wasteFood({ pantry: { spinach: { g: 100 } } }, cat.get('spinach'), 50, {}, { id: 'w2', day: DAY });
  assert.equal(np.entry.cost, null);
});

test('the next shop buys the regular meals short of the pantry, low staples and added items', () => {
  const regular = { ...stew, weekly: true };
  const prices = { chicken_breast: { price: 12, amount: 1, unit: 'kg' }, rice_dry: { price: 2, amount: 1, unit: 'kg' } };
  const l = C.nextShop([regular, { ...stew, id: 'other' }], {}, cat, prices, { chicken_breast: { g: 100 }, rice_dry: { g: 1000 }, oats: { g: 0, min: 500 } }, ['egg', 'chicken_breast']);
  const ids = l.buy.map((x) => x.ingredient.id).sort();
  assert.deepEqual(ids, ['chicken_breast', 'egg', 'oats', salt, 'spinach'].sort());
  assert.equal(l.total, 12);
  assert.ok(l.absent.includes(cat.get('egg').name));
  assert.deepEqual(l.byAisle, [{ aisle: cat.get('chicken_breast').aisle, cost: 12 }]);
});

test('energy split and a run of days', () => {
  const e = C.energySplit({ p: 25, c: 50, f: 10 });
  assert.equal(e.all, 390);
  assert.ok(Math.abs(e.pp + e.pc + e.pf - 1) < 1e-9);
  const days = C.daysEaten([{ day: DAY, serves: 1, per: { kcal: 100, p: 1, c: 1, f: 1 } }], DAY, 3);
  assert.deepEqual(days.map((d) => d.day), ['2026-12-05', '2026-12-06', DAY]);
  assert.equal(days[2].kcal, 100);
});

test('a meal built from ingredient rows gets macros per serve from them', () => {
  const ch = cat.get('chicken_breast'), rice = cat.get('rice_dry');
  const { recipe, unknown, fromIngredients } = C.buildRecipe({ name: ' Chicken rice ', servings: 2, rows: [{ name: 'chicken breast', q: '400', unit: 'g' }, { name: rice.name, q: 0.2, unit: 'kg' }, { name: 'Mystery sauce', q: 2, unit: 'tbsp' }, { name: '' }] }, ingredients, 1000);
  assert.equal(recipe.name, 'Chicken rice');
  assert.equal(recipe.items.length, 3);
  assert.deepEqual(unknown, ['Mystery sauce']);
  assert.equal(fromIngredients, true);
  assert.ok(Math.abs(recipe.p - Math.round(((400 * ch.p + 200 * rice.p) / 100 / 2) * 10) / 10) < 1e-9);
  assert.equal(recipe.items[1].g, 200);
  assert.equal(recipe.items[2].ing, null);
  // Unchanged portions give exactly the saved macros.
  assert.deepEqual(C.viewRecipe(recipe, {}, cat).per, { kcal: recipe.kcal, p: recipe.p, c: recipe.c, f: recipe.f });
  // It works with the pantry check and the cook flow.
  assert.deepEqual(C.canCook(recipe, {}, cat, { chicken_breast: { g: 400 } }).missing, [rice.name]);
});

test('typed macros win, a meal with no known ingredients and no macros is flagged, and it edits back', () => {
  const typed = C.buildRecipe({ name: 'Wrap', servings: 1, rows: [{ name: 'Thing', q: 1, unit: 'pcs' }], macros: { kcal: '450', p: '30', c: '', f: '12' } }, ingredients).recipe;
  assert.deepEqual([typed.kcal, typed.p, typed.c, typed.f], [450, 30, 0, 12]);
  assert.equal(typed.noMacros, undefined);
  const none = C.buildRecipe({ name: 'Wrap', rows: [{ name: 'Thing' }] }, ingredients).recipe;
  assert.equal(none.noMacros, true);
  assert.throws(() => C.buildRecipe({ name: '', rows: [{ name: 'x' }] }, ingredients), /name/);
  assert.throws(() => C.buildRecipe({ name: 'x', rows: [] }, ingredients), /ingredient/);
  const back = C.draftFrom(typed, cat);
  assert.equal(back.rows[0].name, 'Thing');
  assert.equal(back.macros.kcal, 450);
  const again = C.buildRecipe(back, ingredients).recipe;
  assert.equal(again.id, typed.id);
  assert.equal(again.kcal, 450);
});

test('the list splits by store with subtotals, unassigned last, and store names stay tidy', () => {
  const row = (id, cost) => ({ ingredient: cat.get(id), cost });
  const buy = [row('egg', 6), row('spinach', null), row('chicken_breast', 12), row('rice_dry', 2)];
  const stores = { egg: 'Aldi', chicken_breast: ' coles ', rice_dry: 'Aldi' };
  const g = C.byStore(buy, stores);
  assert.deepEqual(g.map((x) => x.store), ['Aldi', 'coles', C.ANY_STORE]);
  assert.equal(g[0].cost, 8);
  assert.equal(g[2].unpriced, 1);
  assert.equal(g.reduce((n, x) => n + x.rows.length, 0), 4);
  assert.deepEqual(C.knownStores({ a: 'Aldi', b: 'Aldi', c: 'IGA' }), ['Aldi', 'IGA', 'Coles', 'Woolworths']);
  assert.equal(C.storeName('  aldi ', { a: 'Aldi' }), 'Aldi');
  assert.equal(C.storeName('woolworths', {}), 'Woolworths');
  assert.equal(C.storeName('Harris  Farm', {}), 'Harris Farm');
  assert.equal(C.storeName('  ', {}), '');
  assert.equal(C.storeName('harris farm', {}), 'Harris Farm');
  assert.equal(C.storeName('IGA', {}), 'IGA');
});

test('unknown rows in a new meal become own ingredients the meal points at', () => {
  const draft = { name: 'Bowl', servings: 1, rows: [{ name: 'Chicken breast', q: 200, unit: 'g' }, { name: 'Gochujang  paste', q: 1, unit: 'tbsp' }, { name: 'gochujang paste', q: 1, unit: 'tsp' }, { name: '' }] };
  const fresh = C.newIngredientsFor(draft, ingredients, 5);
  assert.deepEqual(fresh.map((x) => [x.name, x.own, x.kcal]), [['Gochujang paste', true, 0]]);
  const rows = C.withOwn(fresh, ingredients);
  const { recipe, unknown } = C.buildRecipe(draft, rows);
  assert.deepEqual(unknown, []);
  assert.equal(recipe.items[1].ing, fresh[0].id);
  assert.equal(recipe.items[2].ing, fresh[0].id);
});

test('editing an ingredient changes its macros everywhere, and a built-in becomes your copy under the same id', () => {
  const rice = cat.get('rice_dry');
  const custom = C.editIngredient([], ingredients, 'rice_dry', { name: rice.name, aisle: 'Pantry', kcal: '350', p: '8', c: '78', f: '' });
  assert.equal(custom.length, 1);
  assert.equal(custom[0].id, 'rice_dry');
  assert.equal(custom[0].pack, rice.pack);
  const rows = C.withOwn(custom, ingredients);
  assert.equal(rows.filter((x) => x.id === 'rice_dry').length, 1);
  const c2 = C.indexCatalogue(rows);
  assert.equal(c2.get('rice_dry').kcal, 350);
  assert.equal(c2.get('rice_dry').f, 0);
  // Editing again replaces, doesn't stack.
  const again = C.editIngredient(custom, rows, 'rice_dry', { kcal: 360, p: 8, c: 78, f: 1, aisle: 'Nope' });
  assert.equal(again.length, 1);
  assert.equal(again[0].aisle, 'Pantry');
  const own = C.makeIngredient({ name: 'Paste' }, 'own-x-1');
  const ed = C.editIngredient([own], C.withOwn([own], ingredients), 'own-x-1', { name: 'Chilli paste', kcal: 120, each: '15' });
  assert.equal(ed[0].name, 'Chilli paste');
  assert.equal(ed[0].pack, 15);
  assert.ok(new RegExp(ed[0].rx).test('chilli paste'));
  assert.equal(C.hasMacros(ed[0]), true);
  assert.equal(C.hasMacros(own), false);
});

test("the page's own script parses, so a typo can't blank the app on the phone", async () => {
  const { execFileSync } = await import('node:child_process');
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const code = html.split('<script type="module">')[1].split('</script>')[0];
  const file = `${mkdtempSync(`${tmpdir()}/meals-`)}/page.mjs`;
  writeFileSync(file, code);
  execFileSync(process.execPath, ['--check', file]);
});

test('everything priced, stored, on the list or in your own meals is in the pantry, without touching what is there', () => {
  const mine = { id: 'm', own: true, items: [{ ing: 'oats' }, { ing: 'water' }, { ing: 'egg', optional: true }, { ing: null }] };
  const book = { id: 'b', items: [{ ing: 'tofu_firm' }] };
  const ids = C.itemsInUse({ prices: { rice_dry: {} }, stores: { spinach: 'Aldi' }, extra: ['egg'] }, [mine, book]);
  assert.deepEqual(ids.sort(), ['egg', 'oats', 'rice_dry', 'spinach', 'water'].sort());
  const before = { oats: { g: 500, useBy: DAY } };
  const p = C.ensureInPantry(before, ids, cat);
  assert.deepEqual(p.oats, { g: 500, useBy: DAY });
  assert.deepEqual(p.rice_dry, { g: 0 });
  assert.equal(p.water, undefined);
  assert.equal(C.ensureInPantry(p, ids, cat), p, 'nothing new means the same object');
  const known = C.findOrMake(' chicken BREAST ', ingredients);
  assert.equal(known.ing.id, 'chicken_breast');
  assert.equal(known.made, false);
  const fresh = C.findOrMake('Dragon  fruit', ingredients, 7);
  assert.equal(fresh.made, true);
  assert.equal(fresh.ing.name, 'Dragon fruit');
  assert.equal(C.findOrMake('  ', ingredients).ing, null);
});

test('a deleted item stays deleted until you bring it back yourself', () => {
  const meal = { id: 'm', name: 'Oats bowl', own: true, items: [{ ing: 'oats' }] };
  const st0 = { pantry: { oats: { g: 0 }, rice_dry: { g: 100 } }, prices: { oats: { price: 2, amount: 1, unit: 'kg' } }, stores: { oats: 'Aldi' }, extra: ['oats'], ticked: ['oats'], dropped: [] };
  const d = C.dropItems(st0, ['oats'], [meal]);
  assert.equal(d.pantry.oats, undefined);
  assert.deepEqual([d.prices, d.stores, d.extra, d.ticked], [{}, {}, [], []]);
  assert.deepEqual(d.dropped, ['oats']);
  assert.deepEqual(d.usedIn, ['Oats bowl']);
  const st1 = { ...st0, ...d };
  const again = C.ensureInPantry(st1.pantry, C.itemsInUse(st1, [meal]), cat, new Set(st1.dropped));
  assert.equal(again.oats, undefined, 'the meal using it does not bring it back');
  const back = C.ensureInPantry(st1.pantry, C.itemsInUse(st1, [meal]), cat, new Set(C.undrop(st1.dropped, ['oats'])));
  assert.deepEqual(back.oats, { g: 0 });
});

test('salt and other staples count in your own meals, and in book recipes once you keep them in the pantry', () => {
  const own = { ...stew, own: true };
  const pantry = { chicken_breast: { g: 600 }, rice_dry: { g: 1000 }, spinach: { g: 100 } };
  assert.equal(C.canCook(stew, {}, cat, pantry).ok, true, 'book recipe, salt not tracked: ignored');
  const mine = C.canCook(own, {}, cat, pantry);
  assert.deepEqual(mine.missing, [cat.get(salt).name]);
  assert.equal(mine.items.length, 4);
  assert.deepEqual(C.canCook(stew, {}, cat, { ...pantry, [salt]: { g: 0 } }).missing, [cat.get(salt).name], 'tracked in pantry: counted');
  assert.equal(C.canCook(own, {}, cat, { ...pantry, [salt]: { g: null } }).ok, true, '"some" salt is enough');
});

test('the list splits by meal: shared items show under each meal, low and added last', () => {
  const ing = (id, aisle = 'Pantry') => ({ id, name: id, aisle });
  const buy = [
    { ingredient: ing('rice'), recipes: ['Bowl'], cost: 3 },
    { ingredient: ing('chicken', 'Meat & seafood'), recipes: ['Wrap', 'Bowl'], cost: 10 },
    { ingredient: ing('wraps'), recipes: ['Wrap'], cost: null },
    { ingredient: ing('milk', 'Dairy & eggs'), recipes: [], low: true, cost: 2 },
  ];
  const g = C.byRecipe(buy);
  assert.deepEqual(g.map((x) => x.recipe), ['Bowl', 'Wrap', C.NO_MEAL]);
  assert.deepEqual(g.map((x) => x.rows.map((r) => r.ingredient.id)), [['chicken', 'rice'], ['chicken', 'wraps'], ['milk']]);
  assert.deepEqual(g.map((x) => x.cost), [13, 10, 2]);
  assert.equal(g[1].unpriced, 1);
});

test('throwing out cooked serves costs what the batch used, takes them off the batch, and undoes', () => {
  const prices = { chicken_breast: { price: 10, amount: 1, unit: 'kg' }, rice_dry: { price: 2, amount: 1, unit: 'kg' } };
  const start = { pantry: { chicken_breast: { g: 1000 }, rice_dry: { g: 1000 }, spinach: { g: 500 } }, batches: [], log: [], waste: [] };
  const s = C.saveMade(start, { kind: 'cook', id: 'b1', day: DAY }, stew, {}, { serves: 4 }, cat, 100);
  const b = s.batches[0];
  const c = C.batchServeCost(b, stew, {}, cat, prices);
  // 600 g chicken ($6) + 400 g rice ($0.80) over 4 serves; spinach and salt have no price.
  assert.ok(Math.abs(c.perServe - 1.7) < 1e-9);
  assert.ok(c.unpriced.includes(cat.get('spinach').name));
  const w = C.wasteServes(s, 'b1', 5, c.perServe, { id: 'w1', day: DAY });
  assert.equal(w.batches[0].left, 0);
  assert.equal(w.entry.serves, 4);
  assert.ok(Math.abs(w.entry.cost - 6.8) < 1e-9);
  assert.ok(Math.abs(C.wasteSince(w.waste, '2026-12-01').cost - 6.8) < 1e-9);
  const back = C.undoWaste(w, 'w1');
  assert.equal(back.batches[0].left, 4);
  assert.equal(back.waste.length, 0);
  assert.equal(C.batchServeCost(b, stew, {}, cat, {}).perServe, null);
});
