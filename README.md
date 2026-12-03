# Meals

A phone-first web app for deciding what to cook: suggestions that learn from your ratings, portions you can resize with live macros, and costs worked out from prices you type in.

- **Two modes.** Macro focus suggests meals that fit your targets and can resize portions to match. Casual goes on what you like, cost and time.
- **Ratings set the rhythm.** 5★ comes back about weekly, 4★ fortnightly, 3★ monthly, 2★ every couple of months, 1★ never.
- **Prices are yours.** The app ships with none, no store links and no store comparison. Add an item with what you paid and how much you got (g, kg, ml, L or pieces), e.g. $8 for 500 g. Recipes cost the share they use, and the shopping list buys whole packs of your size. A recipe shows a cost once all its ingredients are priced.
- **Five screens, one job each.** Today (what you've eaten, cooking), Meals (your week and all meals), Pantry (what's left), Shop (what to buy), Settings.
- **Log what you eat.** Tick planned meals on Today, or add something else from your meals, your pantry or typed macros. Today counts what was eaten, against your targets or the day's plan. Earlier days can be filled in too.
- **Log what you cook.** Enter the serves and the amounts you really used. The pantry goes down, the macros per serve follow the real amounts, and the cooked serves are counted down as you eat them. Everything can be corrected or undone; a pantry count made since is never disturbed.
- **Pantry.** What's at home with use-by dates (estimated per aisle, editable) and a minimum level for staples. "Update what's left" lists every amount on one page. The shopping list only buys what you're short of, and ticked items go into the pantry in one tap.
- **Your week.** Put meals on days, from the week or from the recipe. Being on a day is what makes a meal repeat and be bought for; batches are bought whole, meals made one serve at a time are bought per day. Meals without macros are flagged, not counted as zero.
- **Suggestions are optional.** Off by default; turn them on in Settings to add Ideas, ratings and the 3-week rotation to Meals.
- **Use it before it goes off.** Things expiring within 3 days show on Today, and meals that use them move up the ideas.
- **3-week rotation.** Builds weeks A, B and C with no meal repeated across them, favouring meals in the same week that share fresh ingredients. Swap any meal, then add the week to your shopping list.
- **Your own ingredients.** Add anything the built-in list lacks (Settings → My ingredients, or just type a new name in Prices or Pantry), with a section, optional piece weight and optional macros per 100 g. They work like built-in ones in prices, pantry, shopping and hand-added recipes.
- **Start from scratch.** Settings → Erase recipes (keeps targets, prices and pantry), or erase everything.
- **Everything stays on the device.** No accounts, no server.

This repo holds no recipes. Recipes load from a file you import in the app (`format: "meals-pack"`, which can also carry `ingredients`, `prices` and `stock`; these only fill gaps), so anything you have bought stays private to you.

Run locally: `python3 -m http.server` then open http://localhost:8000. Tests: `npm test`.
