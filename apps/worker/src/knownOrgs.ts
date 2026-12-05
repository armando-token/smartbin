import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function recordKnownOrgId(objectRoot: string, orgId: string): void {
  if (!orgId) return;
  const filePath = join(objectRoot, '.worker_orgs.json');
  const existing = new Set(loadKnownOrgIds(objectRoot));
  if (existing.has(orgId)) return;
  existing.add(orgId);
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify([...existing], null, 2), 'utf8');
  } catch {
    // non-fatal
  }
}

export function pruneKnownOrgId(objectRoot: string, orgId: string): void {
  if (!orgId) return;
  const filePath = join(objectRoot, '.worker_orgs.json');
  const existing = loadKnownOrgIds(objectRoot);
  const filtered = existing.filter((id) => id !== orgId);
  if (filtered.length === existing.length) return;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(filtered, null, 2), 'utf8');
  } catch {
    // non-fatal
  }
}

export function loadKnownOrgIds(objectRoot: string): string[] {
  const filePath = join(objectRoot, '.worker_orgs.json');
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}
