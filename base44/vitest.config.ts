import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

export default defineConfig({
  resolve: {
    alias: {
      'npm:zod@3.24.2': path.resolve(repoRoot, 'packages/contracts/node_modules/zod'),
      zod: path.resolve(repoRoot, 'packages/contracts/node_modules/zod'),
      '@veriwaste/contracts': path.resolve(repoRoot, 'packages/contracts/src/index.ts'),
      '@veriwaste/domain': path.resolve(repoRoot, 'packages/domain/src/index.ts'),
      '@veriwaste/rules': path.resolve(repoRoot, 'packages/rules/src/index.ts'),
      '@veriwaste/factory': path.resolve(repoRoot, 'packages/factory/src/index.ts'),
      '@veriwaste/adapters': path.resolve(repoRoot, 'packages/adapters/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
