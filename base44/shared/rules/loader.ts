// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { VeriWasteError } from '../contracts/index.ts';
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
} from './schemas.ts';
import recologySf202610Data from './rulesets/recology_sf_2026_10.ts';
import rscoSfV1Data from './rulesets/rsco_sf_v1.ts';
import esgFactorsV1Data from './rulesets/esg_factors_v1.ts';
import contractTemplatesData from './rulesets/contract_templates.ts';

export function getRecologySf202610Ruleset(_configRoot?: string): RecologySf202610Ruleset {
  const parsed = RecologySf202610RulesetSchema.safeParse(recologySf202610Data);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid recology_sf_2026_10.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function getRscoSfV1Ruleset(_configRoot?: string): RscoSfV1Ruleset {
  const parsed = RscoSfV1RulesetSchema.safeParse(rscoSfV1Data);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid rsco_sf_v1.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function getEsgFactorsV1(_configRoot?: string): EsgFactorsV1Bundle {
  const parsed = EsgFactorsV1BundleSchema.safeParse(esgFactorsV1Data);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid esg_factors_v1.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function getContractTemplates(_configRoot?: string): ContractTemplatesBundle {
  const parsed = ContractTemplatesBundleSchema.safeParse(contractTemplatesData);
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
