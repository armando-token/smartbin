// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { z } from 'npm:zod@3.24.2';

export const VISUAL_STATES = [
  'empty',
  'partial_upload',
  'pending_network',
  'extracted',
  'in_review',
  'uncertain_deadline',
  'blocked_by_evidence',
  'simulated_channel',
  'sent',
  'credited_reconciled',
] as const;

export const VisualStateSchema = z.enum(VISUAL_STATES);
export type VisualState = z.infer<typeof VisualStateSchema>;

export type VisualBadgeTone = 'neutral' | 'info' | 'warning' | 'danger' | 'success';

export interface VisualStateDescriptor {
  readonly state: VisualState;
  readonly tone: VisualBadgeTone;
  readonly label_en: string;
  readonly label_es: string;
}

export const VISUAL_STATE_DESCRIPTORS: Record<VisualState, VisualStateDescriptor> = {
  empty: {
    state: 'empty',
    tone: 'neutral',
    label_en: 'Empty — Upload or Capture to Start',
    label_es: 'Vacío — Subir o capturar para comenzar',
  },
  partial_upload: {
    state: 'partial_upload',
    tone: 'warning',
    label_en: 'Partial Upload',
    label_es: 'Carga parcial',
  },
  pending_network: {
    state: 'pending_network',
    tone: 'warning',
    label_en: 'Pending Network Sync',
    label_es: 'Pendiente de red',
  },
  extracted: {
    state: 'extracted',
    tone: 'info',
    label_en: 'Extracted',
    label_es: 'Extraído',
  },
  in_review: {
    state: 'in_review',
    tone: 'warning',
    label_en: 'In Review',
    label_es: 'En revisión',
  },
  uncertain_deadline: {
    state: 'uncertain_deadline',
    tone: 'danger',
    label_en: 'Uncertain Deadline',
    label_es: 'Vencimiento incierto',
  },
  blocked_by_evidence: {
    state: 'blocked_by_evidence',
    tone: 'danger',
    label_en: 'Blocked by Evidence',
    label_es: 'Bloqueado por evidencia',
  },
  simulated_channel: {
    state: 'simulated_channel',
    tone: 'info',
    label_en: 'Simulated Channel',
    label_es: 'Canal simulado',
  },
  sent: {
    state: 'sent',
    tone: 'info',
    label_en: 'Sent',
    label_es: 'Enviado',
  },
  credited_reconciled: {
    state: 'credited_reconciled',
    tone: 'success',
    label_en: 'Credited & Reconciled',
    label_es: 'Crédito conciliado',
  },
};

export function getVisualStateDescriptor(state: VisualState): VisualStateDescriptor {
  return VISUAL_STATE_DESCRIPTORS[state];
}
