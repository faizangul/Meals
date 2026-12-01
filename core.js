// Meals: all the sums and decisions, with no screen code, so they can be tested.
export const STORES = [
  { id: 'aldi', name: 'ALDI' },
  { id: 'coles', name: 'Coles' },
  { id: 'woolies', name: 'Woolies' },
];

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

// Current price for one store: the person's own price wins over the estimate.
export function priceOf(ing, store, overrides = {}) {
  const own = overrides[ing.id]?.[store];
  if (own && own.price != null) return { price: own.price, own: true, at: own.at };
  const est = ing.prices?.[store];
  return est == null ? null : { price: est, own: false, at: null };
}

// Everything the recipe screen shows, given the portion changes.
// adj = { servings, perServe: { itemIndex: gramsPerServe } }
export function viewRecipe(recipe, adj = {}, cat, overrides = {}) {
  const base = recipe.servings || 1;
  const servings = Math.max(0.5, adj.servings || base);
  const per = { kcal: recipe.kcal, p: recipe.p, c: recipe.c, f: recipe.f };
  const cost = Object.fromEntries(STORES.map((s) => [s.id, 0]));
  const missing = Object.fromEntries(STORES.map((s) => [s.id, []]));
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
    // What the amount used costs at each store, as a share of the pack.
    const offers = ing && it.q != null ? STORES.map((s) => {
      const p = priceOf(ing, s.id, overrides);
      return { id: s.id, name: s.name, pack: p?.price ?? null, own: !!p?.own, perServe: p ? (g1 / ing.pack) * p.price : null, total: p ? (totalG / ing.pack) * p.price : null };
    }) : null;
    if (ing && totalG > 0 && !it.optional) {
      for (const s of STORES) {
        const p = priceOf(ing, s.id, overrides);
        if (p) cost[s.id] += (totalG / ing.pack) * p.price;
        else missing[s.id].push(ing.name);
      }
    }
    return { ...it, idx, ingredient: ing, offers, baseG, perG: g1, totalG, qty: q, changed: Math.abs(g1 - baseG) > 0.05 };
  });
  for (const k of MACROS) per[k] = Math.max(0, per[k]);
  const stores = STORES.map((s) => ({ ...s, total: cost[s.id], perServe: cost[s.id] / servings, missing: missing[s.id] }));
  const complete = stores.filter((s) => !s.missing.length);
  const pool = complete.length ? complete : stores;
  const best = pool.reduce((a, b) => (b.total < a.total ? b : a));
  return { recipe, servings, items, per, stores, best };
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
    const cheap = Math.max(0, 1 - view.best.perServe / 9);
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
    const packs = Math.max(1, Math.ceil(short / ing.pack - 1e-9));
    const offers = STORES.map((s) => {
      const p = priceOf(ing, s.id, overrides);
      return { store: s.id, name: s.name, price: p?.price ?? null, own: !!p?.own, cost: p ? p.price * packs : null };
    });
    const row = { ...line, recipes: [...line.recipes], packs, offers, best: bestOffer(offers), atHome, short, low: low.has(ing.id) };
    if (offers.every((o) => o.cost === 0)) continue; // tap water and the like
    if (short <= 0) owned.push(row);
    else buy.push(row);
  }
  buy.sort((a, b) => a.ingredient.aisle.localeCompare(b.ingredient.aisle) || a.ingredient.name.localeCompare(b.ingredient.name));
  const totals = STORES.map((s) => {
    let sum = 0;
    const absent = [];
    for (const row of buy) {
      const o = row.offers.find((x) => x.store === s.id);
      if (o.cost == null) absent.push(row.ingredient.name);
      else sum += o.cost;
    }
    return { ...s, total: sum, absent };
  });
  const mix = buy.reduce((n, row) => n + (row.best?.cost ?? 0), 0);
  return { buy, owned, totals, mix, toTaste: [...toTaste].map((id) => cat.get(id)) };
}
const bestOffer = (offers) => offers.filter((o) => o.cost != null).reduce((a, b) => (!a || b.cost < a.cost ? b : a), null);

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
// Small ingredient costs: a pinch of salt shouldn't read as $0.00.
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

// Opens each store's own search, where the real shelf price is shown.
export function storeLink(store, query) {
  const q = encodeURIComponent(query.trim());
  return {
    aldi: `https://www.aldi.com.au/results?q=${q}`,
    coles: `https://www.coles.com.au/search/products?q=${q}`,
    woolies: `https://www.woolworths.com.au/shop/search/products?searchTerm=${q}`,
  }[store];
}

// ---------- Pantry
// Dates are local calendar days as 'YYYY-MM-DD', so a use-by never drifts a day with time zones.
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const parts = (key) => { const m = DATE.exec(key || ''); return m ? [+m[1], +m[2] - 1, +m[3]] : null; };
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function addDays(key, n) { const p = parts(key); return dayKey(new Date(p[0], p[1], p[2] + n)); }
export function daysBetween(from, to) { const a = parts(from), b = parts(to); return a && b ? Math.round((Date.UTC(...b) - Date.UTC(...a)) / DAY) : null; }

// Rough fridge or cupboard life once bought, by aisle. Shown as estimates the person can change.
export const SHELF_DAYS = { 'Fruit & veg': 5, 'Meat & seafood': 3, 'Dairy & eggs': 7, 'Bakery & wraps': 5, Frozen: 90, Pantry: 180, 'Sauces & spreads': 120, 'Spices & baking': 270 };
export const PERISHABLE = new Set(['Fruit & veg', 'Meat & seafood', 'Dairy & eggs', 'Bakery & wraps']);
export const defaultUseBy = (ing, today) => addDays(today, SHELF_DAYS[ing?.aisle] ?? 7);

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

// Staples below the amount the person wants to keep in.
export function lowStock(pantry, cat) {
  const out = [];
  for (const [id, entry] of Object.entries(pantry || {})) {
    const ingredient = cat.get(id);
    if (!ingredient || !(entry.min > 0) || entry.g == null || entry.g >= entry.min) continue;
    out.push({ id, ingredient, entry, short: entry.min - entry.g });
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

// Takes what a cooked recipe used out of the pantry.
export function useFromPantry(pantry, view) {
  const next = { ...pantry };
  const used = [];
  for (const it of view.items) {
    const id = it.ingredient?.id;
    const entry = id && next[id];
    if (!entry || it.optional || !(it.totalG > 0) || entry.g == null) continue;
    const g = Math.max(0, entry.g - it.totalG);
    used.push(id);
    if (g === 0 && !(entry.min > 0)) delete next[id];
    else next[id] = { ...entry, g };
  }
  return { pantry: next, used };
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
  return recipes.filter((r) => mealType(r) === 'meal' && !r.tags?.some((t) => banned.has(t)) && lastCooked(history[r.id]?.log)?.stars !== 1);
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
