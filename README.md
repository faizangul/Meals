# Meals

A phone-first web app for deciding what to cook: suggestions that learn from your ratings, portions you can resize with live macros, and costs worked out from prices you type in.

- **Two modes.** Macro focus suggests meals that fit your targets and can resize portions to match. Casual goes on what you like, cost and time.
- **Ratings set the rhythm.** 5★ comes back about weekly, 4★ fortnightly, 3★ monthly, 2★ every couple of months, 1★ never.
- **Prices are yours.** The app ships with none, no store links and no store comparison. Add an item with what you paid and how much you got (g, kg, ml, L or pieces), e.g. $8 for 500 g. Recipes cost the share they use, and the shopping list buys whole packs of your size. A recipe shows a cost once all its ingredients are priced.
- **Pantry.** Keep track of what's at home with use-by dates (estimated per aisle, editable) and a minimum level for staples. The shopping list only buys what you're short of, staples below their minimum are added by themselves, ticked items go into the pantry in one tap, and cooking a meal takes what it used back out.
- **Your week and its macros.** Put every-week meals on each day; Today shows the day's macros and Plan shows every day and the average, against your targets once you set them. Meals without macros are flagged, not counted as zero.
- **Suggestions are optional.** Off by default; turn them on in You to get meal ideas, ratings and the 3-week rotation.
- **Every-week meals.** Mark a recipe as made every week and Today, Pantry and Shop tell you when there isn't enough left for the next batch. Food eaten outside a recipe can be taken off in Pantry.
- **Use it before it goes off.** Things expiring within 3 days show on Today, and meals that use them move up the suggestions.
- **3-week rotation.** Plan tab builds weeks A, B and C with no meal repeated across them, favouring meals in the same week that share fresh ingredients. Swap any meal, then add the week to your plan.
- **Your own ingredients.** Add anything the built-in list lacks (You → My ingredients, or just type a new name in Prices or Pantry), with a section, optional piece weight and optional macros per 100 g. They work like built-in ones in prices, pantry, shopping and hand-added recipes.
- **Start from scratch.** You → Erase all recipes (keeps targets, prices and pantry), or erase everything.
- **Everything stays on the device.** No accounts, no server.

This repo holds no recipes. Recipes load from a file you import in the app (`format: "meals-pack"`, which can also carry `ingredients`, `prices` and `stock`; these only fill gaps), so anything you have bought stays private to you.

Run locally: `python3 -m http.server` then open http://localhost:8000. Tests: `npm test`.
