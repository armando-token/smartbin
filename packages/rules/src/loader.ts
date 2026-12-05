import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VeriWasteError } from '@veriwaste/contracts';
import {
  ContractTemplatesBundleSchema,
  EsgFactorsV1BundleSchema,
  RecologySf202610RulesetSchema,
  RscoSfV1RulesetSchema,
  type ContractTemplatesBundle,
  type EsgFactorsV1Bundle,
  type RecologySf202610Ruleset,
  type RscoSfV1Ruleset,
  type RulesetBundle,
} from './schemas.js';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

function findConfigRulesetsDir(customConfigRoot?: string): string {
  if (customConfigRoot) {
    const candidate = resolve(customConfigRoot, 'rulesets');
    if (existsSync(candidate)) {
      return candidate;
    }
    if (existsSync(resolve(customConfigRoot, 'recology_sf_2026_10.json'))) {
      return resolve(customConfigRoot);
    }
    throw new VeriWasteError(
      'VW_NOT_FOUND',
      `Rulesets directory not found under "${customConfigRoot}"`
    );
  }

  const searchStarts = [process.cwd(), MODULE_DIR];
  for (const start of searchStarts) {
    let current = resolve(start);
    for (let depth = 0; depth < 8; depth += 1) {
      const candidate = join(current, 'config', 'rulesets');
      if (existsSync(join(candidate, 'recology_sf_2026_10.json'))) {
        return candidate;
      }
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }

  throw new VeriWasteError(
    'VW_NOT_FOUND',
    'Could not locate config/rulesets directory from cwd or module path'
  );
}

function readJsonFile(filePath: string): unknown {
  if (!existsSync(filePath)) {
    throw new VeriWasteError('VW_NOT_FOUND', `Missing ruleset file: ${filePath}`);
  }
  const raw = readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(raw) as unknown;
  } catch (err) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Invalid JSON in ruleset file ${filePath}: ${(err as Error).message}`
    );
  }
}

export function getRecologySf202610Ruleset(configRoot?: string): RecologySf202610Ruleset {
  const dir = findConfigRulesetsDir(configRoot);
  const raw = readJsonFile(join(dir, 'recology_sf_2026_10.json'));
  const parsed = RecologySf202610RulesetSchema.safeParse(raw);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid recology_sf_2026_10.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function getRscoSfV1Ruleset(configRoot?: string): RscoSfV1Ruleset {
  const dir = findConfigRulesetsDir(configRoot);
  const raw = readJsonFile(join(dir, 'rsco_sf_v1.json'));
  const parsed = RscoSfV1RulesetSchema.safeParse(raw);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid rsco_sf_v1.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function getEsgFactorsV1(configRoot?: string): EsgFactorsV1Bundle {
  const dir = findConfigRulesetsDir(configRoot);
  const raw = readJsonFile(join(dir, 'esg_factors_v1.json'));
  const parsed = EsgFactorsV1BundleSchema.safeParse(raw);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid esg_factors_v1.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function getContractTemplates(configRoot?: string): ContractTemplatesBundle {
  const dir = findConfigRulesetsDir(configRoot);
  const raw = readJsonFile(join(dir, 'contract_templates.json'));
  const parsed = ContractTemplatesBundleSchema.safeParse(raw);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid contract_templates.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function loadRulesetBundle(configRoot?: string): RulesetBundle {
  return {
    recology_sf_2026_10: getRecologySf202610Ruleset(configRoot),
    rsco_sf_v1: getRscoSfV1Ruleset(configRoot),
    esg_factors_v1: getEsgFactorsV1(configRoot),
    contract_templates: getContractTemplates(configRoot),
  };
}
