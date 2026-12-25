// On Windows, Vitest loads itself twice and fails when the working directory has a
// lowercase drive letter (d:\), which is how VS Code opens terminals. Normalise it first.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';

const cwd = realpathSync.native(process.cwd()).replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const args = process.argv.slice(2);
const result = spawnSync(
  process.execPath,
  [join(cwd, 'node_modules/vitest/vitest.mjs'), ...(args.length ? args : ['run'])],
  { cwd, stdio: 'inherit' },
);
process.exit(result.status ?? 1);
