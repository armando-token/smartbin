import {
  canCaptureEvidence,
  canExportReports,
  canViewFinancials,
  canViewTraces,
  hasSiteAccess,
  type AuthMeResponse,
} from '@veriwaste/contracts';
import type { Locale } from '../i18n/translations';

export type AssistantDestinationId =
  | 'documents_contracts'
  | 'fieldscan'
  | 'cases_evidence'
  | 'compliance_deposits'
  | 'ai_oversight'
  | 'support_tickets'
  | 'watchdog_center';

export type DocumentsSubTab = 'upload' | 'contracts' | 'capture' | 'queue';
export type CaptureSubModeParam = 'fieldscan' | 'quick_photo';
export type CasesSubTab = 'lines' | 'disputes' | 'evidence' | 'tariffs';
export type ComplianceSubTab = 'overview' | 'tickets' | 'deposits' | 'reports';
export type AiOversightSubTab = 'traces' | 'factory' | 'sandbox';

export interface AssistantOpenParams {
  documentsSubTab?: DocumentsSubTab;
  captureMode?: CaptureSubModeParam;
  auditId?: string;
  casesSubTab?: CasesSubTab;
  complianceSubTab?: ComplianceSubTab;
  traceId?: string;
  aiSubTab?: AiOversightSubTab;
  siteId?: string;
  ticketId?: string;
  dateFilter?: string;
  highlightTicketIds?: string[];
}

export interface AssistantAppControllers {
  openDocuments: (subTab?: DocumentsSubTab) => void;
  openFieldScan: (mode?: CaptureSubModeParam) => void;
  openCases: (params?: { auditId?: string; subTab?: CasesSubTab }) => void;
  openCompliance: (
    subTab?: ComplianceSubTab,
    options?: {
      siteId?: string;
      dateFilter?: string;
      highlightTicketIds?: string[];
    }
  ) => void;
  openAiOversight: (params?: { traceId?: string; auditId?: string; subTab?: AiOversightSubTab }) => void;
  openSupportTickets?: (params?: { ticketId?: string }) => void;
  openWatchdogCenter?: (params?: { siteId?: string }) => void;
}

export interface PermissionCheckResult {
  allowed: boolean;
  reasonEs: string;
  reasonEn: string;
}

export interface AssistantDestination {
  id: AssistantDestinationId;
  name: Record<Locale, string>;
  pathLabel: Record<Locale, string>;
  description: Record<Locale, string>;
  recognizedPhrases: readonly string[];
  inferParams: (normalizedQuery: string) => AssistantOpenParams;
  checkPermission: (session: AuthMeResponse, params?: AssistantOpenParams) => PermissionCheckResult;
  open: (controllers: AssistantAppControllers, params?: AssistantOpenParams) => void;
}

export function normalizeAssistantText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.\-_/\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function canAccessDepositClaims(role: AuthMeResponse['role']): boolean {
  return role === 'admin_smartwaste' || role === 'client_cfo' || role === 'zwf_partner';
}

export const ASSISTANT_DESTINATIONS: readonly AssistantDestination[] = [
  {
    id: 'documents_contracts',
    name: {
      es: 'Documentos y contratos',
      en: 'Documents & Contracts',
    },
    pathLabel: {
      es: 'Más → Documentos y contratos',
      en: 'More → Documents & Contracts',
    },
    description: {
      es: 'Sube facturas, contratos PDF, notas de crédito y edita o publica cláusulas contractuales.',
      en: 'Upload invoices, contract PDFs, credit memos, and review or publish contract clauses.',
    },
    recognizedPhrases: [
      'documentos y contratos',
      'documents and contracts',
      'documentos',
      'documents',
      'contrato',
      'contratos',
      'contract',
      'contracts',
      'clausula',
      'clausulas',
      'clause',
      'clauses',
      'subir factura',
      'subir pdf',
      'upload invoice',
      'upload pdf',
      'nota de credito',
      'credit proof',
      'credit memo',
      'revisar contrato',
      'cola local',
    ],
    inferParams: (nq) => {
      if (/\b(contrato|contratos|contract|contracts|clausula|clausulas|clause|clauses)\b/.test(nq)) {
        return { documentsSubTab: 'contracts' };
      }
      if (/\b(cola local|dispositivo|device queue)\b/.test(nq)) {
        return { documentsSubTab: 'queue' };
      }
      return { documentsSubTab: 'upload' };
    },
    checkPermission: (session, params) => {
      if (params?.documentsSubTab === 'contracts' && !canViewFinancials(session.role)) {
        return {
          allowed: false,
          reasonEs: `Tu rol (${session.role}) no tiene permiso financiero para revisar o editar contratos.`,
          reasonEn: `Your role (${session.role}) does not have financial permission to review or edit contracts.`,
        };
      }
      if (params?.documentsSubTab === 'queue' && !canCaptureEvidence(session.role)) {
        return {
          allowed: false,
          reasonEs: `Tu rol (${session.role}) no tiene permiso para operar la cola local de captura.`,
          reasonEn: `Your role (${session.role}) does not have permission to access the capture offline queue.`,
        };
      }
      return { allowed: true, reasonEs: '', reasonEn: '' };
    },
    open: (controllers, params) => {
      controllers.openDocuments(params?.documentsSubTab ?? 'upload');
    },
  },
  {
    id: 'fieldscan',
    name: {
      es: 'FieldScan',
      en: 'FieldScan',
    },
    pathLabel: {
      es: 'Capturar → Evidencia de campo (FieldScan)',
      en: 'Capture → Field Evidence (FieldScan)',
    },
    description: {
      es: 'Captura fotos en vivo, audio push-to-talk, QR del contenedor o pesajes en báscula (incluso sin internet).',
      en: 'Capture live dock photos, push-to-talk audio, bin QR locks, or scale weights (works offline).',
    },
    recognizedPhrases: [
      'fieldscan',
      'field scan',
      'capturar',
      'capture',
      'evidencia de campo',
      'field evidence',
      'tomar foto',
      'sacar foto',
      'foto rapida',
      'quick photo',
      'camara',
      'camera',
      'contenedor',
      'qr',
      'pesaje',
      'bascula',
      'scale weight',
      'audio',
      'push to talk',
      'registrar evidencia',
      'record evidence',
    ],
    inferParams: (nq) => {
      if (/\b(foto rapida|quick photo|clasificacion|classified)\b/.test(nq)) {
        return { captureMode: 'quick_photo' };
      }
      return { captureMode: 'fieldscan' };
    },
    checkPermission: (session) => {
      if (!canCaptureEvidence(session.role)) {
        return {
          allowed: false,
          reasonEs: `Tu rol (${session.role}) es financiero y no tiene permiso para capturar evidencia en campo.`,
          reasonEn: `Your role (${session.role}) is financial and cannot capture field evidence.`,
        };
      }
      return { allowed: true, reasonEs: '', reasonEn: '' };
    },
    open: (controllers, params) => {
      controllers.openFieldScan(params?.captureMode ?? 'fieldscan');
    },
  },
  {
    id: 'cases_evidence',
    name: {
      es: 'Casos y evidencia',
      en: 'Cases & Evidence',
    },
    pathLabel: {
      es: 'Casos → Hallazgos, disputas y evidencia',
      en: 'Cases → Findings, Disputes & Evidence',
    },
    description: {
      es: 'Inspecciona diferencias respaldadas, evidencia y PDFs citados, disputas, abonos y tarifas municipales.',
      en: 'Inspect backed differences, cited PDFs & evidence, disputes, credits, and municipal tariffs.',
    },
    recognizedPhrases: [
      'casos y evidencia',
      'cases and evidence',
      'casos',
      'caso',
      'cases',
      'case',
      'hallazgo',
      'hallazgos',
      'finding',
      'findings',
      'disputa',
      'disputas',
      'reclamo',
      'reclamos',
      'dispute',
      'disputes',
      'credito',
      'creditos',
      'abono',
      'credit',
      'tarifa',
      'tarifas',
      'tariff',
      'tariffs',
      'ver evidencia',
      'evidencia del caso',
      'case evidence',
      'auditoria',
      'audit',
    ],
    inferParams: (nq) => {
      if (/\b(disputa|disputas|reclamo|reclamos|dispute|disputes|credito|creditos|abono)\b/.test(nq)) {
        return { casesSubTab: 'disputes' };
      }
      if (/\b(tarifa|tarifas|tariff|tariffs|proyeccion|resizing)\b/.test(nq)) {
        return { casesSubTab: 'tariffs' };
      }
      if (/\b(evidencia|evidence|pdf|cita|citas|original)\b/.test(nq)) {
        return { casesSubTab: 'evidence' };
      }
      return { casesSubTab: 'lines' };
    },
    checkPermission: (session, params) => {
      if (params?.siteId && !hasSiteAccess(session.role, session.site_ids, params.siteId)) {
        return {
          allowed: false,
          reasonEs: 'No tienes acceso autorizado al sitio solicitado.',
          reasonEn: 'You do not have authorized access to the requested site.',
        };
      }
      if (
        (params?.casesSubTab === 'disputes' || params?.casesSubTab === 'tariffs') &&
        !canViewFinancials(session.role)
      ) {
        return {
          allowed: false,
          reasonEs: `Tu rol (${session.role}) no tiene permiso financiero para ver disputas o tarifas; solo puedes consultar evidencia operativa por ID de caso.`,
          reasonEn: `Your role (${session.role}) lacks financial permission for disputes or tariffs; only operational case evidence lookup by ID is allowed.`,
        };
      }
      return { allowed: true, reasonEs: '', reasonEn: '' };
    },
    open: (controllers, params) => {
      controllers.openCases({
        auditId: params?.auditId,
        subTab: params?.casesSubTab ?? 'lines',
      });
    },
  },
  {
    id: 'compliance_deposits',
    name: {
      es: 'Cumplimiento y fianzas',
      en: 'Compliance & Deposits',
    },
    pathLabel: {
      es: 'Más → Cumplimiento (RSCO y Zero Waste)',
      en: 'More → Compliance (RSCO & Zero Waste)',
    },
    description: {
      es: 'Revisa cumplimiento RSCO/SB1383, tickets de peso, fianzas y reportes ESG descargables.',
      en: 'Review RSCO/SB1383 readiness, weight tickets, deposit claims, and ESG ZIP exports.',
    },
    recognizedPhrases: [
      'cumplimiento y fianzas',
      'compliance and deposits',
      'cumplimiento',
      'compliance',
      'rsco',
      'zero waste',
      'sb1383',
      'sb253',
      'true',
      'fianza',
      'fianzas',
      'deposit',
      'deposits',
      'bond',
      'tickets de peso',
      'ticket de peso',
      'weight ticket',
      'weight tickets',
      'boleta',
      'esg',
      'reporte esg',
      'reportes',
      'contaminacion',
    ],
    inferParams: (nq) => {
      if (/\b(fianza|fianzas|deposit|deposits|bond)\b/.test(nq)) {
        return { complianceSubTab: 'deposits' };
      }
      if (/\b(ticket|tickets|peso|weight|boleta)\b/.test(nq)) {
        return { complianceSubTab: 'tickets' };
      }
      if (/\b(reporte|reportes|esg|zip|sb253|sb1383|true)\b/.test(nq)) {
        return { complianceSubTab: 'reports' };
      }
      return { complianceSubTab: 'overview' };
    },
    checkPermission: (session, params) => {
      if (params?.complianceSubTab === 'deposits' && !canAccessDepositClaims(session.role)) {
        return {
          allowed: false,
          reasonEs: `Tu rol (${session.role}) no tiene permiso para acceder a Fianzas y Pagos (Deposit Claims).`,
          reasonEn: `Your role (${session.role}) is not permitted to access Deposit Claims.`,
        };
      }
      if (params?.complianceSubTab === 'reports' && !canExportReports(session.role)) {
        return {
          allowed: false,
          reasonEs: `Tu rol (${session.role}) no tiene permiso para generar o exportar reportes ESG.`,
          reasonEn: `Your role (${session.role}) cannot generate or export ESG reports.`,
        };
      }
      return { allowed: true, reasonEs: '', reasonEn: '' };
    },
    open: (controllers, params) => {
      if (params?.siteId || params?.dateFilter || params?.highlightTicketIds) {
        controllers.openCompliance(params?.complianceSubTab ?? 'overview', {
          siteId: params?.siteId,
          dateFilter: params?.dateFilter,
          highlightTicketIds: params?.highlightTicketIds,
        });
      } else {
        controllers.openCompliance(params?.complianceSubTab ?? 'overview');
      }
    },
  },
  {
    id: 'ai_oversight',
    name: {
      es: 'Supervisión de IA',
      en: 'AI Oversight',
    },
    pathLabel: {
      es: 'Más → Supervisión de IA',
      en: 'More → AI Oversight',
    },
    description: {
      es: 'Consulta trazas de decisión, árbol de spans, replay determinista, plantillas Factory y canales sandbox.',
      en: 'Inspect AI decision traces, span trees, deterministic replay, Factory templates, and sandbox channels.',
    },
    recognizedPhrases: [
      'supervision de ia',
      'supervision ia',
      'ai oversight',
      'traza',
      'trazas',
      'trace',
      'traces',
      'replay',
      'factory',
      'plantilla',
      'plantillas',
      'sandbox',
      'buzon',
      'mailbox',
      'voz',
      'voice',
      'ivr',
      'agentes',
    ],
    inferParams: (nq) => {
      if (/\b(factory|plantilla|plantillas|template)\b/.test(nq)) {
        return { aiSubTab: 'factory' };
      }
      if (/\b(sandbox|buzon|mailbox|voz|voice|ivr)\b/.test(nq)) {
        return { aiSubTab: 'sandbox' };
      }
      return { aiSubTab: 'traces' };
    },
    checkPermission: (session) => {
      if (!canViewTraces(session.role)) {
        return {
          allowed: false,
          reasonEs: `Tu rol (${session.role}) no tiene permiso para consultar Supervisión de IA ni trazas.`,
          reasonEn: `Your role (${session.role}) does not have permission to view AI Oversight or traces.`,
        };
      }
      return { allowed: true, reasonEs: '', reasonEn: '' };
    },
    open: (controllers, params) => {
      controllers.openAiOversight({
        traceId: params?.traceId,
        auditId: params?.auditId,
        subTab: params?.aiSubTab ?? 'traces',
      });
    },
  },
  {
    id: 'support_tickets',
    name: {
      es: 'Tickets de soporte y central',
      en: 'Support & Central Tickets',
    },
    pathLabel: {
      es: 'Más → Tickets de soporte y central',
      en: 'More → Support & Central Tickets',
    },
    description: {
      es: 'Crea y da seguimiento a tickets con Central Operations, rectificaciones y respuestas en vivo.',
      en: 'Open and track support tickets, billing rectifications, and live Central Operations replies.',
    },
    recognizedPhrases: [
      'support ticket',
      'support tickets',
      'central tickets',
      'central ticket',
      'ticket de soporte',
      'tickets de soporte',
      'mis tickets',
      'help desk',
      'support desk',
      'support',
      'soporte',
    ],
    inferParams: () => ({}),
    checkPermission: () => ({ allowed: true, reasonEs: '', reasonEn: '' }),
    open: (controllers, params) => {
      controllers.openSupportTickets?.({ ticketId: params?.ticketId });
    },
  },
  {
    id: 'watchdog_center',
    name: {
      es: 'Centro Watchdog',
      en: 'Watchdog Center',
    },
    pathLabel: {
      es: 'Más → Watchdog Center',
      en: 'More → Watchdog Center',
    },
    description: {
      es: 'Configura vigilancias de peso diario, consulta alertas autónomas y salta directo a los pesajes vinculados.',
      en: 'Manage daily weight watchdog rules, review autonomous threshold alerts, and inspect linked weight tickets.',
    },
    recognizedPhrases: [
      'watchdog center',
      'watchdog',
      'vigilancia',
      'vigilancias',
      'alerta de peso',
      'alertas de peso',
      'weight alert',
      'weight alerts',
      'weight watchdog',
      'centroid watchdog',
    ],
    inferParams: () => ({}),
    checkPermission: () => ({ allowed: true, reasonEs: '', reasonEn: '' }),
    open: (controllers, params) => {
      controllers.openWatchdogCenter?.({ siteId: params?.siteId });
    },
  },
];

export function getDestinationById(id: AssistantDestinationId): AssistantDestination {
  return ASSISTANT_DESTINATIONS.find((d) => d.id === id) ?? ASSISTANT_DESTINATIONS[0]!;
}
