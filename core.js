// Meals: all the sums and decisions, with no screen code, so they can be tested.

// Raised with BUILD in index.html and CACHE in sw.js, which checks that all three match before switching over.
export const VERSION = 46;

// How long a rating keeps a recipe out of the rotation, in days.
export const REPEAT_DAYS = { 5: 7, 4: 14, 3: 30, 2: 75, 1: Infinity };
export const SKIP_DAYS = 7;
const DAY = 86400000;
const MACROS = ['kcal', 'p', 'c', 'f'];

export const repeatLabel = (stars) => ({
  5: 'about every week',
  4: 'about every 2 weeks',
  3: 'about once a month',
  2: 'every couple of months',
  1: "won't suggest it again",
}[stars] || '');

export function indexCatalogue(rows) {
  const map = new Map();
  for (const r of rows) map.set(r.id, r);
  return map;
}

// Prices are typed by hand: what was paid and how much it bought.
// prices: { ingredientId: { price, amount, unit, at } }
export const PRICE_UNITS = [['g', 'g'], ['kg', 'kg'], ['ml', 'ml'], ['l', 'L'], ['pcs', 'pieces']];
const UNIT_WORD = Object.fromEntries(PRICE_UNITS);
// ml counts as grams, as everywhere else in the app. A piece uses the ingredient's usual weight.
export function gramsOf(amount, unit, ing) {
  return { g: amount, kg: amount * 1000, ml: amount, l: amount * 1000, pcs: amount * (ing?.each || ing?.pack || 1) }[unit] ?? amount;
}
// Priced in pieces, but the app doesn't know what a piece weighs: amounts and pack counts would be guesses.
export const needsPieceWeight = (ing, prices) => !!ing && !ing.each && prices?.[ing.id]?.unit === 'pcs';
export const defaultPriceUnit = (ing) => (ing?.each ? 'pcs' : /\d\s*(ml|l)\b/i.test(ing?.packLabel || '') ? 'ml' : 'g');
export const amountLabel = (amount, unit) => `${fmtQty(amount)} ${unit === 'pcs' && amount === 1 ? 'piece' : UNIT_WORD[unit] || unit}`;

export function priceOf(ing, prices = {}) {
  if (!ing) return null;
  if (ing.free) return { price: 0, g: ing.pack, label: ing.packLabel, own: false };
  const own = prices[ing.id];
  if (!own || !(own.price >= 0) || !(own.amount > 0)) return null;
  return { price: own.price, g: gramsOf(own.amount, own.unit, ing), label: amountLabel(own.amount, own.unit), own: true, at: own.at };
}

// Price for a handy reference amount, to compare packs: per kg, per litre or per piece.
export function unitPrice(entry, ing) {
  if (!entry || !(entry.amount > 0)) return null;
  if (entry.unit === 'pcs') return `${aud(entry.price / entry.amount)} each`;
  const per = entry.price / gramsOf(entry.amount, entry.unit, ing);
  return ['ml', 'l'].includes(entry.unit) ? `${aud(per * 1000)} per L` : `${aud(per * 1000)} per kg`;
}

// Older versions kept a price per store for the app's standard pack; keep the first one found.
export function migratePrices(prices, cat) {
  const out = {};
  for (const [id, v] of Object.entries(prices || {})) {
    if (!v) continue;
    if (v.price != null) { out[id] = v; continue; }
    const first = ['aldi', 'coles', 'woolies'].map((k) => v[k]).find((x) => x && x.price != null);
    const ing = cat.get(id);
    if (first && ing) out[id] = { price: first.price, amount: ing.pack, unit: /\d\s*(ml|l)\b/i.test(ing.packLabel) ? 'ml' : 'g', at: first.at };
  }
  return out;
}

// Everything the recipe screen shows, given the portion changes.
// adj = { servings, perServe: { itemIndex: gramsPerServe } }
export function viewRecipe(recipe, adj = {}, cat, overrides = {}) {
  const base = recipe.servings || 1;
  const servings = Math.max(0.5, adj.servings || base);
  const per = { kcal: recipe.kcal, p: recipe.p, c: recipe.c, f: recipe.f };
  let total = 0;
  const missing = [];
  const items = recipe.items.map((it, idx) => {
    const ing = it.ing ? cat.get(it.ing) : null;
    const baseG = (it.g || 0) / base;
    const g1 = adj.perServe?.[idx] ?? baseG;
    const ratio = baseG ? g1 / baseG : 1;
    if (ing && baseG && g1 !== baseG) {
      for (const k of MACROS) per[k] += ((g1 - baseG) * ing[k]) / 100;
    }
    const totalG = g1 * servings;
    const q = it.q == null ? null : (it.q / base) * ratio * servings;
    // What the amount used costs, as a share of the pack the person priced.
    const p = ing ? priceOf(ing, overrides) : null;
    const cost = ing && it.q != null ? { perServe: p ? (g1 / p.g) * p.price : null, total: p ? (totalG / p.g) * p.price : null } : null;
    if (ing && totalG > 0 && !it.optional) {
      if (p) total += (totalG / p.g) * p.price;
      else missing.push(ing.name);
    }
    return { ...it, idx, ingredient: ing, price: p, cost, baseG, perG: g1, totalG, qty: q, changed: Math.abs(g1 - baseG) > 0.05 };
  });
  for (const k of MACROS) per[k] = Math.max(0, per[k]);
  return { recipe, servings, items, per, cost: { total, perServe: total / servings, missing: [...new Set(missing)] } };
}

export const fmtQty = (n) => {
  if (n == null) return '';
  const r = n >= 100 ? Math.round(n) : n >= 10 ? Math.round(n * 2) / 2 : Math.round(n * 100) / 100;
  return String(r);
};

// Rewrites amounts printed in a method step so they match the portions.
// Only touches gram and ml figures that belong to exactly one new amount.
export function stepText(step, view) {
  const map = new Map();
  const conflict = new Set();
  const add = (from, to, unit) => {
    if (!from || !to) return;
    const key = `${+from.toFixed(2)}${unit}`;
    if (map.has(key) && Math.abs(map.get(key) - to) > 0.01) conflict.add(key);
    map.set(key, to);
  };
  const base = view.recipe.servings || 1;
  for (const it of view.items) {
    if (!it.q || !['g', 'ml'].includes(it.unit)) continue;
    add(it.q, it.qty, it.unit);
    if (base > 1) add(it.q / base, it.qty / view.servings, it.unit);
  }
  let changed = false;
  const text = step.replace(/(\d+(?:\.\d+)?)\s?(g|ml)\b/gi, (all, num, u) => {
    const unit = u.toLowerCase();
    const key = `${+parseFloat(num).toFixed(2)}${unit}`;
    if (!map.has(key) || conflict.has(key)) return all;
    const to = map.get(key);
    if (Math.abs(to - parseFloat(num)) < 0.05) return all;
    changed = true;
    return `\u0001${fmtQty(to)}${unit}\u0002`;
  });
  return { text, changed };
}

// Moves the main protein and main carb so a serving lands near the target.
export function fitToTarget(recipe, adj, cat, target, overrides = {}) {
  const next = { servings: adj?.servings, perServe: { ...(adj?.perServe || {}) } };
  const pick = (macro, floor, skip) => {
    const v = viewRecipe(recipe, next, cat, overrides);
    let top = null;
    for (const it of v.items) {
      if (!it.ingredient || !it.q || it.optional || it.idx === skip) continue;
      const per100 = it.ingredient[macro];
      if (per100 < floor) continue;
      const load = it.perG * per100;
      if (!top || load > top.load) top = { it, load, per100 };
    }
    return top;
  };
  const move = (macro, goal, top) => {
    if (!top || !(goal > 0)) return;
    const cur = viewRecipe(recipe, next, cat, overrides).per[macro];
    const wanted = top.it.perG + ((goal - cur) * 100) / top.per100;
    const lo = top.it.baseG * 0.4;
    const hi = top.it.baseG * 1.8;
    next.perServe[top.it.idx] = roundStep(Math.min(hi, Math.max(lo, wanted)));
  };
  const protein = pick('p', 15);
  move('p', target.p, protein);
  move('c', target.c, pick('c', 15, protein?.it.idx));
  return next;
}
const roundStep = (g) => (g >= 40 ? Math.round(g / 5) * 5 : Math.round(g));

export function mealType(recipe) {
  if (recipe.tags?.includes('sweet')) return 'sweet';
  return recipe.kcal >= 280 ? 'meal' : 'snack';
}

export const perMealTarget = (t) => {
  const m = Math.max(1, t.meals || 3);
  return { kcal: t.kcal / m, p: t.p / m, c: t.c / m, f: t.f / m };
};

export function macroFit(per, target) {
  if (!target?.kcal) return 0.5;
  const e = (a, b) => (b ? Math.abs(a - b) / b : 0);
  const miss = e(per.kcal, target.kcal) * 0.45 + e(per.p, target.p) * 0.4 + e(per.c, target.c) * 0.1 + e(per.f, target.f) * 0.05;
  return Math.max(0, 1 - miss);
}

// Daily calorie and macro starting point: Mifflin-St Jeor, 2g protein per kg.
export function suggestTargets({ sex, kg, cm, age, activity, goal }) {
  const bmr = 10 * kg + 6.25 * cm - 5 * age + (sex === 'f' ? -161 : 5);
  const tdee = bmr * activity;
  const kcal = Math.round((tdee + goal) / 10) * 10;
  const p = Math.round(kg * 2);
  const f = Math.round((kcal * 0.25) / 9);
  const c = Math.max(0, Math.round((kcal - p * 4 - f * 9) / 4));
  return { kcal, p, c, f, tdee: Math.round(tdee) };
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967295;
}
const lastCooked = (log) => (log && log.length ? log[log.length - 1] : null);

export function nextDue(entry) {
  const last = lastCooked(entry?.log);
  if (!last) return null;
  const d = REPEAT_DAYS[last.stars ?? 3] ?? 30;
  return d === Infinity ? Infinity : last.at + d * DAY;
}

// Ranks recipes. opts: { mode, target, type, diet, seed, now, store }
export function suggest(recipes, history, cat, overrides, adjust, opts) {
  const now = opts.now ?? Date.now();
  const macro = opts.mode === 'macro' && opts.target?.kcal;
  const target = macro ? perMealTarget(opts.target) : null;
  const banned = new Set(opts.diet || []);
  const soon = new Set(opts.useSoon || []);
  const scored = [];
  for (const r of recipes) {
    if (opts.type && mealType(r) !== opts.type) continue;
    if (r.tags?.some((t) => banned.has(t))) continue;
    const entry = history[r.id];
    if (entry?.skipUntil > now) continue;
    const last = lastCooked(entry?.log);
    const stars = last?.stars ?? null;
    if (stars === 1) continue;
    let due = 0.7;
    let rest = 0;
    if (last) {
      const days = (now - last.at) / DAY;
      const every = REPEAT_DAYS[stars ?? 3];
      due = Math.min(1.3, days / every);
      rest = days / every;
      if (rest < 0.6) continue; // made too recently for its rating
    }
    const view = viewRecipe(r, adjust[r.id], cat, overrides);
    const taste = { 5: 1, 4: 0.8, 3: 0.5, 2: 0.2 }[stars] ?? 0.55;
    const scoreMacros = macro && mealType(r) === 'meal';
    const fit = scoreMacros ? macroFit(view.per, target) : 0;
    const cheap = view.cost.missing.length ? 0.5 : Math.max(0, 1 - view.cost.perServe / 9);
    const quick = r.mins ? Math.max(0, 1 - r.mins / 75) : 0.4;
    const jitter = hash(`${r.id}:${opts.seed ?? ''}`);
    const rescue = soon.size ? [...new Set(r.items.filter((it) => !it.optional && soon.has(it.ing)).map((it) => it.ing))] : [];
    const score = (scoreMacros
      ? fit * 0.42 + due * 0.26 + taste * 0.18 + cheap * 0.08 + jitter * 0.06
      : due * 0.42 + taste * 0.26 + cheap * 0.12 + quick * 0.08 + jitter * 0.12) + Math.min(0.24, rescue.length * 0.12);
    const why = reasons({ r, last, stars, now, macro: scoreMacros, view, target });
    if (rescue.length) why.unshift(`Uses your ${listWords(rescue.map((id) => cat.get(id)?.name.toLowerCase() || id))} before ${rescue.length > 1 ? 'they go' : 'it goes'} off`);
    scored.push({ recipe: r, view, score, why, rescue });
  }
  return scored.sort((a, b) => b.score - a.score);
}

export const listWords = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

function reasons({ last, stars, now, macro, view, target }) {
  const out = [];
  if (!last) out.push("You haven't tried this yet");
  else {
    const d = Math.round((now - last.at) / DAY);
    const when = d < 14 ? `${d} days ago` : d < 60 ? `${Math.round(d / 7)} weeks ago` : `${Math.round(d / 30)} months ago`;
    out.push(`${stars ? `Rated ${stars}★, last` : 'Last'} made ${when}`);
  }
  if (macro) {
    const gap = Math.round(view.per.kcal - target.kcal);
    const size = Math.abs(gap);
    out.push(size <= 40 ? `Right on your meal target at ${Math.round(view.per.p)}g protein` : `${size} kcal ${gap > 0 ? 'over' : 'under'} your meal target`);
  }
  return out;
}

// Combines the planned meals into one list and prices it at each store.
// plan: [{ recipe, adj }]
// pantry: what is already at home (see addToPantry); only the shortfall is bought,
// and staples below their minimum are added even if no planned meal uses them.
export function shoppingList(plan, cat, overrides = {}, have = new Set(), pantry = {}) {
  const lines = new Map();
  const toTaste = new Set();
  for (const { recipe, adj } of plan) {
    const v = viewRecipe(recipe, adj, cat, overrides);
    for (const it of v.items) {
      if (!it.ingredient) continue;
      if (!it.totalG) {
        if (it.ingredient.staple) toTaste.add(it.ingredient.id);
        continue;
      }
      if (it.optional) continue;
      const line = lines.get(it.ingredient.id) || { ingredient: it.ingredient, g: 0, recipes: new Set() };
      line.g += it.totalG;
      line.recipes.add(recipe.name);
      lines.set(it.ingredient.id, line);
    }
  }
  const low = new Map(lowStock(pantry, cat).map((x) => [x.id, x]));
  for (const [id, x] of low) {
    if (!lines.has(id)) lines.set(id, { ingredient: x.ingredient, g: 0, recipes: new Set() });
  }
  const buy = [];
  const owned = [];
  for (const line of lines.values()) {
    const ing = line.ingredient;
    const entry = pantry[ing.id];
    const enough = have.has(ing.id) || (entry && entry.g == null);
    const atHome = enough ? line.g : Math.min(line.g, entry?.g || 0);
    // After cooking, a staple should still be at its minimum.
    const keep = low.has(ing.id) || (entry?.min > 0 && entry.g != null) ? entry.min : 0;
    const short = enough ? 0 : Math.max(0, line.g + keep - (entry?.g || 0));
    if (ing.free) continue; // tap water and the like
    // Whole packs of the size the person buys, or the app's usual pack until they price it.
    const p = priceOf(ing, overrides);
    const packG = p?.g || ing.pack;
    const packs = Math.max(1, Math.ceil(short / packG - 1e-9));
    const row = { ...line, recipes: [...line.recipes], packs, packG, packLabel: p?.label ?? null, cost: p ? p.price * packs : null, atHome, short, low: low.has(ing.id) };
    if (short <= 0) owned.push(row);
    else buy.push(row);
  }
  buy.sort((a, b) => a.ingredient.aisle.localeCompare(b.ingredient.aisle) || a.ingredient.name.localeCompare(b.ingredient.name));
  const total = buy.reduce((n, row) => n + (row.cost ?? 0), 0);
  const absent = buy.filter((row) => row.cost == null).map((row) => row.ingredient.name);
  return { buy, owned, total, absent, toTaste: [...toTaste].map((id) => cat.get(id)) };
}

// Reads one typed ingredient line, for recipes added by hand.
export function parseIngredientLine(line, rows) {
  const FR = { '½': 0.5, '¼': 0.25, '¾': 0.75 };
  const text = line.trim();
  const m = text.match(/^(\d+(?:\.\d+)?(?:\/\d+)?|[½¼¾])\s*(kg|g|ml|l|tbsp|tsp|cups?)?\b\.?\s*(.*)$/i);
  let q = null;
  let unit = null;
  let name = text;
  if (m) {
    q = FR[m[1]] ?? (m[1].includes('/') ? m[1].split('/').reduce((a, b) => a / b) : parseFloat(m[1]));
    unit = (m[2] || 'each').toLowerCase();
    name = m[3];
  }
  const low = name.toLowerCase();
  const row = rows.find((r) => new RegExp(r.rx, 'i').test(low)) || null;
  let g = 0;
  if (q != null) {
    const tsp = row?.tsp || 5;
    g = { g: q, kg: q * 1000, ml: q, l: q * 1000, tsp: q * tsp, tbsp: q * tsp * 3, cup: q * 240, cups: q * 240 }[unit] ?? q * (row?.each || 30);
  }
  return { text, sec: null, name: low, ing: row?.id ?? null, optional: /optional/i.test(text), q, unit, g: Math.round(g * 10) / 10 };
}

// Checks an imported recipe pack before anything is saved.
export function readPack(data) {
  if (!data || data.format !== 'meals-pack' || !Array.isArray(data.recipes)) throw new Error('That file is not a Meals recipe file.');
  const ok = data.recipes.filter((r) => r && r.id && r.name && Array.isArray(r.items) && Number.isFinite(r.kcal));
  if (!ok.length) throw new Error('No recipes found in that file.');
  return ok;
}

export const aud = (n) => `$${n.toFixed(2)}`;
// A recipe's price per serve, or nothing until every ingredient has one.
export const costPerServe = (view) => (view.cost.missing.length ? null : aud(view.cost.perServe));
// Small ingredient costs: a pinch of salt shouldn't read as $0.00.
// What one serve costs, ingredient by ingredient (from viewRecipe with your prices), dearest first.
// rows: { name, g (a serve), cost, share of the serve }; unpriced: names with no price yet.
export function serveCosts(view) {
  const rows = [], unpriced = [];
  for (const it of view.items) {
    if (!it.ingredient || it.optional || !(it.perG > 0)) continue;
    if (!it.price) { unpriced.push(it.ingredient.name); continue; }
    rows.push({ id: it.ingredient.id, name: it.ingredient.name, label: (it.name || it.text || '').toLowerCase(), g: it.perG, cost: (it.perG / it.price.g) * it.price.price });
  }
  const total = rows.reduce((n, r) => n + r.cost, 0);
  for (const r of rows) r.share = total ? r.cost / total : 0;
  rows.sort((x, y) => y.cost - x.cost);
  return { total, rows, unpriced: [...new Set(unpriced)] };
}
export const audSmall = (n) => (n == null ? '–' : n > 0 && n < 0.01 ? '<1c' : aud(n));

// Quantities people read: 0.25 of an onion is a quarter of an onion.
export function fmtAmount(n, unit) {
  if (n == null) return '';
  if (['g', 'ml'].includes(unit)) return fmtQty(n);
  const whole = Math.floor(n + 1e-6);
  const part = n - whole;
  const glyph = [[0.125, '⅛'], [0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']].find(([v]) => Math.abs(part - v) < 0.03);
  if (glyph) return `${whole || ''}${glyph[1]}`;
  return fmtQty(n);
}


// ---------- Pantry
// Dates are local calendar days as 'YYYY-MM-DD', so a use-by never drifts a day with time zones.
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const parts = (key) => { const m = DATE.exec(key || ''); return m ? [+m[1], +m[2] - 1, +m[3]] : null; };
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function addDays(key, n) { const p = parts(key); return dayKey(new Date(p[0], p[1], p[2] + n)); }
export function daysBetween(from, to) { const a = parts(from), b = parts(to); return a && b ? Math.round((Date.UTC(...b) - Date.UTC(...a)) / DAY) : null; }

// Rough fridge or cupboard life once bought, by aisle. Shown as estimates the person can change.
export const SHELF_DAYS = { 'Fruit & veg': 5, 'Meat & seafood': 3, 'Dairy & eggs': 7, 'Bakery & wraps': 5, Frozen: 90, Pantry: 180, 'Sauces & spreads': 120, 'Spices & baking': 270, Seasonings: 365 };
export const PERISHABLE = new Set(['Fruit & veg', 'Meat & seafood', 'Dairy & eggs', 'Bakery & wraps']);
// An item can say how long it keeps once bought (ing.keeps, in days); otherwise its section's usual time.
export const keepsFor = (ing) => (ing?.keeps > 0 ? ing.keeps : SHELF_DAYS[ing?.aisle] ?? 7);
export const defaultUseBy = (ing, today) => addDays(today, keepsFor(ing));

// pantry: { ingredientId: { g, useBy, min } }. g null means "some, amount unknown", treated as enough.
export function addToPantry(pantry, ing, g, today, useBy) {
  const next = { ...pantry };
  const cur = next[ing.id];
  const fresh = useBy || defaultUseBy(ing, today);
  if (cur && cur.g !== 0) {
    // Older stock goes off first, so the earlier date is the one to watch.
    const keepBy = cur.useBy && cur.useBy < fresh ? cur.useBy : fresh;
    next[ing.id] = { ...cur, g: cur.g == null ? g : cur.g + g, useBy: keepBy };
  } else next[ing.id] = { ...(cur || {}), g, useBy: fresh };
  return next;
}

export function daysLeft(entry, today) { return entry?.useBy ? daysBetween(today, entry.useBy) : null; }

// Things to use soon, including anything past its date, soonest first.
export function expiringSoon(pantry, cat, today, within = 3) {
  const out = [];
  for (const [id, entry] of Object.entries(pantry || {})) {
    const ingredient = cat.get(id);
    const left = daysLeft(entry, today);
    if (!ingredient || left == null || left > within || entry.g === 0) continue;
    out.push({ id, ingredient, entry, left });
  }
  return out.sort((a, b) => a.left - b.left || a.ingredient.name.localeCompare(b.ingredient.name));
}

// Meals made fresh each time rather than cooked as a batch: single serves, and things like a sachet with milk.
export const oneAtATime = (r) => r.fresh ?? ((r.servings || 1) <= 1 || r.items.filter((it) => it.q != null && !it.optional).length <= 2);
// A batch is bought whole; a meal made fresh is bought for the days it's on.
const weeklyAdj = (r, adj, week) => { const n = oneAtATime(r) ? servesPlanned(week, r.id) : 0; return n ? { ...adj, servings: n } : adj || {}; };

// What one round of the every-week meals uses: { ingredientId -> grams }.
export function weeklyUse(recipes, adjust, cat, week = null) {
  const use = new Map();
  for (const r of recipes) {
    if (!r.weekly) continue;
    for (const it of viewRecipe(r, weeklyAdj(r, adjust[r.id], week), cat).items) {
      if (!it.ingredient || it.ingredient.free || it.optional || !(it.totalG > 0)) continue;
      use.set(it.ingredient.id, (use.get(it.ingredient.id) || 0) + it.totalG);
    }
  }
  return use;
}

// The plan plus every-week meals not already in it, so the next round is always covered but never counted twice.
export function withWeekly(plan, recipes, adjust, week = null) {
  const planned = new Set(plan.map((x) => x.recipe.id));
  return [...plan, ...recipes.filter((r) => r.weekly && !planned.has(r.id)).map((recipe) => ({ recipe, adj: weeklyAdj(recipe, adjust[recipe.id], week), weekly: true }))];
}

// Things below the amount the person wants to keep in, or without enough left for their every-week meals.
export function lowStock(pantry, cat, weekly = new Map()) {
  const out = [];
  for (const id of new Set([...Object.keys(pantry || {}), ...weekly.keys()])) {
    const ingredient = cat.get(id);
    const entry = pantry?.[id] || { g: 0 };
    const week = weekly.get(id) || 0;
    const level = Math.max(entry.min || 0, week);
    if (!ingredient || entry.g == null || !(level - entry.g > 0.05)) continue;
    out.push({ id, ingredient, entry, week, level, short: level - entry.g });
  }
  return out.sort((a, b) => a.ingredient.name.localeCompare(b.ingredient.name));
}

// Recipes that use any of these ingredients, most matches first.
export function recipesUsing(ids, recipes) {
  const want = new Set(ids);
  return recipes.map((recipe) => ({ recipe, uses: [...new Set(recipe.items.filter((it) => !it.optional && want.has(it.ing)).map((it) => it.ing))] }))
    .filter((x) => x.uses.length)
    .sort((a, b) => b.uses.length - a.uses.length || a.recipe.name.localeCompare(b.recipe.name));
}

// Sets amounts counted by hand. amounts: { id: g }. The time is kept so a later undo doesn't disturb a count.
export function countPantry(pantry, amounts, cat, today, now = Date.now()) {
  const next = { ...pantry };
  for (const [id, g] of Object.entries(amounts)) {
    if (!cat.has(id) || !(g >= 0)) continue;
    const cur = next[id];
    const useBy = cur?.useBy && cur.g !== 0 ? cur.useBy : defaultUseBy(cat.get(id), today);
    next[id] = { ...cur, g, useBy, at: now };
  }
  return next;
}

// ---------- Cooking and eating
// A batch is what was cooked, with the amounts really used: { id, meal, name, day, at, serves, left, per, took, made }.
// A log entry is something eaten on a day: { id, meal, name, day, at, serves, per, took, made } or, from a batch, { batch }.
// per is macros per serve (null when the meal has none), took is grams that really came out of the pantry.
// made = { serves, used: { itemIndex: total grams }, extra: [{ id, g }], fromPantry, macros }
export function madeView(recipe, adj, made, cat) {
  const serves = made.serves > 0 ? made.serves : 1;
  const perServe = { ...(adj?.perServe || {}) };
  for (const [i, g] of Object.entries(made.used || {})) perServe[i] = g / serves;
  const view = viewRecipe(recipe, { servings: serves, perServe }, cat);
  const takes = {};
  const take = (ing, g) => { if (ing && !ing.free && g > 0) takes[ing.id] = (takes[ing.id] || 0) + g; };
  for (const it of view.items) if (!it.optional || made.used?.[it.idx] > 0) take(it.ingredient, it.totalG);
  const per = { ...view.per };
  for (const x of made.extra || []) {
    const ing = cat.get(x.id);
    if (!ing || !(x.g > 0)) continue;
    take(ing, x.g);
    for (const k of MACROS) per[k] += (x.g * ing[k]) / 100 / serves;
  }
  return { view, takes, serves, per: made.macros ? { ...made.macros } : recipe.noMacros ? null : per };
}

// Moves the pantry from what an entry took before to what it takes now. Undo is takes = {}.
// Items counted by hand since the entry was logged are left alone: the count already includes it.
export function settle(pantry, before, takes, loggedAt = Infinity) {
  const next = { ...pantry };
  const took = {};
  for (const id of new Set([...Object.keys(before || {}), ...Object.keys(takes)])) {
    const was = before?.[id] || 0;
    const want = takes[id] || 0;
    const entry = next[id];
    if (!entry || entry.g == null) continue;
    if (entry.at > loggedAt) { if (was) took[id] = was; continue; }
    const there = entry.g + was;
    const out = Math.min(there, want);
    next[id] = { ...entry, g: Math.round((there - out) * 100) / 100 };
    if (out > 0) took[id] = out;
  }
  return { pantry: next, took };
}

// Saves or changes something cooked (kind 'cook') or eaten ('eat'). s = { pantry, batches, log }.
export function saveMade(s, { kind, edit, id, day, name }, recipe, adj, made, cat, now = Date.now()) {
  const key = kind === 'cook' ? 'batches' : 'log';
  const prev = edit ? s[key].find((x) => x.id === edit) : null;
  const m = madeView(recipe, adj, made, cat);
  const { pantry, took } = settle(s.pantry, prev?.took, made.fromPantry === false ? {} : m.takes, prev ? prev.at : Infinity);
  const entry = { id: prev?.id || id, meal: recipe.id || null, name: name || recipe.name, day, at: prev?.at ?? now, serves: m.serves, per: m.per, took, made };
  if (made.skipped?.length) entry.without = [...made.skipped];
  if (kind === 'cook') entry.left = prev ? Math.max(0, prev.left + m.serves - prev.serves) : m.serves;
  const out = { ...s, pantry, [key]: prev ? s[key].map((x) => (x === prev ? entry : x)) : [...s[key], entry] };
  // Serves already eaten from this batch take on its corrected macros.
  if (prev && kind === 'cook') out.log = s.log.map((x) => (x.batch === prev.id ? { ...x, per: m.per } : x));
  return { ...out, entry };
}
export function undoMade(s, kind, id) {
  const key = kind === 'cook' ? 'batches' : 'log';
  const x = s[key].find((e) => e.id === id);
  if (!x) return s;
  return {
    ...s,
    pantry: settle(s.pantry, x.took, {}, x.at).pantry,
    batches: kind === 'cook' ? s.batches.filter((e) => e !== x) : s.batches.map((b) => (b.id === x.batch ? { ...b, left: b.left + x.serves } : b)),
    log: kind === 'cook' ? s.log : s.log.filter((e) => e !== x),
  };
}
// Cooked serves still there, oldest first.
export const readyBatches = (batches, meal) => batches.filter((b) => b.left > 0 && (meal == null || b.meal === meal)).sort((a, b) => a.day.localeCompare(b.day) || a.at - b.at);
export function eatServe(s, batchId, { id, day }, now = Date.now()) {
  const b = s.batches.find((x) => x.id === batchId);
  if (!b || !(b.left > 0)) return s;
  const serves = Math.min(1, b.left);
  return { ...s, batches: s.batches.map((x) => (x === b ? { ...x, left: x.left - serves } : x)), log: [...s.log, { id, batch: b.id, meal: b.meal, name: b.name, day, at: now, serves, per: b.per, took: {}, ...(b.without ? { without: b.without } : {}) }] };
}
// What was really eaten on a day.
export function dayEaten(log, day) {
  const sum = { kcal: 0, p: 0, c: 0, f: 0, missing: [], count: 0 };
  for (const x of log) {
    if (x.day !== day) continue;
    sum.count++;
    if (!x.per) { if (!sum.missing.includes(x.name)) sum.missing.push(x.name); continue; }
    for (const k of MACROS) sum[k] += x.per[k] * x.serves;
  }
  return sum;
}
// Pairs the day's planned meals with what was logged; anything left over was extra.
export function dayRows(ids, log, day) {
  const left = log.filter((x) => x.day === day);
  const planned = (ids || []).map((id) => { const i = left.findIndex((x) => x.meal === id); return { id, entry: i < 0 ? null : left.splice(i, 1)[0] }; });
  return { planned, extra: left };
}

// ---------- Rotation: three weeks of different meals, so nothing comes round too often
export const ROTATION_WEEKS = 3;
export function weekStart(today) { const p = parts(today); const d = new Date(p[0], p[1], p[2]); return addDays(today, -((d.getDay() + 6) % 7)); }
export function rotationWeek(start, today) {
  if (!start) return 0;
  const w = Math.floor(daysBetween(start, today) / 7);
  return ((w % ROTATION_WEEKS) + ROTATION_WEEKS) % ROTATION_WEEKS;
}

// Ingredients that go off quickly: sharing these inside a week is what stops waste.
export function perishablesOf(recipe, cat) {
  const out = new Set();
  for (const it of recipe.items) {
    const ing = it.ing && cat.get(it.ing);
    if (ing && !it.optional && it.q != null && !ing.staple && PERISHABLE.has(ing.aisle)) out.add(ing.id);
  }
  return out;
}

// Perishables two or more of these meals share.
export function sharedPerishables(ids, recipes, cat) {
  const count = new Map();
  for (const id of ids) {
    const r = recipes.find((x) => x.id === id);
    if (r) for (const p of perishablesOf(r, cat)) count.set(p, (count.get(p) || 0) + 1);
  }
  return [...count].filter(([, n]) => n > 1).map(([id, n]) => ({ ingredient: cat.get(id), count: n })).sort((a, b) => b.count - a.count);
}

const rotationPool = (recipes, history, diet) => {
  const banned = new Set(diet || []);
  return recipes.filter((r) => mealType(r) === 'meal' && !r.weekly && !r.tags?.some((t) => banned.has(t)) && lastCooked(history[r.id]?.log)?.stars !== 1);
};

// Fills three weeks without repeating a meal across them, using the usual suggestions
// (ratings, macros, cost) and favouring meals that share perishables within a week.
export function fillRotation(recipes, history, cat, overrides, adjust, opts) {
  const perWeek = Math.max(1, opts.perWeek || 4);
  const ranked = suggest(recipes, history, cat, overrides, adjust, { ...opts, type: 'meal' });
  const score = new Map(ranked.map((s) => [s.recipe.id, s.score]));
  const pool = rotationPool(recipes, history, opts.diet);
  const base = (r) => score.get(r.id) ?? 0.25 + hash(`${r.id}:${opts.seed ?? ''}`) * 0.1;
  const fresh = new Map(pool.map((r) => [r.id, perishablesOf(r, cat)]));
  const used = new Set();
  const weeks = [];
  for (let w = 0; w < ROTATION_WEEKS; w++) {
    const week = [];
    const shared = new Set();
    while (week.length < perWeek) {
      let cands = pool.filter((r) => !week.includes(r.id) && !used.has(r.id));
      if (!cands.length) cands = pool.filter((r) => !week.includes(r.id));
      if (!cands.length) break;
      const val = (r) => base(r) + 0.07 * Math.min(4, [...fresh.get(r.id)].filter((x) => shared.has(x)).length);
      const best = cands.reduce((a, b) => (val(b) > val(a) ? b : a));
      week.push(best.id);
      used.add(best.id);
      for (const x of fresh.get(best.id)) shared.add(x);
    }
    weeks.push(week);
  }
  return { weeks, short: pool.length < perWeek * ROTATION_WEEKS };
}

// Meals that could go into a week instead, best fit first. Skips anything already in the rotation.
export function swapOptions(weeks, w, without, recipes, history, cat, diet) {
  const taken = new Set(weeks.flat());
  const rest = weeks[w].filter((id) => id !== without);
  const shared = new Set();
  for (const id of rest) { const r = recipes.find((x) => x.id === id); if (r) for (const p of perishablesOf(r, cat)) shared.add(p); }
  return rotationPool(recipes, history, diet).filter((r) => !taken.has(r.id)).map((recipe) => {
    const common = [...perishablesOf(recipe, cat)].filter((x) => shared.has(x)).map((x) => cat.get(x).name);
    const stars = lastCooked(history[recipe.id]?.log)?.stars ?? 3;
    return { recipe, shared: common, rank: common.length * 2 + stars };
  }).sort((a, b) => b.rank - a.rank || a.recipe.name.localeCompare(b.recipe.name));
}

// ---------- Your own ingredients, for things the built-in list doesn't have
export const AISLES = Object.keys(SHELF_DAYS);
const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Macros are per 100 g and optional (blank counts as 0). A piece weight lets it be priced and stocked by count.
export function makeIngredient(input, id) {
  const name = String(input.name || '').trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('Give it a name');
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? n : 0; };
  const each = num(input.each) || null;
  return {
    id: id || `own-${Date.now().toString(36)}`, own: true, name,
    aisle: AISLES.includes(input.aisle) ? input.aisle : 'Pantry',
    kcal: num(input.kcal), p: num(input.p), c: num(input.c), f: num(input.f),
    rx: escapeRx(name.toLowerCase()), each, tsp: null, serving: null, staple: false,
    pack: each || 100, packLabel: each ? '1 piece' : '100 g',
    ...(input.noMacros ? { noMacros: true } : {}),
    ...(num(input.keeps) > 0 ? { keeps: Math.round(num(input.keeps)) } : {}),
    ...(num(input.opened) > 0 ? { opened: Math.round(num(input.opened)) } : {}),
  };
}
// Yours come first, so a recipe line like "tofu" finds your tofu.
// An own entry with a built-in's id is your edited version of it, and replaces it.
export const withOwn = (own, base) => { const mine = own || []; const ids = new Set(mine.map((x) => x.id)); return [...mine, ...base.filter((b) => !ids.has(b.id))]; };

// Changes what an ingredient is: name, section, macros per 100 g, piece weight. A built-in one becomes
// your own copy under the same id, so recipes, pantry, prices and stores that point at it keep working.
export function editIngredient(custom, rows, id, input) {
  const cur = rows.find((x) => x.id === id);
  if (!cur) throw new Error('Unknown item');
  const num = (v, was) => { if (v === '' || v == null) return was ?? 0; const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? n : was ?? 0; };
  const name = String(input.name ?? cur.name).trim().replace(/\s+/g, ' ') || cur.name;
  const each = input.each === undefined ? cur.each : num(input.each, null) || null;
  const next = {
    ...cur, own: true, name,
    aisle: AISLES.includes(input.aisle) ? input.aisle : cur.aisle,
    kcal: num(input.kcal, 0), p: num(input.p, 0), c: num(input.c, 0), f: num(input.f, 0), each,
  };
  if (input.noMacros !== undefined) { if (input.noMacros) next.noMacros = true; else delete next.noMacros; }
  if (input.keeps !== undefined) { const k = Math.round(num(input.keeps, 0)); if (k > 0) next.keeps = k; else delete next.keeps; }
  if (input.opened !== undefined) { const k = Math.round(num(input.opened, 0)); if (k > 0) next.opened = k; else delete next.opened; }
  if (!cur.own || name !== cur.name) next.rx = cur.own ? escapeRx(name.toLowerCase()) : `${cur.rx}|${escapeRx(name.toLowerCase())}`;
  // A made-up item's pack follows its piece weight; a built-in keeps its usual pack.
  if (cur.id.startsWith('own-') && (cur.pack === 100 || cur.pack === cur.each)) Object.assign(next, { pack: each || 100, packLabel: each ? '1 piece' : '100 g' });
  const list = (custom || []).filter((x) => x.id !== id);
  return [next, ...list];
}
export const hasMacros = (ing) => !!(ing && (ing.kcal || ing.p || ing.c || ing.f));
// Seasonings, and anything switched off, don't need macros: no "no macros yet" nagging for salt and spices.
// Any numbers they already have still count in meals, so book recipes stay exact.
export const NO_MACRO_AISLE = 'Seasonings';
export const tracksMacros = (ing) => !!ing && !ing.noMacros && ing.aisle !== NO_MACRO_AISLE;
export const needsMacros = (ing) => tracksMacros(ing) && !hasMacros(ing);

// A recipe file can also carry own ingredients, prices and stock to ask about.
// Only fills gaps: prices, amounts and ingredients already on the device stay as they are.
// data.stock: [{ id, g, min }] is what one pack holds. Nothing counts as in stock until the person says so.
export function mergePack(state, data, base) {
  const custom = [...(state.custom || [])];
  const alias = new Map();
  for (const raw of Array.isArray(data.ingredients) ? data.ingredients : []) {
    if (!raw?.id) continue;
    const ing = { ...makeIngredient(raw, raw.id), tsp: raw.tsp > 0 ? raw.tsp : null };
    if (raw.pack > 0) Object.assign(ing, { pack: raw.pack, packLabel: raw.packLabel || `${raw.pack} g` });
    const same = [...custom, ...base].find((x) => x.id === ing.id || x.name.toLowerCase() === ing.name.toLowerCase());
    if (same) alias.set(ing.id, same.id);
    else custom.push(ing);
  }
  const real = (id) => alias.get(id) || id;
  const cat = indexCatalogue(withOwn(custom, base));
  const prices = { ...state.prices };
  for (const [key, p] of Object.entries(data.prices || {})) {
    const id = real(key);
    if (cat.has(id) && !prices[id] && p?.price >= 0 && p.amount > 0) prices[id] = { ...p, at: Date.now() };
  }
  const pantry = { ...state.pantry };
  const ask = [];
  for (const s of Array.isArray(data.stock) ? data.stock : []) {
    const id = real(s?.id);
    if (!cat.has(id) || !(s.g > 0)) continue;
    // A meal now covers what this minimum was for; keeping both would buy double.
    if (s.oldMin && pantry[id]?.min === s.oldMin) { const { min, ...rest } = pantry[id]; pantry[id] = rest; }
    if (!pantry[id] && s.min > 0) pantry[id] = { g: 0, min: s.min };
    if (!pantry[id] || pantry[id].g === 0) ask.push({ id, g: s.g });
  }
  const recipes = readPack(data).map((r) => ({ ...r, items: r.items.map((it) => (alias.has(it.ing) ? { ...it, ing: real(it.ing) } : it)) }));
  const ids = new Set(recipes.map((r) => r.id));
  const week = state.week || (Array.isArray(data.week) && data.week.length === 7 ? data.week.map((d) => d.filter((id) => ids.has(id))) : null);
  return { custom, prices, pantry, ask, recipes, week };
}

// ---------- The week: seven lists of recipe ids, Monday first, one serve each
export const dayIndex = (today) => daysBetween(weekStart(today), today);
// Meals without macros are named rather than quietly counted as zero.
export function dayMacros(ids, recipes, adjust, cat) {
  const sum = { kcal: 0, p: 0, c: 0, f: 0, missing: [] };
  for (const id of ids || []) {
    const r = recipes.find((x) => x.id === id);
    if (!r) continue;
    if (r.noMacros) { if (!sum.missing.includes(r.name)) sum.missing.push(r.name); continue; }
    const { per } = viewRecipe(r, adjust[id], cat);
    for (const k of MACROS) sum[k] += per[k];
  }
  return sum;
}
// Average over the days that have meals on them.
export function weekMacros(week, recipes, adjust, cat) {
  const days = (week || []).map((ids) => dayMacros(ids, recipes, adjust, cat));
  const used = days.filter((d, i) => week[i].some((id) => recipes.some((r) => r.id === id)));
  const avg = { missing: [...new Set(days.flatMap((d) => d.missing))] };
  for (const k of MACROS) avg[k] = used.length ? used.reduce((n, d) => n + d[k], 0) / used.length : 0;
  return { days, avg, count: used.length };
}
export const servesPlanned = (week, id) => (week || []).flat().filter((x) => x === id).length;

// The owner's own meals ship inside the (public) app, encrypted. Only their code opens them.
const b64 = (buf) => btoa(Array.from(new Uint8Array(buf), (x) => String.fromCharCode(x)).join(''));
const unb64 = (s) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
async function packKey(code, salt) {
  const clean = String(code).toLowerCase().replace(/[^a-z0-9]/g, '');
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(clean), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function lockPack(data, code) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await packKey(code, salt), new TextEncoder().encode(JSON.stringify(data)));
  return { salt: b64(salt), iv: b64(iv), data: b64(out) };
}
export async function unlockPack(box, code) {
  const key = await packKey(code, unb64(box.salt));
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.data)); } catch { throw new Error("That code isn't right"); }
  return JSON.parse(new TextDecoder().decode(plain));
}

// ---------- v14: the simple app. Pantry, what you can cook, macros, the next shop.

// Things a recipe needs to be bought or kept for. Salt, oil spray, spices, tap water, optional
// and "to taste" lines don't decide whether a meal can be cooked: nobody counts them.
// Staples (salt, spices, oil spray) count in your own meals, and in any recipe once you keep them in the pantry.
const counts = (it, recipe, pantry) => it.ingredient && !it.optional && !it.ingredient.free && it.totalG > 0 && (!it.ingredient.staple || recipe.own || !!pantry[it.ingredient.id]);

// Can this be cooked from the pantry? serves is how many serves the pantry covers (up to the recipe's).
// An amount of null means "some, not counted" and is treated as enough.
export function canCook(recipe, adj, cat, pantry = {}) {
  const v = viewRecipe(recipe, adj, cat);
  const items = [];
  let fit = Infinity;
  for (const it of v.items) {
    if (!counts(it, recipe, pantry)) continue;
    const e = pantry[it.ingredient.id];
    const have = !e ? 0 : e.g == null ? Infinity : e.g;
    const state = have >= it.totalG - 0.05 ? 'ok' : have > 0 ? 'short' : 'missing';
    fit = Math.min(fit, it.perG > 0 ? have / it.perG : Infinity);
    items.push({ idx: it.idx, ingredient: it.ingredient, need: it.totalG, have, state });
  }
  const missing = items.filter((x) => x.state === 'missing').map((x) => x.ingredient.name);
  const short = items.filter((x) => x.state === 'short').map((x) => x.ingredient.name);
  const serves = Math.min(v.servings, Math.floor(fit + 1e-6));
  return { items, missing, short, serves, of: v.servings, ok: !missing.length && !short.length };
}

// What was made, leaving some ingredients out. Their macros come off as a difference, everything else stays as the book has it.
// skip: item indexes left out. Pass it to saveMade.
export function madeWithout(recipe, skip, serves) {
  const used = {};
  const skipped = [];
  for (const i of skip || []) {
    const it = recipe.items[i];
    if (!it) continue;
    used[i] = 0;
    skipped.push((it.name || it.text || '').toLowerCase());
  }
  return { serves: serves > 0 ? serves : 1, used, extra: [], skipped };
}
// The ingredients that start unticked: the ones the pantry doesn't have at all.
export const missingIdx = (check) => check.items.filter((x) => x.state === 'missing').map((x) => x.idx);

// Macros of an amount of one food.
export function foodMacros(ing, g) {
  const out = {};
  for (const k of MACROS) out[k] = ((ing?.[k] || 0) * g) / 100;
  return out;
}
// Calories from protein, carbs and fat, for the split charts. Rounded like a food label (4, 4, 9).
export function energySplit(m) {
  const p = (m?.p || 0) * 4, c = (m?.c || 0) * 4, f = (m?.f || 0) * 9;
  const all = p + c + f;
  return { p, c, f, all, pp: all ? p / all : 0, pc: all ? c / all : 0, pf: all ? f / all : 0 };
}

// Eating some of a pantry item outside a recipe: logged with its macros, taken from the pantry.
export function eatFood(s, ing, g, { id, day }, now = Date.now()) {
  const { pantry, took } = settle(s.pantry, {}, { [ing.id]: g });
  const entry = { id, meal: null, food: ing.id, g, name: ing.name, day, at: now, serves: 1, per: foodMacros(ing, g), took };
  return { ...s, pantry, log: [...s.log, entry], entry };
}

// Throwing something out. The cost is the share of what was paid, when there's a price.
export function wasteFood(s, ing, g, prices, { id, day }, now = Date.now()) {
  const e = s.pantry[ing.id];
  const out = e?.g == null ? g : Math.min(g, e.g);
  const pantry = { ...s.pantry };
  if (e && e.g != null) pantry[ing.id] = { ...e, g: Math.round((e.g - out) * 100) / 100 };
  const p = priceOf(ing, prices);
  const entry = { id, food: ing.id, name: ing.name, g: out, day, at: now, cost: p ? (out / p.g) * p.price : null };
  return { ...s, pantry, waste: [...(s.waste || []), entry], entry };
}
// What one serve of a cooked batch cost: the amounts really used (or taken from the pantry) at your prices.
// unpriced names what has no price yet; perServe counts only what does.
export function batchServeCost(b, recipe, adj, cat, prices) {
  let takes = b.took || {};
  if (recipe && b.made) { try { takes = madeView(recipe, adj || {}, b.made, cat).takes; } catch { takes = b.took || {}; } }
  let total = 0, priced = 0;
  const unpriced = [];
  for (const [id, g] of Object.entries(takes)) {
    const ing = cat.get(id);
    if (!ing || !(g > 0)) continue;
    const p = priceOf(ing, prices);
    if (p && p.g > 0) { total += (g / p.g) * p.price; priced++; } else unpriced.push(ing.name);
  }
  return { perServe: priced ? total / (b.serves > 0 ? b.serves : 1) : null, unpriced };
}
// Throwing out serves of something cooked: they come off the batch and go on the waste list with their cost.
export function wasteServes(s, batchId, serves, perServe, { id, day }, now = Date.now()) {
  const b = s.batches.find((x) => x.id === batchId);
  if (!b || !(b.left > 0) || !(serves > 0)) return s;
  const n = Math.min(serves, b.left);
  const entry = { id, batch: b.id, meal: b.meal, name: b.name, serves: n, day, at: now, cost: perServe == null ? null : perServe * n };
  return { ...s, batches: s.batches.map((x) => (x === b ? { ...x, left: Math.round((x.left - n) * 100) / 100 } : x)), waste: [...(s.waste || []), entry], entry };
}
export function undoWaste(s, id) {
  const x = (s.waste || []).find((w) => w.id === id);
  if (!x) return s;
  if (x.batch) return { ...s, batches: s.batches.map((b) => (b.id === x.batch ? { ...b, left: b.left + x.serves } : b)), waste: s.waste.filter((w) => w !== x) };
  const e = s.pantry[x.food];
  const pantry = { ...s.pantry };
  if (e && e.g != null) pantry[x.food] = { ...e, g: e.g + x.g };
  return { ...s, pantry, waste: s.waste.filter((w) => w !== x) };
}
// Waste since a day: total cost of what had a price, and how many things had none.
export function wasteSince(waste, from) {
  const xs = (waste || []).filter((w) => w.day >= from);
  return { count: xs.length, cost: xs.reduce((n, w) => n + (w.cost || 0), 0), unpriced: xs.filter((w) => w.cost == null).length };
}

// The next shop: one round of the regular meals, less what's in the pantry, plus anything below its
// minimum, plus things added by hand (one pack each unless the pantry already covers them).
export function nextShop(recipes, adjust, cat, prices, pantry, extra = []) {
  const plan = recipes.filter((r) => r.weekly).map((recipe) => ({ recipe, adj: adjust[recipe.id] || {} }));
  const l = shoppingList(plan, cat, prices, new Set(), pantry);
  const inList = new Set(l.buy.map((x) => x.ingredient.id));
  for (const id of extra) {
    const ing = cat.get(id);
    if (!ing || ing.free || inList.has(id)) continue;
    const p = priceOf(ing, prices);
    const packG = p?.g || ing.pack;
    l.buy.push({ ingredient: ing, g: 0, recipes: [], packs: 1, packG, packLabel: p?.label ?? null, cost: p ? p.price : null, atHome: pantry[id]?.g ?? 0, short: packG, low: false, added: true });
    inList.add(id);
  }
  l.buy.sort((a, b) => a.ingredient.aisle.localeCompare(b.ingredient.aisle) || a.ingredient.name.localeCompare(b.ingredient.name));
  l.total = l.buy.reduce((n, row) => n + (row.cost ?? 0), 0);
  l.absent = l.buy.filter((row) => row.cost == null).map((row) => row.ingredient.name);
  const aisles = new Map();
  for (const row of l.buy) if (row.cost != null) aisles.set(row.ingredient.aisle, (aisles.get(row.ingredient.aisle) || 0) + row.cost);
  l.byAisle = [...aisles].map(([aisle, cost]) => ({ aisle, cost })).sort((a, b) => b.cost - a.cost);
  return l;
}

// A run of days' eaten totals, oldest first, for the week chart.
export function daysEaten(log, lastDay, n = 7) {
  return Array.from({ length: n }, (_, i) => { const day = addDays(lastDay, i - n + 1); return { day, ...dayEaten(log, day) }; });
}

// ---------- Your own meals, built from ingredient rows
// Rough grams for kitchen measures; a piece uses the ingredient's usual weight.
export const MEASURES = [['g', 'g'], ['ml', 'ml'], ['kg', 'kg'], ['pcs', 'pieces'], ['tbsp', 'tbsp'], ['tsp', 'tsp'], ['cup', 'cups']];
export function measureG(q, unit, ing) {
  const tsp = ing?.tsp || 5;
  return { g: q, ml: q, kg: q * 1000, l: q * 1000, pcs: q * (ing?.each || 50), each: q * (ing?.each || 50), tbsp: q * tsp * 3, tsp: q * tsp, cup: q * 240, cups: q * 240 }[unit] ?? q;
}
// draft = { id?, name, servings, rows: [{ name, q, unit }], macros?: { kcal, p, c, f } per serve, steps: string, weekly }
// Macros come from the ingredients unless the person typed their own. Rows the app doesn't know are kept but not counted.
// Rows the app doesn't know become your own ingredients (no macros yet), so they can live in the pantry.
export function newIngredientsFor(draft, rows, now = Date.now()) {
  const seen = new Set();
  const out = [];
  (draft.rows || []).forEach((r, i) => {
    const label = String(r.name || '').trim().replace(/\s+/g, ' ');
    const key = label.toLowerCase();
    if (!label || seen.has(key) || rows.some((x) => x.id !== 'water' && x.name.toLowerCase() === key)) return;
    seen.add(key);
    out.push(makeIngredient({ name: label, aisle: 'Pantry' }, `own-${now.toString(36)}-${i}`));
  });
  return out;
}
export function buildRecipe(draft, rows, now = Date.now()) {
  const name = String(draft.name || '').trim();
  if (!name) throw new Error('Give the meal a name');
  const servings = Math.max(1, Math.round(+draft.servings || 1));
  const items = [];
  const unknown = [];
  const sum = { kcal: 0, p: 0, c: 0, f: 0 };
  for (const r of draft.rows || []) {
    const label = String(r.name || '').trim().replace(/\s+/g, ' ');
    if (!label) continue;
    const ing = rows.find((x) => x.id !== 'water' && x.name.toLowerCase() === label.toLowerCase()) || null;
    const q = parseFloat(r.q);
    const has = Number.isFinite(q) && q > 0;
    const unit = r.unit || 'g';
    const g = has ? Math.round(measureG(q, unit, ing) * 10) / 10 : 0;
    if (!ing) unknown.push(label);
    else for (const k of MACROS) sum[k] += (g * ing[k]) / 100;
    items.push({ text: has ? `${fmtQty(q)}${['g', 'ml', 'kg'].includes(unit) ? '' : ' '}${unit === 'pcs' ? '' : unit} ${label}`.replace(/\s+/g, ' ').trim() : label, sec: null, name: label.toLowerCase(), label, ing: ing?.id ?? null, optional: false, q: has ? q : null, unit, g });
  }
  if (!items.length) throw new Error('Add at least one ingredient');
  const own = draft.macros && MACROS.some((k) => draft.macros[k] !== '' && draft.macros[k] != null && Number.isFinite(+draft.macros[k]));
  const per = {};
  for (const k of MACROS) per[k] = own ? Math.max(0, +draft.macros[k] || 0) : Math.round((sum[k] / servings) * 10) / 10;
  const noMacros = !own && items.every((it) => !it.ing);
  const steps = String(draft.steps || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const recipe = { id: draft.id || `own-${now.toString(36)}`, own: true, built: true, name, servings, unit: 'serve', mins: null, ...per, tags: ['mine'], items, steps, notes: [], weekly: !!draft.weekly, fresh: draft.fresh };
  if (own) recipe.ownMacros = true;
  if (noMacros) recipe.noMacros = true;
  return { recipe, unknown, fromIngredients: !own };
}
// Back from a recipe to the rows the builder shows.
export function draftFrom(recipe, cat) {
  return {
    id: recipe.id, name: recipe.name, servings: recipe.servings || 1, weekly: !!recipe.weekly, fresh: recipe.fresh,
    rows: recipe.items.map((it) => {
      const name = (it.ing && cat.get(it.ing)?.name) || it.label || it.name || it.text; // the item's current name, in case it was renamed
      if (MEASURES.some(([u]) => u === it.unit)) return { name, q: it.q ?? '', unit: it.unit };
      return { name, q: it.g > 0 ? it.g : '', unit: 'g' }; // book measures like "1 cup" come back as grams
    }),
    macros: recipe.ownMacros ? { kcal: recipe.kcal, p: recipe.p, c: recipe.c, f: recipe.f } : { kcal: '', p: '', c: '', f: '' },
    steps: (recipe.steps || []).join('\n'),
  };
}

// ---------- Where you usually find things. stores: { ingredientId: 'Coles' }. A label for planning the trip, not a price comparison.
export const ANY_STORE = 'Any store';
export const COMMON_STORES = ['Aldi', 'Coles', 'Woolworths'];
const cleanStore = (s) => String(s || '').trim().replace(/\s+/g, ' ');
// Stores you've used first (most items first), then the common ones; names compared without case.
export function knownStores(stores) {
  const count = new Map();
  for (const v of Object.values(stores || {})) { const s = cleanStore(v); if (s) count.set(s, (count.get(s) || 0) + 1); }
  const used = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([s]) => s);
  return [...used, ...COMMON_STORES.filter((s) => !used.some((u) => u.toLowerCase() === s.toLowerCase()))];
}
// Matches a typed name to one already used, so "coles " and "Coles" don't become two stores.
export function storeName(typed, stores) {
  const s = cleanStore(typed);
  if (!s) return '';
  // All lower case is how phones type; Capitalise It. Anything with capitals is kept as typed (IGA, ALDI).
  return knownStores(stores).find((k) => k.toLowerCase() === s.toLowerCase()) || (s === s.toLowerCase() ? s.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : s);
}
// The shopping list split by store, each in aisle order, with its own subtotal. Things with no store go last.
export function byStore(buy, stores) {
  const groups = new Map();
  for (const row of buy) {
    const s = cleanStore(stores?.[row.ingredient.id]) || ANY_STORE;
    if (!groups.has(s)) groups.set(s, []);
    groups.get(s).push(row);
  }
  return [...groups].map(([store, rows]) => ({
    store,
    rows: rows.sort((a, b) => a.ingredient.aisle.localeCompare(b.ingredient.aisle) || a.ingredient.name.localeCompare(b.ingredient.name)),
    cost: rows.reduce((n, r) => n + (r.cost ?? 0), 0),
    unpriced: rows.filter((r) => r.cost == null).length,
  })).sort((a, b) => (a.store === ANY_STORE) - (b.store === ANY_STORE) || b.rows.length - a.rows.length || a.store.localeCompare(b.store));
}

// The shopping list split by meal. An item two meals share shows under both (ticking it once ticks both),
// so a meal's subtotal is what that meal needs, and the subtotals can add up to more than the trip.
// Low or added-by-hand go last.
export const NO_MEAL = 'Not for a meal';
export function byRecipe(buy) {
  const groups = new Map();
  for (const row of buy) {
    for (const g of row.recipes?.length ? row.recipes : [NO_MEAL]) {
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(row);
    }
  }
  return [...groups].map(([recipe, rows]) => ({
    recipe,
    rows: rows.sort((a, b) => a.ingredient.aisle.localeCompare(b.ingredient.aisle) || a.ingredient.name.localeCompare(b.ingredient.name)),
    cost: rows.reduce((n, r) => n + (r.cost ?? 0), 0),
    unpriced: rows.filter((r) => r.cost == null).length,
  })).sort((a, b) => (a.recipe === NO_MEAL) - (b.recipe === NO_MEAL) || a.recipe.localeCompare(b.recipe));
}

// ---------- One list of items: the pantry holds everything you've priced, set a store for, or use in your own
// and regular meals. Ones you don't have sit there as none (g: 0), so you can edit them, price them and shop for them.
// skip: items you deleted. They stay out until you add, price, shop for or cook with them again yourself.
export function ensureInPantry(pantry, ids, cat, skip = new Set()) {
  let next = pantry;
  for (const id of ids) {
    if (!id || next[id] || skip.has(id) || !cat.has(id) || cat.get(id).free) continue;
    if (next === pantry) next = { ...pantry };
    next[id] = { g: 0 };
  }
  return next;
}
// Items that belong in the list: priced, given a store, added to the shop list, or used by your own or regular meals.
export function itemsInUse(st, recipes) {
  const ids = new Set([...Object.keys(st.prices || {}), ...Object.keys(st.stores || {}), ...(st.extra || [])]);
  for (const r of recipes || []) if (r.own || r.weekly) for (const it of r.items || []) if (it.ing && !it.optional) ids.add(it.ing);
  return [...ids];
}
// Finds an item by name, or makes it as your own when the app doesn't know it.
export function findOrMake(name, rows, now = Date.now()) {
  const label = String(name || '').trim().replace(/\s+/g, ' ');
  if (!label) return { ing: null, made: false };
  const found = rows.find((x) => x.id !== 'water' && x.name.toLowerCase() === label.toLowerCase());
  return found ? { ing: found, made: false } : { ing: makeIngredient({ name: label, aisle: 'Pantry' }, `own-${now.toString(36)}`), made: true };
}

// Deleting an item: out of the pantry, its price, its store and the shop list, and remembered so it isn't put back.
// Meals that use it keep it; they show it as missing.
export function dropItems(st, ids, recipes = []) {
  const gone = new Set(ids);
  const keep = (o) => Object.fromEntries(Object.entries(o || {}).filter(([id]) => !gone.has(id)));
  const usedIn = recipes.filter((r) => r.items?.some((it) => gone.has(it.ing))).map((r) => r.name);
  return {
    pantry: keep(st.pantry), prices: keep(st.prices), stores: keep(st.stores),
    extra: (st.extra || []).filter((id) => !gone.has(id)), ticked: (st.ticked || []).filter((id) => !gone.has(id)),
    dropped: [...new Set([...(st.dropped || []), ...ids])], usedIn,
  };
}
export const undrop = (dropped, ids) => (dropped || []).filter((id) => !ids.includes(id));

// ---------- Cooking plan: which days you cook each regular meal, how many serves, and over how many days you eat it.
// cook = { [recipeId]: { days: [weekday 0 = Sun … 6 = Sat], over: days you eat it } }. Serves come from adjust[id].servings.
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const weekdayOf = (key) => { const p = parts(key); return new Date(p[0], p[1], p[2]).getDay(); };
// Meal of the day: breakfast, lunch, dinner or snack, in that order. slots = { recipeId: slot }.
export const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'];
export const SLOT_NAMES = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };
export const slotRank = (slots, id) => { const i = SLOTS.indexOf(slots?.[id]); return i < 0 ? SLOTS.length : i; };
// Meals with a slot, in day order; within a slot, by name.
export const daySlots = (recipes, slots) => recipes.filter((r) => SLOTS.includes(slots?.[r.id])).sort((a, b) => slotRank(slots, a.id) - slotRank(slots, b.id) || a.name.localeCompare(b.name));
export const planned = (recipes, cook) => recipes.filter((r) => r.weekly && cook?.[r.id]?.days?.length);
// One serve a day, every day (c.daily): each cook makes just enough to last until the same meal's next cook,
// so Sun + Thu is 4 serves on Sunday and 3 on Thursday. Otherwise every cook makes the meal's usual serves.
export function daysToNextCook(days, wd) {
  const ds = [...new Set(days)].sort((a, b) => a - b);
  if (!ds.length) return 7;
  const next = ds.find((d) => d > wd);
  return next != null ? next - wd : 7 - wd + ds[0];
}
export function servesOn(r, c, adj, wd) {
  if (c?.daily && c.days?.length) return daysToNextCook(c.days, wd);
  return Math.max(0.5, adj?.servings || r.servings || 1);
}
export const servesAWeek = (r, c, adj) => (c?.daily ? 7 : (c?.days?.length || 0) * servesOn(r, c, adj, 0));

// What one cook takes from the pantry, in grams per ingredient (the same rules as the shop list).
function cookNeeds(recipe, adj, cat, prices) {
  const need = new Map();
  for (const it of viewRecipe(recipe, adj, cat, prices).items) {
    if (!it.ingredient || it.optional || !it.totalG || it.ingredient.free) continue;
    need.set(it.ingredient.id, (need.get(it.ingredient.id) || 0) + it.totalG);
  }
  return need;
}

// The next `horizon` days: when you cook, what each cook is short of, and the fewest shop days that still buy
// everything fresh enough. Each shortfall can be bought from (cook day − its shelf life) up to the day before
// the cook (or today). Shop days are picked greedily: the latest day that covers the most of them.
// Pantry entries with g: null ("some") count as enough. Bought amounts are whole packs; leftovers carry on.
// batches: what you've cooked. A planned cook you've already made that day keeps its place (and its eating days)
// but takes nothing more, since cooking it already came out of the pantry. opts.log: eating it made fresh that
// day (logged straight from the meal, not from a batch) counts as made too.
// opts.shopDay (0 = Sun … 6 = Sat): one main shop a week on that day buys everything that keeps until it's cooked.
// A top-up shop is added only when something wouldn't keep (or a cook comes before the first weekly shop).
// opts.freeze: meat bought on the weekly shop goes in the freezer, so it keeps like frozen food.
// Without shopDay, shop days are simply the fewest that keep everything fresh.
export function cookPlan(recipes, adjust, cook, cat, prices, pantry, today, horizon = 14, batches = [], opts = {}) {
  const shelfOf = (ing) => (opts.freeze && ing.aisle === 'Meat & seafood' && !(ing.keeps > SHELF_DAYS.Frozen) ? SHELF_DAYS.Frozen : keepsFor(ing));
  const meals = planned(recipes, cook);
  const cooks = [];
  for (let i = 0; i < horizon; i++) {
    const day = addDays(today, i), wd = weekdayOf(day);
    for (const r of meals) if (cook[r.id].days.includes(wd)) {
      const c = cook[r.id], serves = servesOn(r, c, adjust?.[r.id], wd);
      const cooked = (batches || []).some((b) => b.meal === r.id && b.day === day) || (opts.log || []).some((x) => x.meal === r.id && x.day === day && !x.batch);
      cooks.push({ day, recipe: r, serves, cooked, over: c.daily ? serves : Math.max(1, Math.round(c.over || 4)), need: cooked ? new Map() : cookNeeds(r, { ...(adjust?.[r.id] || {}), servings: serves }, cat, prices) });
    }
  }
  const start = (id) => { const e = pantry?.[id]; return !e ? 0 : e.g == null ? Infinity : e.g; };
  // 1. Shortfalls if nothing were bought.
  const left = new Map();
  const gaps = [];
  for (const c of cooks) {
    for (const [id, g] of c.need) {
      const have = left.has(id) ? left.get(id) : start(id);
      if (have < g - 0.05) {
        const ing = cat.get(id);
        const shelf = shelfOf(ing);
        const end = c.day > today ? addDays(c.day, -1) : today;
        const from = addDays(c.day, -shelf) > today ? addDays(c.day, -shelf) : today;
        gaps.push({ id, g: g - Math.max(0, have), cook: c, from: from > end ? end : from, end });
      }
      left.set(id, Math.max(0, have - g));
    }
  }
  // 2. Shop days. With a weekly shop day, each shortfall goes on the last weekly shop before its cook if it keeps
  // that long; the rest need a top-up. Top-ups (or all, without a weekly day) use the fewest days that cover them:
  // sort by the last day each can wait to, and shop on that day unless an earlier pick covers it.
  gaps.sort((a, b) => a.end.localeCompare(b.end) || a.from.localeCompare(b.from));
  const at = new Map();
  const put = (day, gap, top) => { const d = at.get(day) || { day, gaps: [], top: true, why: new Set() }; d.gaps.push(gap); if (!top) d.top = false; else d.why.add(gap.id); at.set(day, d); };
  let rest = gaps;
  if (opts.shopDay != null) {
    const mains = [];
    for (let i = 0; i < horizon; i++) { const d = addDays(today, i); if (weekdayOf(d) === opts.shopDay) mains.push(d); }
    rest = [];
    for (const gap of gaps) {
      // Shopping the morning of a cook is fine when that's the weekly shop.
      const main = mains.filter((d) => d <= gap.cook.day).pop();
      if (main && main >= gap.from) put(main, gap, false);
      else rest.push(gap);
    }
  }
  let last = null;
  for (const gap of rest) {
    if (last && last >= gap.from) put(last, gap, true);
    else { last = gap.end; put(last, gap, true); }
  }
  const days = [...at.values()].sort((a, b) => a.day.localeCompare(b.day));
  // 3. What each shop buys, in packs, with leftovers from earlier packs used first.
  const spare = new Map();
  const shops = days.map(({ day, gaps: gs, top, why }) => {
    const want = new Map();
    for (const gap of gs) {
      const w = want.get(gap.id) || { g: 0, recipes: new Set() };
      w.g += gap.g; w.recipes.add(gap.cook.recipe.name); want.set(gap.id, w);
    }
    const buy = [];
    for (const [id, w] of want) {
      const ing = cat.get(id);
      const short = Math.max(0, w.g - (spare.get(id) || 0));
      spare.set(id, Math.max(0, (spare.get(id) || 0) - w.g));
      if (short <= 0.05) continue;
      const p = priceOf(ing, prices);
      const packG = p?.g || ing.pack;
      const packs = Math.max(1, Math.ceil(short / packG - 1e-9));
      spare.set(id, (spare.get(id) || 0) + packs * packG - short);
      buy.push({ ingredient: ing, g: w.g, recipes: [...w.recipes], packs, packG, packLabel: p?.label ?? null, cost: p ? p.price * packs : null, atHome: 0, short, low: false });
    }
    buy.sort((a, b) => a.ingredient.aisle.localeCompare(b.ingredient.aisle) || a.ingredient.name.localeCompare(b.ingredient.name));
    // top: a second trip that week. why: what it's for (things that wouldn't keep, or are needed before the weekly shop).
    const extra = opts.shopDay != null && top;
    return { day, buy, top: extra, why: extra ? [...why].filter((id) => buy.some((r) => r.ingredient.id === id)).map((id) => cat.get(id)) : [], cost: buy.reduce((n, r) => n + (r.cost ?? 0), 0), unpriced: buy.filter((r) => r.cost == null).length };
  }).filter((s) => s.buy.length);
  // 4. The pantry day by day: shops add, cooks take. after = what the meal's ingredients leave once it's cooked.
  const stock = new Map();
  const get = (id) => (stock.has(id) ? stock.get(id) : start(id));
  const byDay = new Map(shops.map((s) => [s.day, s]));
  // A batch is eaten for its days, or until the same meal is cooked again, whichever comes first.
  const until = new Map(cooks.map((c) => { const next = cooks.find((n) => n.recipe.id === c.recipe.id && n.day > c.day); const end = addDays(c.day, c.over); return [c, next && next.day < end ? next.day : end]; }));
  const ate = (c, day) => day >= c.day && day < until.get(c);
  const timeline = [];
  for (let i = 0; i < horizon; i++) {
    const day = addDays(today, i);
    const shop = byDay.get(day) || null;
    if (shop) for (const row of shop.buy) stock.set(row.ingredient.id, get(row.ingredient.id) + row.packs * row.packG);
    const cooked = cooks.filter((c) => c.day === day).map((c) => {
      const after = [];
      for (const [id, g] of c.need) { const now = Math.max(0, get(id) - g); stock.set(id, now); after.push({ ingredient: cat.get(id), g: now === Infinity ? null : now }); }
      return { recipe: c.recipe, serves: c.serves, over: c.over, cooked: c.cooked, after };
    });
    timeline.push({ day, shop, cooks: cooked, eating: cooks.filter((c) => ate(c, day)).map((c) => ({ recipe: c.recipe, from: c.day })) });
  }
  return { cooks: cooks.map(({ need, ...c }) => c), shops, timeline };
}

// The Shop list. With no cook days it is exactly nextShop. With cook days, planned meals are bought on the
// plan's next shop day instead of as one round, and everything else (other regular meals, low, added) joins it.
export function shopWithPlan(recipes, adjust, cook, cat, prices, pantry, extra, today, batches = [], opts = {}) {
  const mine = new Set(planned(recipes, cook).map((r) => r.id));
  if (!mine.size) return { ...nextShop(recipes, adjust, cat, prices, pantry, extra), plan: null, day: null };
  const l = nextShop(recipes.filter((r) => !mine.has(r.id)), adjust, cat, prices, pantry, extra);
  const plan = cookPlan(recipes, adjust, cook, cat, prices, pantry, today, 14, batches, opts);
  const first = plan.shops[0];
  const at = new Map(l.buy.map((row) => [row.ingredient.id, row]));
  for (const row of first?.buy || []) {
    const was = at.get(row.ingredient.id);
    if (!was) { l.buy.push({ ...row }); continue; }
    // Both need it: add up the grams, then buy whole packs once (not a pack for each).
    // Added by hand and also needed by the plan: the plan's amount covers it, no extra pack on top.
    const byHandOnly = was.added && !was.recipes.length && !was.low;
    const short = byHandOnly ? row.short : was.short + row.short;
    const packs = Math.max(1, Math.ceil(short / row.packG - 1e-9));
    const p = priceOf(row.ingredient, prices);
    Object.assign(was, { packs, packG: row.packG, g: was.g + row.g, short, recipes: [...new Set([...was.recipes, ...row.recipes])], cost: p ? p.price * packs : null, added: was.added || row.added });
  }
  l.buy.sort((a, b) => a.ingredient.aisle.localeCompare(b.ingredient.aisle) || a.ingredient.name.localeCompare(b.ingredient.name));
  l.total = l.buy.reduce((n, row) => n + (row.cost ?? 0), 0);
  l.absent = l.buy.filter((row) => row.cost == null).map((row) => row.ingredient.name);
  const aisles = new Map();
  for (const row of l.buy) if (row.cost != null) aisles.set(row.ingredient.aisle, (aisles.get(row.ingredient.aisle) || 0) + row.cost);
  l.byAisle = [...aisles].map(([aisle, cost]) => ({ aisle, cost })).sort((a, b) => b.cost - a.cost);
  return { ...l, plan, day: first?.day || null };
}

// ---------- Export to send to Claude: a readable summary of what you've set up, for restructuring the app's data.
// Pantry amounts are left out on purpose. Cookbook recipes go by name only (the book's text stays private).
export function exportForClaude(st, recipes, cat, today) {
  const day = (d) => WEEKDAYS[d];
  const meals = recipes.filter((r) => r.own || r.weekly || st.cook?.[r.id]?.days?.length).map((r) => {
    const plan = st.cook?.[r.id];
    const out = {
      id: r.id, name: r.name, mine: !!r.own, regular: !!r.weekly,
      servingsPerCook: st.adjust?.[r.id]?.servings || r.servings || 1,
      cookDays: (plan?.days || []).map(day), eatenOverDays: plan?.days?.length ? plan.over || 4 : null, oneServeADay: !!plan?.daily, mealTime: st.slots?.[r.id] || null,
      macrosPerServe: r.noMacros ? null : { kcal: r.kcal, protein: r.p, carbs: r.c, fat: r.f },
    };
    if (r.own) {
      out.servingsInRecipe = r.servings || 1;
      out.macrosTypedByYou = !!r.ownMacros;
      out.ingredients = r.items.map((it) => ({ item: cat.get(it.ing)?.name || it.label || it.name || it.text, id: it.ing || null, amount: it.q ?? null, unit: it.unit || null, ...(it.optional ? { optional: true } : {}) }));
      if (r.steps?.length) out.steps = r.steps;
    }
    return out;
  });
  const ids = new Set([...Object.keys(st.pantry || {}), ...Object.keys(st.prices || {}), ...Object.keys(st.stores || {}), ...(st.custom || []).map((x) => x.id), ...(st.extra || [])]);
  for (const r of recipes) if (r.own || r.weekly) for (const it of r.items) if (it.ing) ids.add(it.ing);
  const dropped = new Set(st.dropped || []);
  const items = [...ids].filter((id) => cat.has(id) && id !== 'water' && !dropped.has(id)).map((id) => {
    const ing = cat.get(id), e = st.pantry?.[id] || {}, p = st.prices?.[id];
    return {
      id, name: ing.name, section: ing.aisle, mine: !!ing.own, trackMacros: tracksMacros(ing),
      macrosPer100g: tracksMacros(ing) ? { kcal: ing.kcal, protein: ing.p, carbs: ing.c, fat: ing.f } : null,
      pieceG: ing.each || null, keepsDays: ing.keeps || null, openedKeepsDays: ing.opened || null, brand: e.note || p?.brand || null, description: e.desc || null,
      store: st.stores?.[id] || null, price: p ? { price: p.price, amount: p.amount, unit: p.unit } : null,
      keepAtLeastG: e.min || null, onShopList: (st.extra || []).includes(id),
    };
  }).sort((a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name));
  return {
    format: 'meals-export', appVersion: VERSION, exported: today,
    note: 'Pantry amounts are left out. Cookbook recipes are listed by name only.',
    settings: { weeklyShopDay: st.shopDay == null ? null : day(st.shopDay), freezeMeat: !!st.freezeMeat },
    meals, items,
  };
}

// ---------- Your saved setup (pack version 2), loaded with your code. Unlike a recipe file it is the source of truth
// for what it carries: its items, prices, stores, brands, meals, cooking plan and shop settings replace what the phone
// has for those. Pantry amounts, use-by dates and everything it doesn't mention stay as they are.
// data = { format: 'meals-pack', version: 2, ingredients: [{ id, name, aisle, kcal, p, c, f, each, noMacros }],
//   prices: { id: { price, amount, unit } }, stores: { id: name }, brands: { id: text }, descriptions: { id: text },
//   recipes: [...], plan: { cook: { id: { days, over } }, servings: { id: n }, shopDay, freezeMeat } }
export function applySetup(state, data, base) {
  const recipes = readPack(data);
  const incoming = (Array.isArray(data.ingredients) ? data.ingredients : []).filter((x) => x?.id && x.name).map((raw) => {
    const ing = makeIngredient(raw, raw.id);
    if (!raw.id.startsWith('own-')) {
      // Your edited copy of a built-in keeps the built-in's matching words and pack.
      const b = base.find((x) => x.id === raw.id);
      if (b) Object.assign(ing, { rx: b.rx, tsp: b.tsp, serving: b.serving, staple: b.staple, pack: b.pack, packLabel: b.packLabel });
    }
    return ing;
  });
  const ids = new Set(incoming.map((x) => x.id));
  // Items the setup says to remove: gone from the phone the same way Delete item removes them.
  const gone = new Set((Array.isArray(data.drop) ? data.drop : []).filter((id) => typeof id === 'string' && !ids.has(id)));
  const custom = [...incoming, ...(state.custom || []).filter((x) => !ids.has(x.id) && !gone.has(x.id))];
  const cat = indexCatalogue(withOwn(custom, base));
  const known = (id) => cat.has(id);
  const prices = { ...state.prices };
  for (const [id, p] of Object.entries(data.prices || {})) if (known(id) && p?.price >= 0 && p.amount > 0) prices[id] = { price: p.price, amount: p.amount, unit: p.unit || 'g', at: Date.now() };
  const stores = { ...state.stores };
  for (const [id, name] of Object.entries(data.stores || {})) { const s = cleanStore(name); if (known(id) && s) stores[id] = s; }
  const pantry = { ...state.pantry };
  for (const [id, note] of Object.entries(data.brands || {})) if (known(id) && note) pantry[id] = { g: 0, ...pantry[id], note: String(note) };
  for (const [id, desc] of Object.entries(data.descriptions || {})) if (known(id) && desc) pantry[id] = { g: 0, ...pantry[id], desc: String(desc) };
  const plan = data.plan || {};
  const mealIds = new Set(recipes.map((r) => r.id));
  const cook = { ...state.cook };
  for (const id of mealIds) delete cook[id];
  for (const [id, c] of Object.entries(plan.cook || {})) if (mealIds.has(id) && Array.isArray(c?.days)) cook[id] = { days: c.days.filter((d) => d >= 0 && d <= 6), over: Math.max(1, Math.round(c.over || 4)), ...(c.daily ? { daily: true } : {}) };
  const adjust = { ...state.adjust };
  for (const [id, n] of Object.entries(plan.servings || {})) if (mealIds.has(id) && n > 0) adjust[id] = { ...adjust[id], servings: n };
  const touched = new Set([...ids, ...Object.keys(data.prices || {}), ...Object.keys(data.stores || {})]);
  for (const o of [prices, stores, pantry]) for (const id of gone) delete o[id];
  return {
    custom, prices, stores, pantry, cook, adjust, recipes,
    ...(gone.size ? { extra: (state.extra || []).filter((id) => !gone.has(id)), ticked: (state.ticked || []).filter((id) => !gone.has(id)) } : {}),
    shopDay: plan.shopDay >= 0 && plan.shopDay <= 6 ? plan.shopDay : state.shopDay,
    freezeMeat: typeof plan.freezeMeat === 'boolean' ? plan.freezeMeat : state.freezeMeat,
    slots: (() => { const out = { ...(state.slots || {}) }; for (const id of mealIds) delete out[id]; for (const [id, v] of Object.entries(plan.slots || {})) if (mealIds.has(id) && SLOTS.includes(v)) out[id] = v; return out; })(),
    dropped: [...new Set([...(state.dropped || []).filter((id) => !touched.has(id)), ...gone])],
  };
}

// ---------- The week's macros: what you've eaten Monday to today, and what your cooking plan gives in a whole week.
export function weekEaten(log, today) {
  const from = weekStart(today);
  const days = Array.from({ length: daysBetween(from, today) + 1 }, (_, i) => dayEaten(log, addDays(from, i)));
  const sum = { kcal: 0, p: 0, c: 0, f: 0 };
  for (const d of days) for (const k of MACROS) sum[k] += d[k];
  return { ...sum, from, days: days.length, logged: days.filter((d) => d.count).length };
}
// What the food logged from Monday to today cost, at your current prices: a meal is its cost a serve × serves
// (less anything it was made without), other food its share of the pack. Things with no price are named, not counted.
// A month of the plan is a week × 365 / 12 / 7 (about 4.35 weeks).
export const WEEKS_A_MONTH = 365 / 12 / 7;
export const monthStart = (today) => `${today.slice(0, 7)}-01`;
export function weekEatenCost(log, today, recipes, adjust, cat, prices, from = weekStart(today)) {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  let total = 0;
  const unpriced = new Set();
  for (const x of log) {
    if (x.type || x.day < from || x.day > today) continue;
    if (x.food) {
      const ing = cat.get(x.food), p = ing ? priceOf(ing, prices) : null;
      if (p && x.g > 0) total += (x.g / p.g) * p.price;
      else if (ing) unpriced.add(ing.name);
      continue;
    }
    const r = byId.get(x.meal);
    if (!r) { if (x.name) unpriced.add(x.name); continue; }
    const sc = serveCosts(viewRecipe(r, adjust?.[r.id] || {}, cat, prices));
    const skip = new Set(x.without || []);
    total += sc.rows.filter((row) => !skip.has(row.label)).reduce((n, row) => n + row.cost, 0) * (x.serves || 1);
    for (const n of sc.unpriced) if (!skip.has(n.toLowerCase())) unpriced.add(n);
  }
  return { total, unpriced: [...unpriced] };
}
// Every planned cook in a week: serves × macros a serve. Meals without macros are named, not counted as zero.
export function plannedWeek(recipes, adjust, cook, cat) {
  const sum = { kcal: 0, p: 0, c: 0, f: 0, serves: 0, missing: [] };
  for (const r of planned(recipes, cook)) {
    const serves = servesAWeek(r, cook[r.id], adjust?.[r.id]);
    if (r.noMacros) { sum.missing.push(r.name); continue; }
    const { per } = viewRecipe(r, adjust?.[r.id] || {}, cat);
    for (const k of MACROS) sum[k] += per[k] * serves;
    sum.serves += serves;
  }
  return sum;
}

// What a usual week of your cooking plan costs: each planned meal's serves a week × its cost a serve
// (a share of each pack, so jars and spices count only what you use). Dearest meal first.
export function weekCost(recipes, adjust, cook, cat, prices) {
  const meals = [];
  for (const r of planned(recipes, cook)) {
    const serves = servesAWeek(r, cook[r.id], adjust?.[r.id]);
    const sc = serveCosts(viewRecipe(r, adjust?.[r.id] || {}, cat, prices));
    meals.push({ id: r.id, name: r.name, serves, perServe: sc.total, cost: sc.total * serves, unpriced: sc.unpriced });
  }
  meals.sort((x, y) => y.cost - x.cost);
  return { total: meals.reduce((n, m) => n + m.cost, 0), meals, unpriced: [...new Set(meals.flatMap((m) => m.unpriced))] };
}

// ---------- Bulk buys and the freezer. Things worth freezing: meat and bread.
export const FREEZABLE = new Set(['Meat & seafood', 'Bakery & wraps']);
// Putting a shop's worth in the pantry: frozen goes in at the frozen keep time and is marked as frozen.
// Fresh added to frozen keeps the fresh (earlier) date to watch, and the entry is no longer all frozen.
export function putAway(pantry, ing, g, today, frozen = false) {
  const was = pantry[ing.id];
  const next = addToPantry(pantry, ing, g, today, frozen ? addDays(today, SHELF_DAYS.Frozen) : undefined);
  const allFrozen = frozen && (!was || !(was.g > 0) || was.frozen);
  const e = { ...next[ing.id] };
  if (allFrozen) e.frozen = true; else delete e.frozen;
  return { ...next, [ing.id]: e };
}
// Thawing: it's fresh again, with its usual keep time from today. Freezing: good for the frozen keep time.
export function setFrozen(pantry, ing, frozen, today) {
  const e = { ...(pantry[ing.id] || { g: 0 }) };
  if (frozen) Object.assign(e, { frozen: true, useBy: addDays(today, SHELF_DAYS.Frozen) });
  else { delete e.frozen; e.useBy = addDays(today, Math.min(keepsFor(ing), SHELF_DAYS[ing.aisle] ?? 7)); }
  return { ...pantry, [ing.id]: e };
}

// ---------- Opened packs. keeps = how long it keeps sealed; opened = how long once opened (e.g. a jar of pesto).
// After using some, a part-used pack is open: its use-by becomes no later than today + opened days.
// Whole packs left over (bulk jars still sealed) don't count as opened.
export function markOpened(pantry, took, cat, prices, today) {
  let next = pantry;
  for (const id of Object.keys(took || {})) {
    const ing = cat.get(id), e = next[id];
    if (!ing?.opened || !e || !(e.g > 0) || !(took[id] > 0)) continue;
    const packG = priceOf(ing, prices)?.g || ing.pack || 0;
    const part = packG > 0 ? e.g % packG : e.g;
    if (part < 0.5 || packG - part < 0.5) {
      // Only whole packs left: the open one is finished, what's left is sealed.
      if (e.opened) { const { opened, ...rest } = e; next = { ...next, [id]: { ...rest, useBy: addDays(today, keepsFor(ing)) } }; }
      continue;
    }
    const by = addDays(today, ing.opened);
    if (!e.useBy || by < e.useBy) next = { ...next, [id]: { ...e, useBy: by, opened: true } };
  }
  return next;
}

// ---------- Training: walk/run from scratch to a marathon, plus bodyweight strength.
// The plan is a sequence, not a calendar: work days change every week, so the next session waits until it's done.
// Three runs a week with a day off between them. Only the long run grows much; every 4th week is lighter.
const R5 = (n) => Math.round(n / 5) * 5;
const walk = (min) => ({ do: 'walk', s: min * 60 });
const jog = (min, label) => ({ do: 'run', s: Math.round(min * 60), ...(label ? { label } : {}) });
const quick = (sec) => ({ do: 'quick', s: sec });
const intervals = (n, run, rest, last) => Array.from({ length: n }, (_, i) => [jog(run), ...(i < n - 1 || last ? [walk(rest)] : [])]).flat();
// Stage 1: run/walk to 30 minutes nonstop. Each row is one week, done three times.
const WALK_TO_RUN = [
  ['Run 1 min, walk 1½ min, 8 times', intervals(8, 1, 1.5)],
  ['Run 1½ min, walk 2 min, 6 times', intervals(6, 1.5, 2)],
  ['Run 2 min, walk 2 min, 5 times', intervals(5, 2, 2)],
  ['Run 3 min, walk 2 min, 4 times', intervals(4, 3, 2)],
  ['Run 5 min, walk 2 min, 3 times', intervals(3, 5, 2)],
  ['Run 6 min, walk 2 min, 3 times', intervals(3, 6, 2)],
  ['Run 10 min, walk 2 min, twice', intervals(2, 10, 2)],
  ['Run 15 min, walk 2 min, then 10 min', [jog(15), walk(2), jog(10)]],
  ['Run 20 min nonstop', [jog(20)]],
  ['Run 25 min nonstop', [jog(25)]],
];
// Stages 2–4: long run minutes, week by week. Lighter weeks are the dips; the last weeks taper before the big day.
export const RUN_STAGES = [
  { key: 'start', name: 'Walk to run', goal: '30 minutes nonstop, about 5 km' },
  { key: '10k', name: '5K to 10K', goal: '10 km', long: [35, 40, 45, 35, 50, 55, 60, 45, 65, 70] },
  { key: 'half', name: 'Half marathon', goal: '21.1 km', long: [65, 75, 80, 60, 85, 90, 95, 70, 100, 105, 110, 80, 115, 120, 90, 60] },
  { key: 'full', name: 'Marathon', goal: '42.2 km', long: [105, 115, 120, 90, 130, 140, 150, 110, 155, 165, 120, 170, 180, 130, 180, 120, 90, 60] },
];
const WARM = walk(5), COOL = walk(5);
function buildRunPlan() {
  const out = [];
  const add = (stage, week, n, s) => out.push({ i: out.length, stage, week, n, ...s, mins: Math.round([WARM, ...s.steps, COOL].reduce((t, x) => t + x.s, 0) / 60), cont: Math.max(...s.steps.filter((x) => x.do !== 'walk').map((x) => x.s / 60)) });
  WALK_TO_RUN.forEach(([title, steps], w) => { for (let n = 1; n <= 3; n++) add(0, w + 1, n, { kind: 'intervals', title, steps }); });
  // The last session of stage 1 is the 30-minute run.
  out.pop(); add(0, WALK_TO_RUN.length, 3, { kind: 'test', title: 'Run 30 min nonstop', steps: [jog(30)], big: '30 minutes nonstop' });
  RUN_STAGES.slice(1).forEach((stage, k) => {
    const s = k + 1;
    stage.long.forEach((long, w) => {
      const final = w === stage.long.length - 1;
      const easy = Math.max(25, Math.min(50, R5(long * 0.4 + 10)));
      const taper = w >= stage.long.length - 2 && s > 1;
      add(s, w + 1, 1, { kind: 'easy', title: `Easy run, ${easy} min`, steps: [jog(easy)] });
      const fun = taper ? Math.min(easy, 30) : easy;
      add(s, w + 1, 2, { kind: 'fun', title: `Easy ${fun} min with 6 quick bursts`, steps: [jog(10), ...Array.from({ length: 6 }, () => [quick(30), jog(1.5)]).flat(), ...(fun - 22 > 0 ? [jog(fun - 22)] : [])] });
      if (final) add(s, w + 1, 3, { kind: 'test', title: s === 1 ? 'Run 10 km' : s === 2 ? 'Half marathon: 21.1 km' : 'Marathon: 42.2 km', steps: [jog(s === 1 ? 70 : s === 2 ? 150 : 300, stage.goal)], big: stage.goal });
      else add(s, w + 1, 3, { kind: 'long', title: `Long run, ${long} min`, steps: [jog(long)] });
    });
  });
  return out;
}
export const RUN_PLAN = buildRunPlan();
// Where each start level begins: from scratch, can jog 10 min, 20 min, 30 min.
export const RUN_STARTS = [
  { at: 0, name: 'From scratch', sub: 'Walking is fine. Running feels hard.' },
  { at: 12, name: 'I can jog about 5 minutes', sub: 'Starts at 5-minute runs with walks between.' },
  { at: 24, name: 'I can jog about 20 minutes', sub: 'Starts at 20 minutes nonstop.' },
  { at: 30, name: 'I can jog 30 minutes', sub: 'Starts the 5K to 10K stage.' },
];
export const blankRun = () => ({ start: null, at: 0, log: [], live: null });
const runs = (log) => (log || []).filter((x) => x.type === 'run');
export const stageEnd = (s) => RUN_PLAN.filter((x) => x.stage === s).at(-1).i;
// One run session's steps, with warm-up and cool-down walks.
export const runSteps = (sess) => [{ ...WARM, label: 'Warm-up walk' }, ...sess.steps, { ...COOL, label: 'Cool-down walk' }];
// Where a live timer is, from saved times only, so it's right after the phone was locked.
export function timerAt(steps, elapsed) {
  let t = 0;
  for (let k = 0; k < steps.length; k++) {
    if (elapsed < t + steps[k].s) return { k, left: t + steps[k].s - elapsed, done: false };
    t += steps[k].s;
  }
  return { k: steps.length - 1, left: 0, done: true };
}
export const liveElapsed = (live, now) => (!live ? 0 : ((live.paused ?? now) - live.started - (live.pauses || 0)) / 1000);

// What today is for. Runs need a day between them, at most 3 in any 7 days, and two clear days after pain.
export function runToday(run, today) {
  const log = runs(run.log);
  const lastDay = log.length ? log.reduce((m, x) => (x.day > m ? x.day : m), log[0].day) : null;
  const since = lastDay ? daysBetween(lastDay, today) : null;
  const week = log.filter((x) => { const d = daysBetween(x.day, today); return d >= 1 && d <= 6; }).length;
  const hurt = log.filter((x) => x.feel === 'pain').map((x) => x.day).sort().at(-1);
  const strength = (run.log || []).filter((x) => x.type === 'str');
  const strDays = strength.map((x) => x.day);
  const strWeek = strength.filter((x) => { const d = daysBetween(x.day, today); return d >= 0 && d <= 6; }).length;
  const ranToday = since === 0;
  let what = 'run', why = '';
  if (run.at >= RUN_PLAN.length) { what = 'finished'; }
  else if (ranToday) { what = 'done'; }
  else if (hurt && daysBetween(hurt, today) <= 2) { what = 'hurt'; why = 'Something hurt on your last run. Rest for two days, then try that run again.'; }
  else if (since === 1) { what = 'rest'; why = 'You ran yesterday. A day off between runs is when your legs get stronger.'; }
  else if (week >= 3) { what = 'rest'; why = 'Three runs done in the last week. Rest or do strength today.'; }
  const strNow = !strDays.includes(today) && strWeek < 2 && what !== 'hurt';
  const runsWeek = log.filter((x) => { const d = daysBetween(x.day, today); return d >= 0 && d <= 6; }).length;
  return { what, why, since, runsWeek, strWeek, strNow, back: stepBack(run, since) };
}
// After a long break, the plan suggests going back a little rather than picking up where it stopped.
export function stepBack(run, since) {
  if (since == null || since < 14 || run.at === 0) return null;
  const weeks = since >= 56 ? 4 : since >= 28 ? 2 : 1;
  const to = Math.max(0, run.at - weeks * 3);
  return to < run.at ? { weeks, to, gap: since } : null;
}
// Logging a run moves the plan on, unless it was hard or something hurt: then the same run comes up again.
export function logRun(run, { day, id, feel, mins, km, tags }) {
  const sess = RUN_PLAN[Math.min(run.at, RUN_PLAN.length - 1)];
  const entry = { type: 'run', id, day, at: sess.i, title: sess.title, feel, mins: mins ?? sess.mins, ...(km > 0 ? { km } : {}), ...(tags?.length ? { tags } : {}) };
  const moveOn = feel === 'easy' || feel === 'good';
  return { ...run, at: moveOn ? Math.min(RUN_PLAN.length, run.at + 1) : run.at, log: [...(run.log || []), entry], live: null };
}
export function undoRunLog(run, id) {
  const e = (run.log || []).find((x) => x.id === id);
  if (!e) return run;
  const log = run.log.filter((x) => x.id !== id);
  // Undoing the newest run that moved the plan on puts the plan back on that session.
  const newest = runs(run.log).at(-1)?.id === id;
  return { ...run, log, at: newest && e.type === 'run' ? e.at : run.at };
}
// Bodyweight strength, no gear. Three levels; it gets harder as the running does.
export const STRENGTH = [
  { name: 'Squats', how: 'Feet shoulder-width, sit back like onto a chair, knees over toes, stand tall.', r: ['10', '15', '20'] },
  { name: 'Glute bridges', how: 'Lie on your back, knees bent, push through your heels and lift your hips. Pause at the top.', r: ['12', '15', '10 each leg, one-legged'] },
  { name: 'Reverse lunges', how: 'Step back, lower the back knee towards the floor, push back up through the front heel.', r: ['6 each leg', '8 each leg', '12 each leg'] },
  { name: 'Calf raises', how: 'On a step edge if you have one. Up slowly on your toes, down slowly. Protects shins and Achilles.', r: ['15', '20', '15 each leg, one-legged'] },
  { name: 'Push-ups', how: 'Hands on a bench, bed or wall to start. Body in one straight line.', r: ['8, hands on a bench', '10, hands on a bench', '10 on the floor'] },
  { name: 'Plank', how: 'On your forearms, body straight, squeeze your belly and bum.', r: ['20 sec', '30 sec', '45 sec'] },
  { name: 'Side plank', how: 'On one forearm, hips up in a straight line. Knees down makes it easier.', r: ['15 sec each side', '25 sec each side', '35 sec each side'] },
  { name: 'Single-leg balance', how: 'Stand on one foot. Harder: eyes closed. Builds steady ankles for running.', r: ['30 sec each leg', '45 sec each leg', '45 sec each leg, eyes closed'] },
];
export const strengthLevel = (at) => (RUN_PLAN[Math.min(at, RUN_PLAN.length - 1)].stage === 0 ? 0 : RUN_PLAN[Math.min(at, RUN_PLAN.length - 1)].stage === 1 ? 1 : 2);
export const strengthRounds = (level) => [2, 2, 3][level];

// When each finish line is likely, at the pace the person is really keeping (2–3 runs a week).
export function runForecast(run, today) {
  const done = runs(run.log).filter((x) => { const d = daysBetween(x.day, today); return d >= 0 && d < 28; }).length;
  const started = run.start ? daysBetween(run.start, today) : 0;
  const perWeek = started < 21 ? 3 : Math.max(2, Math.min(3, done / Math.min(4, started / 7)));
  return RUN_STAGES.map((st, s) => {
    const end = stageEnd(s), left = end - run.at + 1;
    return { ...st, s, left: Math.max(0, left), done: run.at > end, day: left > 0 ? addDays(today, Math.ceil((left / perWeek) * 7)) : null };
  }).map((x) => ({ ...x, perWeek }));
}
// Milestones: longest nonstop run, finish lines, how many runs, and the fun ones from tags.
export function runBadges(run) {
  const log = runs(run.log), good = log.filter((x) => x.feel !== 'pain');
  const cont = good.reduce((m, x) => Math.max(m, RUN_PLAN[x.at]?.cont || 0), 0);
  const passed = (s) => good.some((x) => x.at === stageEnd(s));
  const tag = (t) => log.filter((x) => x.tags?.includes(t)).length;
  const strength = (run.log || []).filter((x) => x.type === 'str').length;
  const km = log.reduce((n, x) => n + (x.km || 0), 0);
  const list = [
    ['First run', '👟', log.length >= 1], ['5 min nonstop', '⏱️', cont >= 5], ['10 min nonstop', '🔥', cont >= 10], ['20 min nonstop', '💪', cont >= 20],
    ['30 min nonstop', '🎉', passed(0)], ['1 hour running', '⌛', cont >= 60], ['10 km', '🏅', passed(1)], ['90 minutes', '🌄', cont >= 90],
    ['Half marathon', '🥈', passed(2)], ['2 hours', '🧭', cont >= 120], ['3 hours', '🦾', cont >= 180], ['Marathon', '🏆', passed(3)],
    ['10 runs', '🔟', log.length >= 10], ['25 runs', '⭐', log.length >= 25], ['50 runs', '🌟', log.length >= 50], ['100 runs', '💯', log.length >= 100],
    ['10 strength sessions', '🏋️', strength >= 10], ['New route ×5', '🗺️', tag('route') >= 5], ['First parkrun', '🌳', tag('parkrun') >= 1], ['Ran with a friend', '🤝', tag('friend') >= 1],
    ['100 km logged', '🛣️', km >= 100],
  ];
  return list.map(([name, icon, got]) => ({ name, icon, got }));
}
// Something different for each day, so it doesn't get stale.
export const RUN_IDEAS = [
  'Try a route you have never run. Getting a bit lost is half the fun.',
  'parkrun is a free, timed 5 km every Saturday morning, in parks all over Australia. Walking is allowed. Register once online and print your barcode.',
  'Make a playlist where the chorus is your cue to speed up a little.',
  'Run to somewhere you like: a beach, a lookout, a café you walk home from.',
  'Lamppost game: on your bursts, run quicker to the next lamppost, then easy for two.',
  'Run the same loop once a month and see how much easier it feels.',
  'Ask a friend to walk-run with you. Talking the whole way is the right pace.',
  'Head out at sunrise or sunset once this week. Cooler, quieter, prettier.',
  'Pick a podcast episode the length of your run and only listen to it while running.',
  'Explore a park trail or grass oval. Softer ground is kinder to your legs.',
];
export const runIdea = (today) => RUN_IDEAS[Math.abs(daysBetween('2026-01-01', today)) % RUN_IDEAS.length];
