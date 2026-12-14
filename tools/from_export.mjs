// Turns an "Export for Claude" file into your saved setup (private/my-weekly-meals.json, pack version 2).
// Then run `node tools/lock_mine.mjs` to lock it into data/mine.json with your code.
// Usage: node tools/from_export.mjs private/export-YYYY-MM-DD.json
import { readFileSync, writeFileSync } from 'node:fs';
import * as C from '../core.js';
const at = (p) => new URL(`../${p}`, import.meta.url);
const x = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (x.format !== 'meals-export') throw new Error('Not an Export for Claude file');
const { ingredients: base } = JSON.parse(readFileSync(at('data/ingredients.json'), 'utf8'));
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const ingredients = x.items.filter((i) => i.mine).map((i) => ({
  id: i.id, name: i.name, aisle: i.section,
  ...(i.macrosPer100g ? { kcal: i.macrosPer100g.kcal, p: i.macrosPer100g.protein, c: i.macrosPer100g.carbs, f: i.macrosPer100g.fat } : {}),
  ...(i.pieceG ? { each: i.pieceG } : {}),
  ...(i.keepsDays ? { keeps: i.keepsDays } : {}),
  ...(i.openedKeepsDays ? { opened: i.openedKeepsDays } : {}),
  ...(!i.trackMacros && i.section !== 'Seasonings' ? { noMacros: true } : {}),
}));
const custom = ingredients.map((raw) => C.makeIngredient(raw, raw.id));
const rows = C.withOwn(custom, base);
const prices = {}, stores = {}, brands = {}, descriptions = {};
for (const i of x.items) {
  if (i.price) prices[i.id] = i.price;
  if (i.store) stores[i.id] = i.store;
  if (i.brand) brands[i.id] = i.brand;
  if (i.description) descriptions[i.id] = i.description;
}
const recipes = x.meals.filter((m) => m.mine).map((m) => {
  const { recipe, unknown } = C.buildRecipe({
    id: m.id, name: m.name, servings: m.servingsInRecipe, weekly: m.regular,
    rows: m.ingredients.map((i) => ({ name: i.item, q: i.amount, unit: i.unit })),
    macros: m.macrosTypedByYou && m.macrosPerServe ? { kcal: m.macrosPerServe.kcal, p: m.macrosPerServe.protein, c: m.macrosPerServe.carbs, f: m.macrosPerServe.fat } : null,
    steps: (m.steps || []).join('\n'),
  }, rows);
  if (unknown.length) throw new Error(`${m.name}: unknown items ${unknown.join(', ')}`);
  recipe.items.forEach((it, k) => { if (m.ingredients[k].id && it.ing !== m.ingredients[k].id) throw new Error(`${m.name}: ${it.label} matched ${it.ing}, not ${m.ingredients[k].id}`); });
  return recipe;
});
const cook = {}, servings = {};
for (const m of x.meals.filter((m) => m.mine)) {
  servings[m.id] = m.servingsPerCook;
  if (m.cookDays?.length) cook[m.id] = { days: m.cookDays.map((d) => DAYS.indexOf(d)), over: m.eatenOverDays || 4, ...(m.oneServeADay ? { daily: true } : {}) };
}
const pack = {
  format: 'meals-pack', version: 2, name: 'My meals', from: x.exported,
  ingredients, prices, stores, brands, descriptions, recipes,
  ...(x.drop?.length ? { drop: x.drop } : {}),
  plan: { cook, servings, slots: Object.fromEntries(x.meals.filter((m) => m.mine && m.mealTime).map((m) => [m.id, m.mealTime])), shopDay: x.settings.weeklyShopDay ? DAYS.indexOf(x.settings.weeklyShopDay) : 6, freezeMeat: !!x.settings.freezeMeat },
};
writeFileSync(at('private/my-weekly-meals.json'), JSON.stringify(pack, null, 2));
console.log(`${recipes.length} meals, ${ingredients.length} own items, ${Object.keys(prices).length} prices → private/my-weekly-meals.json`);
for (const r of recipes) console.log(`  ${r.name}: ${r.kcal} kcal, ${r.p} g protein a serve`);
