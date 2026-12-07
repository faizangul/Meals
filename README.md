# Meals

A phone-first web app for knowing what's in your pantry, what you can cook from it, your macros and what the next shop costs.

- **Four screens.** Today (macros), Cook (what you can make), Pantry, Shop. Settings is the icon at the top right.
- **Today.** A calorie ring and protein/carbs/fat bars against your targets, where the day's calories come from, and a 7-day chart. Cooked meals with serves left are one tap to log.
- **Cook.** Every meal says whether the pantry covers it ("You can make this", "Enough for 2 of 5 serves", or "Missing spinach"). Salt, oil spray, spices and optional lines are ignored. Each meal shows its macros and where its calories come from.
- **Your own meals.** Cook → + New meal: pick ingredients from your list with amounts (g, ml, pieces, tbsp, tsp, cups). Macros per serve are worked out as you type, or type the numbers from a label. Your own meals can be edited or deleted. Anything new you type becomes a pantry item, and saving a meal asks how much of each ingredient is at home.
- **Made it differently.** When you cook or eat a meal, anything not in the pantry starts unticked, and you can untick more. Macros change by exactly what was left out, and the log says "Made without …". Meals that make several serves are cooked once, and each serve after that is one tap.
- **One list of items.** The pantry is the one list: anything you price, give a store, add to Shop or use in your own or regular meals is in it (as “None” when you don't have it). New names are accepted anywhere, so nothing is typed twice.
- **Pantry.** Amounts, use-by dates and an optional "keep at least". Tap an item to take some off: "I ate it" logs its macros, "Threw it out" counts as waste (with its cost when priced). Each item has an “About this item” section: name, brand, description, section and macros per 100 g (built-in items too). Meals you built from ingredients follow when you change an item's macros.
- **Shop.** The next trip: what your regular meals need beyond what's in the pantry, plus anything below its minimum, plus what you add. The total is at the top, with cost by section. Tick items and put them in the pantry in one tap.
- **Where to find things.** Give any item a usual store (tap “+ Where to buy” on Shop, or in the item's details). Shop then lists by store, each with its own subtotal, in section order; “By section” is one tap away. It's a label for planning the trip, not a price comparison.
- **Prices are yours.** The app ships with none. Add what you paid and how much you got (Settings → Prices, or "Add price" on Shop).
- **Everything stays on the device.** No accounts, no server.

This repo holds no recipes. Recipes load from a file you import in the app (`format: "meals-pack"`, which can also carry `ingredients`, `prices` and `stock`; these only fill gaps), so anything you have bought stays private to you.

Run locally: `python3 -m http.server` then open http://localhost:8000. Tests: `npm test`.
