// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { z } from 'npm:zod@3.24.2';
import {
  CivilDateSchema,
  ConfirmationStatusSchema,
  DisputeStatusSchema,
  FinancialSummaryBucketsSchema,
  InvoiceAuditStatusSchema,
  IsoTimestampSchema,
  MinorCentsSchema,
  NonNegativeMinorCentsSchema,
  PhotoQualityStatusSchema,
  RecipientChannelSchema,
  Sha256HexSchema,
  UuidSchema,
  WasteStreamSchema,
} from './domain.ts';

export const EVENT_TYPES = [
  'InvoiceReceived',
  'ExtractionReviewed',
  'AuditCompleted',
  'EvidenceConfirmed',
  'PackageInvalidated',
  'DisputeApproved',
  'DeliveryUnknown',
  'CreditReconciled',
] as const;

export const EventTypeSchema = z.enum(EVENT_TYPES);
export type EventType = z.infer<typeof EventTypeSchema>;

export interface EventEnvelope<TPayload = unknown> {
  event_id: string;
  event_type: EventType;
  schema_version: '1.0.0';
  occurred_at: string;
  org_id: string;
  aggregate_id: string;
  aggregate_version: number;
  correlation_id: string;
  causation_id: string | null;
  payload: TPayload;
}

export function createEventEnvelopeSchema<T extends z.ZodTypeAny>(
  eventType: EventType,
  payloadSchema: T
) {
  return z.object({
    event_id: UuidSchema,
    event_type: z.literal(eventType),
    schema_version: z.literal('1.0.0'),
    occurred_at: IsoTimestampSchema,
    org_id: UuidSchema,
    aggregate_id: UuidSchema,
    aggregate_version: z.number().int().positive(),
    correlation_id: UuidSchema,
    causation_id: UuidSchema.nullable(),
    payload: payloadSchema,
  });
}

// 1. InvoiceReceived
export const InvoiceReceivedPayloadSchema = z.object({
  audit_id: UuidSchema,
  revision_id: UuidSchema,
  revision_number: z.number().int().positive(),
  site_id: UuidSchema,
  object_id: UuidSchema,
  object_sha256: Sha256HexSchema,
  received_at_utc: IsoTimestampSchema,
  vendor_name: z.string().nullable(),
  vendor_account_number: z.string().nullable(),
  invoice_number: z.string().nullable(),
});
export type InvoiceReceivedPayload = z.infer<typeof InvoiceReceivedPayloadSchema>;
export const InvoiceReceivedEventSchema = createEventEnvelopeSchema(
  'InvoiceReceived',
  InvoiceReceivedPayloadSchema
);

// 2. ExtractionReviewed
export const ExtractionReviewedPayloadSchema = z.object({
  audit_id: UuidSchema,
  revision_id: UuidSchema,
  reviewed_by: UuidSchema,
  decision: z.enum(['approved', 'corrected', 'rejected']),
  corrected_fields: z.array(z.string()),
  notes: z.string().nullable(),
});
export type ExtractionReviewedPayload = z.infer<typeof ExtractionReviewedPayloadSchema>;
export const ExtractionReviewedEventSchema = createEventEnvelopeSchema(
  'ExtractionReviewed',
  ExtractionReviewedPayloadSchema
);

// 3. AuditCompleted
export const AuditCompletedPayloadSchema = z.object({
  audit_id: UuidSchema,
  revision_id: UuidSchema,
  site_id: UuidSchema,
  run_id: UuidSchema,
  ruleset_version: z.string().min(1),
  total_billed_minor: MinorCentsSchema,
  total_expected_minor: MinorCentsSchema.nullable(),
  total_delta_minor: MinorCentsSchema.nullable(),
  status: InvoiceAuditStatusSchema,
  finding_count: z.number().int().nonnegative(),
  buckets: FinancialSummaryBucketsSchema,
});
export type AuditCompletedPayload = z.infer<typeof AuditCompletedPayloadSchema>;
export const AuditCompletedEventSchema = createEventEnvelopeSchema(
  'AuditCompleted',
  AuditCompletedPayloadSchema
);

// 4. EvidenceConfirmed
export const EvidenceConfirmedPayloadSchema = z.object({
  evidence_id: UuidSchema,
  site_id: UuidSchema,
  bin_id: z.string().min(1),
  stream: WasteStreamSchema,
  captured_local_date: CivilDateSchema,
  confirmation_status: ConfirmationStatusSchema,
  quality_status: PhotoQualityStatusSchema,
  version: z.number().int().positive(),
  confirmed_by: UuidSchema,
  correction_reason: z.string().nullable(),
});
export type EvidenceConfirmedPayload = z.infer<typeof EvidenceConfirmedPayloadSchema>;
export const EvidenceConfirmedEventSchema = createEventEnvelopeSchema(
  'EvidenceConfirmed',
  EvidenceConfirmedPayloadSchema
);

// 5. PackageInvalidated
export const PackageInvalidatedPayloadSchema = z.object({
  dispute_id: UuidSchema,
  audit_id: UuidSchema,
  site_id: UuidSchema,
  reason: z.string().min(1),
  triggered_by_event_id: UuidSchema.nullable(),
  prior_digest: Sha256HexSchema,
  new_digest: Sha256HexSchema,
  revoked_approval_id: UuidSchema.nullable(),
});
export type PackageInvalidatedPayload = z.infer<typeof PackageInvalidatedPayloadSchema>;
export const PackageInvalidatedEventSchema = createEventEnvelopeSchema(
  'PackageInvalidated',
  PackageInvalidatedPayloadSchema
);

// 6. DisputeApproved
export const DisputeApprovedPayloadSchema = z.object({
  dispute_id: UuidSchema,
  audit_id: UuidSchema,
  site_id: UuidSchema,
  approval_id: UuidSchema,
  approved_by: UuidSchema,
  package_digest: Sha256HexSchema,
  recipient_email: z.string().email().nullable(),
  recipient_channel: RecipientChannelSchema,
  claimed_minor: NonNegativeMinorCentsSchema,
  expected_version: z.number().int().positive(),
});
export type DisputeApprovedPayload = z.infer<typeof DisputeApprovedPayloadSchema>;
export const DisputeApprovedEventSchema = createEventEnvelopeSchema(
  'DisputeApproved',
  DisputeApprovedPayloadSchema
);

// 7. DeliveryUnknown
export const DeliveryUnknownPayloadSchema = z.object({
  dispute_id: UuidSchema,
  outbox_id: UuidSchema,
  recipient_channel: RecipientChannelSchema,
  attempt_count: z.number().int().positive(),
  last_error: z.string().min(1),
  external_ref: z.string().nullable(),
});
export type DeliveryUnknownPayload = z.infer<typeof DeliveryUnknownPayloadSchema>;
export const DeliveryUnknownEventSchema = createEventEnvelopeSchema(
  'DeliveryUnknown',
  DeliveryUnknownPayloadSchema
);

// 8. CreditReconciled
export const CreditReconciledPayloadSchema = z.object({
  dispute_id: UuidSchema,
  audit_id: UuidSchema,
  allocation_ids: z.array(UuidSchema),
  proof_ref: z.string().min(1),
  proof_object_id: UuidSchema.nullable(),
  amount_minor: NonNegativeMinorCentsSchema,
  credited_minor: NonNegativeMinorCentsSchema,
  surplus_minor: NonNegativeMinorCentsSchema,
  dispute_status: DisputeStatusSchema,
  reconciled_by: UuidSchema,
});
export type CreditReconciledPayload = z.infer<typeof CreditReconciledPayloadSchema>;
export const CreditReconciledEventSchema = createEventEnvelopeSchema(
  'CreditReconciled',
  CreditReconciledPayloadSchema
);

export const TypedEventEnvelopeSchema = z.discriminatedUnion('event_type', [
  InvoiceReceivedEventSchema,
  ExtractionReviewedEventSchema,
  AuditCompletedEventSchema,
  EvidenceConfirmedEventSchema,
  PackageInvalidatedEventSchema,
  DisputeApprovedEventSchema,
  DeliveryUnknownEventSchema,
  CreditReconciledEventSchema,
]);
export type TypedEventEnvelope = z.infer<typeof TypedEventEnvelopeSchema>;
