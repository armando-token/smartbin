// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { z } from 'npm:zod@3.24.2';
import {
  IsoTimestampSchema,
  RunProfileSchema,
  Sha256HexSchema,
  UuidSchema,
} from './domain.ts';

// FieldScan Session
export const FIELD_CAPTURE_SESSION_STATUSES = [
  'active',
  'paused',
  'interrupted',
  'finalized',
  'abandoned',
] as const;
export const FieldCaptureSessionStatusSchema = z.enum(FIELD_CAPTURE_SESSION_STATUSES);
export type FieldCaptureSessionStatus = z.infer<typeof FieldCaptureSessionStatusSchema>;

export const FieldCaptureSessionSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  operator_user_id: UuidSchema,
  bin_id: z.string().nullable(),
  batch_ref: z.string().nullable(),
  client_session_key: z.string().min(1),
  run_profile: RunProfileSchema,
  app_surface: z.string().min(1).default('veriwaste_web'),
  app_version: z.string().min(1).default('1.0.0'),
  status: FieldCaptureSessionStatusSchema,
  device_started_at: IsoTimestampSchema,
  server_started_at: IsoTimestampSchema,
  device_ended_at: IsoTimestampSchema.nullable(),
  server_ended_at: IsoTimestampSchema.nullable(),
  expected_version: z.number().int().positive(),
  metadata: z.record(z.unknown()).default({}),
  created_at: IsoTimestampSchema,
  updated_at: IsoTimestampSchema,
});
export type FieldCaptureSession = z.infer<typeof FieldCaptureSessionSchema>;

export const CreateFieldSessionRequestSchema = z.object({
  site_id: UuidSchema,
  bin_id: z.string().min(1).nullable().optional(),
  batch_ref: z.string().min(1).nullable().optional(),
  client_session_key: z.string().min(1),
  device_started_at: IsoTimestampSchema,
  app_surface: z.string().min(1).optional(),
  app_version: z.string().min(1).optional(),
  qr_payload: z.string().min(1).optional(),
  metadata: z.record(z.unknown()).optional(),
});
export type CreateFieldSessionRequest = z.infer<typeof CreateFieldSessionRequestSchema>;

// Capture Events (append-only, ordered by seq)
export const CAPTURE_SOURCE_MODES = [
  'camera_auto',
  'camera_manual',
  'file_upload',
  'audio_ptt',
  'manual_entry',
  'clip_segment',
  'system_interruption',
] as const;
export const CaptureSourceModeSchema = z.enum(CAPTURE_SOURCE_MODES);
export type CaptureSourceMode = z.infer<typeof CaptureSourceModeSchema>;

export const CAPTURE_EVENT_TYPES = [
  'session_started',
  'site_locked',
  'frame_captured',
  'clip_recorded',
  'audio_recorded',
  'doc_captured',
  'manual_recorded',
  'interrupted',
  'resumed',
  'finalized',
  'gap_detected',
] as const;
export const CaptureEventTypeSchema = z.enum(CAPTURE_EVENT_TYPES);
export type CaptureEventType = z.infer<typeof CaptureEventTypeSchema>;

export const CAPTURE_EVENT_STATES = [
  'accepted',
  'gap_pending',
  'processed',
  'rejected',
] as const;
export const CaptureEventStateSchema = z.enum(CAPTURE_EVENT_STATES);
export type CaptureEventState = z.infer<typeof CaptureEventStateSchema>;

export const CaptureEventSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  session_id: UuidSchema,
  seq: z.number().int().positive(),
  idempotency_key: z.string().min(1),
  device_timestamp_utc: IsoTimestampSchema,
  server_received_at: IsoTimestampSchema,
  monotonic_offset_ms: z.number().int().nonnegative(),
  clock_skew_ms: z.number().int().nullable().optional(),
  clock_skew_warning: z.boolean().optional(),
  source_mode: CaptureSourceModeSchema,
  event_type: CaptureEventTypeSchema,
  payload_sha256: Sha256HexSchema.nullable(),
  state: CaptureEventStateSchema,
  payload: z.record(z.unknown()).default({}),
  created_at: IsoTimestampSchema,
});
export type CaptureEvent = z.infer<typeof CaptureEventSchema>;

// Frame Quality & Stability Metrics
export const FrameQualityStatusSchema = z.enum([
  'ok',
  'blurry',
  'dark',
  'glare',
  'occluded',
  'unstable',
  'unreadable',
]);
export type FrameQualityStatus = z.infer<typeof FrameQualityStatusSchema>;

export const FrameQualityMetricsSchema = z.object({
  sharpness_score: z.number().nonnegative(),
  mean_luminance: z.number().min(0).max(255),
  glare_fraction: z.number().min(0).max(1),
  center_edge_density: z.number().min(0).max(1),
  stable_frame_count: z.number().int().nonnegative(),
  is_stable: z.boolean(),
  quality_status: FrameQualityStatusSchema,
  rejected_reasons: z.array(z.string()).default([]),
});
export type FrameQualityMetrics = z.infer<typeof FrameQualityMetricsSchema>;

// Capture Artifacts
export const CAPTURE_ARTIFACT_KINDS = [
  'scale_display',
  'weight_ticket',
  'invoice',
  'container',
  'audio',
  'clip',
  'other',
] as const;
export const CaptureArtifactKindSchema = z.enum(CAPTURE_ARTIFACT_KINDS);
export type CaptureArtifactKind = z.infer<typeof CaptureArtifactKindSchema>;

export const CAPTURE_ARTIFACT_ORIGINS = [
  'camera',
  'file',
  'audio_mic',
  'clip_frame',
  'manual',
] as const;
export const CaptureArtifactOriginSchema = z.enum(CAPTURE_ARTIFACT_ORIGINS);
export type CaptureArtifactOrigin = z.infer<typeof CaptureArtifactOriginSchema>;

export const CAPTURE_ARTIFACT_STATUSES = [
  'staging',
  'available',
  'confirmed',
  'deleted',
] as const;
export const CaptureArtifactStatusSchema = z.enum(CAPTURE_ARTIFACT_STATUSES);
export type CaptureArtifactStatus = z.infer<typeof CaptureArtifactStatusSchema>;

export const CaptureArtifactSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  session_id: UuidSchema,
  event_id: UuidSchema.nullable(),
  stored_object_id: UuidSchema,
  derived_object_id: UuidSchema.nullable(),
  artifact_kind: CaptureArtifactKindSchema,
  source_origin: CaptureArtifactOriginSchema,
  sha256: Sha256HexSchema,
  mime_type: z.string().min(1),
  byte_size: z.number().int().nonnegative(),
  duration_ms: z.number().int().nonnegative().nullable(),
  clip_offset_ms: z.number().int().nonnegative().nullable(),
  quality_metrics: FrameQualityMetricsSchema.or(z.record(z.unknown())).default({}),
  status: CaptureArtifactStatusSchema,
  created_at: IsoTimestampSchema,
});
export type CaptureArtifact = z.infer<typeof CaptureArtifactSchema>;

export const IngestCaptureEventArtifactSchema = z.object({
  stored_object_id: UuidSchema,
  derived_object_id: UuidSchema.nullable().optional(),
  artifact_kind: CaptureArtifactKindSchema,
  source_origin: CaptureArtifactOriginSchema,
  sha256: Sha256HexSchema,
  mime_type: z.string().min(1),
  byte_size: z.number().int().nonnegative(),
  duration_ms: z.number().int().nonnegative().nullable().optional(),
  clip_offset_ms: z.number().int().nonnegative().nullable().optional(),
  quality_metrics: FrameQualityMetricsSchema.or(z.record(z.unknown())).optional(),
});
export type IngestCaptureEventArtifact = z.infer<typeof IngestCaptureEventArtifactSchema>;

export const IngestCaptureEventRequestSchema = z.object({
  seq: z.number().int().positive(),
  idempotency_key: z.string().min(1),
  device_timestamp_utc: IsoTimestampSchema,
  monotonic_offset_ms: z.number().int().nonnegative(),
  source_mode: CaptureSourceModeSchema,
  event_type: CaptureEventTypeSchema,
  payload_sha256: Sha256HexSchema.nullable().optional(),
  payload: z.record(z.unknown()).default({}),
  artifact: IngestCaptureEventArtifactSchema.optional(),
});
export type IngestCaptureEventRequest = z.infer<typeof IngestCaptureEventRequestSchema>;

// Field Observations
export const FIELD_OBSERVATION_TYPES = [
  'scale_weight',
  'weight_ticket',
  'container_contamination',
  'service_confirmation',
  'voice_note',
  'manual_measurement',
] as const;
export const FieldObservationTypeSchema = z.enum(FIELD_OBSERVATION_TYPES);
export type FieldObservationType = z.infer<typeof FieldObservationTypeSchema>;

export const WEIGHT_KINDS = ['gross', 'tare', 'net'] as const;
export const WeightKindSchema = z.enum(WEIGHT_KINDS);
export type WeightKind = z.infer<typeof WeightKindSchema>;

export const FIELD_OBSERVATION_STATUSES = [
  'proposed',
  'confirmed',
  'corrected',
  'needs_review',
  'contradictory',
  'abstained',
] as const;
export const FieldObservationStatusSchema = z.enum(FIELD_OBSERVATION_STATUSES);
export type FieldObservationStatus = z.infer<typeof FieldObservationStatusSchema>;

export const FIELD_OBSERVATION_SOURCES = [
  'deterministic_ocr',
  'bedrock_vision',
  'audio_asr',
  'operator_manual',
  'legacy_api',
] as const;
export const FieldObservationSourceSchema = z.enum(FIELD_OBSERVATION_SOURCES);
export type FieldObservationSource = z.infer<typeof FieldObservationSourceSchema>;

export const FieldObservationSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  session_id: UuidSchema.nullable(),
  artifact_id: UuidSchema.nullable(),
  observation_type: FieldObservationTypeSchema,
  field_name: z.string().min(1),
  raw_value: z.string().nullable(),
  raw_unit: z.string().nullable(),
  normalized_value: z.string().nullable(),
  normalized_unit: z.string().nullable(),
  weight_kind: WeightKindSchema.nullable(),
  exact_source_ref: z.record(z.unknown()).default({}),
  proposed_payload: z.record(z.unknown()).default({}),
  confirmed_payload: z.record(z.unknown()).nullable(),
  status: FieldObservationStatusSchema,
  contradiction_details: z.record(z.unknown()).nullable(),
  prior_value: z.record(z.unknown()).nullable(),
  correction_reason: z.string().nullable(),
  expected_version: z.number().int().positive(),
  proposed_by_source: FieldObservationSourceSchema,
  confirmed_by: UuidSchema.nullable(),
  confirmed_at: IsoTimestampSchema.nullable(),
  published_entity_type: z.string().nullable(),
  published_entity_id: UuidSchema.nullable(),
  created_at: IsoTimestampSchema,
  updated_at: IsoTimestampSchema,
});
export type FieldObservation = z.infer<typeof FieldObservationSchema>;

export const IngestCaptureEventResponseSchema = z.object({
  event: CaptureEventSchema,
  artifact: CaptureArtifactSchema.nullable().optional(),
  observation: FieldObservationSchema.nullable().optional(),
  deduplicated: z.boolean().default(false),
  missing_seqs: z.array(z.number().int().positive()),
  queued_job_id: UuidSchema.nullable().optional(),
});
export type IngestCaptureEventResponse = z.infer<typeof IngestCaptureEventResponseSchema>;

export const ConfirmFieldObservationActionSchema = z.enum([
  'confirm',
  'correct',
  'abstain',
  'cannot_determine',
]);
export type ConfirmFieldObservationAction = z.infer<typeof ConfirmFieldObservationActionSchema>;

export const ConfirmFieldObservationRequestSchema = z.object({
  expected_version: z.number().int().positive(),
  action: ConfirmFieldObservationActionSchema,
  confirmed_value: z.string().nullable().optional(),
  confirmed_unit: z.string().nullable().optional(),
  weight_kind: WeightKindSchema.nullable().optional(),
  confirmed_payload: z.record(z.unknown()).optional(),
  correction_reason: z.string().min(1).optional(),
  publish_domain_record: z.boolean().optional(),
});
export type ConfirmFieldObservationRequest = z.infer<typeof ConfirmFieldObservationRequestSchema>;

export const ConfirmFieldObservationResponseSchema = z.object({
  observation: FieldObservationSchema,
  published_entity_type: z.string().nullable().optional(),
  published_entity_id: UuidSchema.nullable().optional(),
});
export type ConfirmFieldObservationResponse = z.infer<typeof ConfirmFieldObservationResponseSchema>;

export const FieldSessionRoleCapabilitiesSchema = z.object({
  can_capture: z.boolean(),
  can_confirm: z.boolean(),
  can_view_financials: z.boolean(),
});
export type FieldSessionRoleCapabilities = z.infer<typeof FieldSessionRoleCapabilitiesSchema>;

export const FieldSessionDetailResponseSchema = z.object({
  session: FieldCaptureSessionSchema,
  events: z.array(CaptureEventSchema),
  missing_seqs: z.array(z.number().int().positive()),
  artifacts: z.array(CaptureArtifactSchema),
  observations: z.array(FieldObservationSchema),
  capabilities: FieldSessionRoleCapabilitiesSchema,
});
export type FieldSessionDetailResponse = z.infer<typeof FieldSessionDetailResponseSchema>;

export const FinalizeFieldSessionResponseSchema = z.object({
  session: FieldCaptureSessionSchema,
  missing_seqs: z.array(z.number().int().positive()),
  pending_observation_count: z.number().int().nonnegative(),
});
export type FinalizeFieldSessionResponse = z.infer<typeof FinalizeFieldSessionResponseSchema>;

// Base44 & Local Semantic Parity Manifest
export const SemanticManifestSchema = z.object({
  surface: z.enum(['veriwaste_web', 'base44_app']),
  org_id: UuidSchema,
  site_id: UuidSchema,
  session_status: FieldCaptureSessionStatusSchema,
  missing_seqs: z.array(z.number().int().positive()),
  observations: z.array(
    z.object({
      field_name: z.string(),
      observation_type: FieldObservationTypeSchema,
      status: FieldObservationStatusSchema,
      raw_value: z.string().nullable(),
      raw_unit: z.string().nullable(),
      normalized_value: z.string().nullable(),
      normalized_unit: z.string().nullable(),
      weight_kind: WeightKindSchema.nullable(),
      proposed_by_source: FieldObservationSourceSchema,
    })
  ),
  capabilities: FieldSessionRoleCapabilitiesSchema,
});
export type SemanticManifest = z.infer<typeof SemanticManifestSchema>;
