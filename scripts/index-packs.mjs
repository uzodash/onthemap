// Lists every pack in public/packs so the app knows what it can offer.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PACKS = 'public/packs';

export function indexPacks() {
  const manifests = readdirSync(PACKS).map((id) => join(PACKS, id, 'pack.json')).filter((path) => existsSync(path));
  const packs = manifests.map((path) => JSON.parse(readFileSync(path, 'utf8')));
  writeFileSync(join(PACKS, 'index.json'), JSON.stringify(packs.sort((a, b) => a.name.localeCompare(b.name))));
}

if (import.meta.main) indexPacks();
