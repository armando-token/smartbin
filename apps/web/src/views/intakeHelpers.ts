import type { EvidencePhase, FillBand, PhotoQualityStatus } from '@veriwaste/contracts';

export {
  canCaptureEvidence,
  canViewFinancials,
} from '@veriwaste/contracts';

export const EVIDENCE_PHASES_LIST: readonly EvidencePhase[] = [
  'pre_pickup',
  'post_pickup',
  'audit_sample',
];

export const FILL_BANDS_LIST: readonly FillBand[] = [
  '0_25',
  '25_50',
  '50_75',
  '75_100',
  'overflow',
  'unknown',
];

export const PHOTO_QUALITY_LIST: readonly PhotoQualityStatus[] = [
  'ok',
  'blurry',
  'dark',
  'occluded',
  'empty',
  'wrong_bin',
  'unreadable',
];
