import type { ActionVerificationReceipt, WatchdogMetric } from '@veriwaste/contracts';

export type SupportTicketCategory =
  | 'billing_dispute'
  | 'rectification'
  | 'service_issue'
  | 'contract_review'
  | 'compliance_rsco'
  | 'general';

export type SupportTicketPriority = 'low' | 'normal' | 'high' | 'urgent';

export type SupportTicketStatus =
  | 'open'
  | 'in_review'
  | 'waiting_on_carrier'
  | 'resolved'
  | 'closed';

export type SupportTicketSource = 'manual' | 'ask_chat' | 'voice_live';

export interface SupportTicketDto {
  id: string;
  org_id: string;
  site_id: string;
  site_name: string;
  ticket_code: string;
  title: string;
  category: SupportTicketCategory;
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  description: string;
  audit_id: string | null;
  invoice_number: string | null;
  dispute_id: string | null;
  source: SupportTicketSource;
  requested_by_user_id: string;
  requested_by_name: string;
  requested_by_role: string;
  assigned_team: string;
  resolution_summary: string | null;
  unread_for_requester: boolean;
  last_reply_by: string | null;
  last_reply_at: string | null;
  message_count: number;
  expected_version: number;
  created_at: string;
  updated_at: string;
}

export interface SupportTicketMessageDto {
  id: string;
  ticket_id: string;
  author_user_id: string;
  author_name: string;
  author_role: string;
  author_side: 'requester' | 'central_ops' | 'system';
  body: string;
  source: SupportTicketSource | 'system';
  created_at: string;
}

export interface SupportTicketSummaryDto {
  total: number;
  open: number;
  in_review: number;
  waiting_on_carrier: number;
  resolved: number;
  closed: number;
  unread_replies: number;
}

export interface ListSupportTicketsResponse {
  tickets: SupportTicketDto[];
  summary: SupportTicketSummaryDto;
}

export interface SupportTicketDetailResponse {
  ticket: SupportTicketDto;
  messages: SupportTicketMessageDto[];
  verification?: ActionVerificationReceipt;
}

export type AssistantProposedActionType =
  | 'create_support_ticket'
  | 'reply_support_ticket'
  | 'update_support_ticket_status'
  | 'create_corrective_action'
  | 'create_watchdog_rule';

export interface AssistantActionProposal {
  proposal_id: string;
  action_type: AssistantProposedActionType;
  requires_confirmation: true;
  title: string;
  summary: string;
  site_id: string;
  site_name: string;
  audit_id?: string | null;
  invoice_number?: string | null;
  ticket_id?: string | null;
  ticket_code?: string | null;
  category?: SupportTicketCategory;
  priority?: SupportTicketPriority;
  next_status?: SupportTicketStatus;
  threshold_kg?: number;
  threshold_minor?: number;
  metric?: WatchdogMetric;
  civil_date?: string;
  condition_label?: string;
  description?: string;
  source: SupportTicketSource;
  payload: Record<string, unknown>;
}

export interface WatchdogPendingClarification {
  missing_field: 'threshold_kg' | 'site_id';
  partial_site_id?: string;
  partial_site_name?: string;
  partial_threshold_kg?: number;
  partial_metric?: WatchdogMetric;
  partial_threshold_minor?: number;
}

export interface ProposeAssistantActionResponse {
  has_action: boolean;
  proposal: AssistantActionProposal | null;
  needs_action_picker?: boolean;
  denied_reason?: string;
  unsupported_reason?: string;
  needs_clarification?: boolean;
  missing_field?: 'threshold_kg' | 'site_id';
  clarification_prompt?: string;
  partial_watchdog?: {
    site_id?: string;
    site_name?: string;
    threshold_kg?: number;
    metric?: WatchdogMetric;
    threshold_minor?: number;
  };
}

export type { ActionVerificationReceipt };
