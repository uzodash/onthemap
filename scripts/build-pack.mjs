// Builds an offline pack: node scripts/build-pack.mjs [region]
// Regions are described in packs/<region>.json. Output goes to public/packs/<region>/.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPack } from '../server/src/build-pack.ts';
import { indexPacks } from './index-packs.mjs';

const area = JSON.parse(readFileSync(`packs/${process.argv[2] ?? 'zermatt'}.json`, 'utf8'));
const { files } = await buildPack(area, join('public/packs', area.id));
indexPacks();
for (const f of files) console.log(`  ${f.name}  ${(f.size / 1e6).toFixed(1)} MB`);
