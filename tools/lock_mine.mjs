// Encrypts private/my-weekly-meals.json into data/mine.json with the code in private/mine-code.txt.
import { readFileSync, writeFileSync } from 'node:fs';
import { lockPack } from '../core.js';
const at = (p) => new URL(`../${p}`, import.meta.url);
const data = JSON.parse(readFileSync(at('private/my-weekly-meals.json'), 'utf8'));
if (!data.recipes.every((r) => r.own)) throw new Error('Only your own meals can go in here');
writeFileSync(at('data/mine.json'), JSON.stringify(await lockPack(data, readFileSync(at('private/mine-code.txt'), 'utf8'))));
