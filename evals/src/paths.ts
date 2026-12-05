import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

export function findRepoRoot(): string {
  for (const start of [process.cwd(), MODULE_DIR]) {
    let cur = resolve(start);
    for (let i = 0; i < 8; i += 1) {
      if (existsSync(join(cur, 'pnpm-workspace.yaml'))) {
        return cur;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return process.cwd();
}

export function resolveRepoPath(...segments: string[]): string {
  return join(findRepoRoot(), ...segments);
}

export function getFixturesRoot(): string {
  return resolveRepoPath('fixtures', 'synthetic');
}

export function getReportsDir(): string {
  return resolveRepoPath('.local', 'reports');
}
