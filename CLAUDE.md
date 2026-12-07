# Meals: instructions for Claude Code

The owner is not a full-time developer. Keep explanations short and plain. Say what a command does before installing or deleting anything.

- **Never commit recipe content.** The cookbook is paid and its author asks that its contents aren't shared. Recipes live in `private/` (ignored) and reach the app through Import. No book text, photos or pack files in git, tests or commit messages.
- One exception: `data/mine.json` is the owner's own weekly meals, brands and prices (never cookbook recipes), encrypted. Edit `private/my-weekly-meals.json`, then run `node tools/lock_mine.mjs`. The code is in `private/mine-code.txt`; never commit it or the unencrypted file.
- From an "Export for Claude" file: copy it into `private/`, fix anything there, run `node tools/from_export.mjs private/<file>.json` (writes `private/my-weekly-meals.json`, pack version 2), then `node tools/lock_mine.mjs`. Version 2 replaces the items, prices, stores, meals and plan it carries; pantry amounts stay.
- The app ships with no prices (`data/ingredients.json` has none, apart from free tap water). The owner types one price per item with the amount it bought (`{ price, amount, unit }`), from whatever store is handy; don't add seeded prices, store-search links or per-store comparisons back.
- Macros: book values are the baseline, and changes are applied as a difference per ingredient (`viewRecipe`). Unchanged portions must equal the book exactly.
- Logic lives in `core.js` and needs tests in `tests/`. Run `npm test`.
- Each release: raise `CACHE` in `sw.js`, `BUILD` in `index.html` and `VERSION` in `core.js` together. The phone refuses an update where they differ.
- `dev` holds work; `main` is the live site and only gets changes with the owner's OK.
