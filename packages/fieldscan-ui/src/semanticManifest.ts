import {
  SemanticManifestSchema,
  type FieldSessionDetailResponse,
  type SemanticManifest,
} from '@veriwaste/contracts';
import type { FieldScanSurface } from './adapters.js';

export interface BuildSemanticManifestInput {
  surface: FieldScanSurface;
  sessionDetail: FieldSessionDetailResponse;
}

/**
 * Builds a normalized semantic manifest from a field session detail response,
 * stripping volatile run IDs, session IDs, artifact IDs, and timestamps so that
 * VeriWaste Local Web (`veriwaste_web`) and Base44 (`base44_app`) can be
 * compared for semantic parity (B44-03).
 */
export function buildSemanticManifest(input: BuildSemanticManifestInput): SemanticManifest {
  const { surface, sessionDetail } = input;

  const normalizedObservations = [...sessionDetail.observations]
    .map((obs) => ({
      field_name: obs.field_name,
      observation_type: obs.observation_type,
      status: obs.status,
      raw_value: obs.raw_value,
      raw_unit: obs.raw_unit,
      normalized_value: obs.normalized_value,
      normalized_unit: obs.normalized_unit,
      weight_kind: obs.weight_kind,
      proposed_by_source: obs.proposed_by_source,
    }))
    .sort((a, b) => {
      const ka = `${a.observation_type}|${a.field_name}|${a.status}|${a.raw_value ?? ''}`;
      const kb = `${b.observation_type}|${b.field_name}|${b.status}|${b.raw_value ?? ''}`;
      return ka.localeCompare(kb);
    });

  const manifest: SemanticManifest = {
    surface,
    org_id: sessionDetail.session.org_id,
    site_id: sessionDetail.session.site_id,
    session_status: sessionDetail.session.status,
    missing_seqs: [...sessionDetail.missing_seqs].sort((a, b) => a - b),
    observations: normalizedObservations,
    capabilities: {
      can_capture: sessionDetail.capabilities.can_capture,
      can_confirm: sessionDetail.capabilities.can_confirm,
      can_view_financials: sessionDetail.capabilities.can_view_financials,
    },
  };

  return SemanticManifestSchema.parse(manifest);
}

export interface SemanticParityComparison {
  equivalent: boolean;
  differences: string[];
}

/**
 * Compares two SemanticManifest objects across surfaces (ignoring the `surface` tag itself).
 */
export function compareSemanticManifests(
  localManifest: SemanticManifest,
  remoteManifest: SemanticManifest
): SemanticParityComparison {
  const differences: string[] = [];

  if (localManifest.org_id !== remoteManifest.org_id) {
    differences.push(`org_id mismatch: ${localManifest.org_id} vs ${remoteManifest.org_id}`);
  }
  if (localManifest.site_id !== remoteManifest.site_id) {
    differences.push(`site_id mismatch: ${localManifest.site_id} vs ${remoteManifest.site_id}`);
  }
  if (localManifest.session_status !== remoteManifest.session_status) {
    differences.push(
      `session_status mismatch: ${localManifest.session_status} vs ${remoteManifest.session_status}`
    );
  }
  if (
    JSON.stringify(localManifest.missing_seqs) !== JSON.stringify(remoteManifest.missing_seqs)
  ) {
    differences.push(
      `missing_seqs mismatch: ${JSON.stringify(localManifest.missing_seqs)} vs ${JSON.stringify(
        remoteManifest.missing_seqs
      )}`
    );
  }
  if (
    JSON.stringify(localManifest.capabilities) !== JSON.stringify(remoteManifest.capabilities)
  ) {
    differences.push(
      `capabilities mismatch: ${JSON.stringify(localManifest.capabilities)} vs ${JSON.stringify(
        remoteManifest.capabilities
      )}`
    );
  }
  if (
    JSON.stringify(localManifest.observations) !== JSON.stringify(remoteManifest.observations)
  ) {
    differences.push(
      `observations mismatch: ${JSON.stringify(localManifest.observations)} vs ${JSON.stringify(
        remoteManifest.observations
      )}`
    );
  }

  return {
    equivalent: differences.length === 0,
    differences,
  };
}
