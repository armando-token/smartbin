// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type {
  EmissionFactor,
  EsgFramework,
  MassDiversionSummary,
  ReportTotalsDiff,
  Sb253Category5Summary,
  WeightTicket,
} from '../../contracts/index.ts';
import { WEIGHT_ROUNDING_POLICY } from '../../domain/index.ts';

export const SYNTHETIC_WATERMARK_LABEL = 'SYNTHETIC_QUALIFICATION_ONLY';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInput {
  readonly name: string;
  readonly content: string | Uint8Array;
}

export interface BuiltZipArchive {
  readonly buffer: Buffer;
  readonly sha256: string;
  readonly entries: ReadonlyArray<{
    readonly name: string;
    readonly uncompressed_bytes: number;
    readonly compressed_bytes: number;
    readonly crc32: number;
  }>;
}

// Fixed DOS timestamp (2026-01-01 00:00:00) for deterministic reproducible ZIP digests
const DETERMINISTIC_DOS_TIME = 0x0000;
const DETERMINISTIC_DOS_DATE = 0x5c21;

export function buildZipArchive(entries: readonly ZipEntryInput[]): BuiltZipArchive {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  const summaryEntries: Array<{
    readonly name: string;
    readonly uncompressed_bytes: number;
    readonly compressed_bytes: number;
    readonly crc32: number;
  }> = [];

  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf =
      typeof entry.content === 'string'
        ? Buffer.from(entry.content, 'utf8')
        : Buffer.from(entry.content);
    const crc = crc32(rawBuf);
    const deflated = deflateRawSync(rawBuf);
    const useDeflate = deflated.length < rawBuf.length;
    const compMethod = useDeflate ? 8 : 0;
    const dataBuf = useDeflate ? deflated : rawBuf;

    // Local File Header (30 bytes + filename)
    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(compMethod, 8);
    lfh.writeUInt16LE(DETERMINISTIC_DOS_TIME, 10);
    lfh.writeUInt16LE(DETERMINISTIC_DOS_DATE, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len
    nameBuf.copy(lfh, 30);

    localParts.push(lfh, dataBuf);

    // Central Directory Header (46 bytes + filename)
    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8
    cdh.writeUInt16LE(compMethod, 10);
    cdh.writeUInt16LE(DETERMINISTIC_DOS_TIME, 12);
    cdh.writeUInt16LE(DETERMINISTIC_DOS_DATE, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk start
    cdh.writeUInt16LE(0, 36); // internal attrs
    cdh.writeUInt32LE(0, 38); // external attrs
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);

    centralParts.push(cdh);
    offset += lfh.length + dataBuf.length;

    summaryEntries.push({
      name: entry.name,
      uncompressed_bytes: rawBuf.length,
      compressed_bytes: dataBuf.length,
      crc32: crc,
    });
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const fullBuffer = Buffer.concat([...localParts, centralDirBuf, eocd]);
  const sha256 = createHash('sha256').update(fullBuffer).digest('hex');

  return {
    buffer: fullBuffer,
    sha256,
    entries: summaryEntries,
  };
}

export function readZipEntries(archiveBuffer: Buffer): Record<string, Buffer> {
  const out: Record<string, Buffer> = {};
  let pos = 0;
  while (pos + 30 <= archiveBuffer.length) {
    const sig = archiveBuffer.readUInt32LE(pos);
    if (sig !== 0x04034b50) break;
    const compMethod = archiveBuffer.readUInt16LE(pos + 8);
    const compSize = archiveBuffer.readUInt32LE(pos + 18);
    const nameLen = archiveBuffer.readUInt16LE(pos + 26);
    const extraLen = archiveBuffer.readUInt16LE(pos + 28);
    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    const name = archiveBuffer.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const compressed = archiveBuffer.subarray(dataStart, dataEnd);
    out[name] = compMethod === 8 ? inflateRawSync(compressed) : Buffer.from(compressed);
    pos = dataEnd;
  }
  return out;
}

export interface ExportObjectHashRef {
  readonly object_id: string;
  readonly sha256: string;
  readonly filename?: string;
  readonly purpose?: string;
}

export interface ExportPriorRevisionRef {
  readonly prior_export_id: string;
  readonly prior_revision_number: number;
  readonly prior_package_sha256: string;
  readonly diff_from_prior: ReportTotalsDiff | Record<string, unknown> | null;
}

export interface ReportExportZipParams {
  readonly summaryMarkdown: string;
  readonly factsCsv: string;
  readonly manifest: Record<string, unknown>;
  readonly coverage: Record<string, unknown>;
  readonly framework_template?: Record<string, unknown>;
  readonly facts_json?: readonly Record<string, unknown>[];
  readonly missing_pending_breakdown?: Record<string, unknown>;
  readonly factor_provenance?: readonly Record<string, unknown>[];
  readonly authorized_object_hashes?: readonly ExportObjectHashRef[];
  readonly prior_revision?: ExportPriorRevisionRef | null;
  readonly is_synthetic?: boolean;
  readonly watermark_label?: string;
  readonly extraEntries?: readonly ZipEntryInput[];
}

export function buildReportExportZip(params: ReportExportZipParams): BuiltZipArchive {
  const isSynthetic =
    params.is_synthetic === true ||
    params.manifest.is_synthetic_org === true ||
    params.manifest.contains_synthetic_factors === true ||
    Boolean(params.watermark_label);
  const watermark = isSynthetic
    ? (params.watermark_label ?? SYNTHETIC_WATERMARK_LABEL)
    : null;

  const summaryContent =
    watermark && !params.summaryMarkdown.includes(watermark)
      ? `> **WATERMARK: ${watermark}** — Not valid for official regulatory filing.\n\n${params.summaryMarkdown}`
      : params.summaryMarkdown;

  const manifestPayload: Record<string, unknown> = {
    ...params.manifest,
    ...(watermark ? { watermark, is_synthetic_export: true } : {}),
    ...(params.authorized_object_hashes
      ? { authorized_object_hashes: params.authorized_object_hashes }
      : {}),
    ...(params.prior_revision
      ? {
          prior_export_id: params.prior_revision.prior_export_id,
          prior_revision_number: params.prior_revision.prior_revision_number,
          prior_package_sha256: params.prior_revision.prior_package_sha256,
          diff_from_prior: params.prior_revision.diff_from_prior,
        }
      : {}),
  };

  const entries: ZipEntryInput[] = [
    { name: 'summary.md', content: summaryContent },
    { name: 'facts.csv', content: params.factsCsv },
    { name: 'manifest.json', content: `${JSON.stringify(manifestPayload, null, 2)}\n` },
    { name: 'coverage.json', content: `${JSON.stringify(params.coverage, null, 2)}\n` },
  ];

  if (params.framework_template) {
    entries.push({
      name: 'framework_template.json',
      content: `${JSON.stringify(params.framework_template, null, 2)}\n`,
    });
  }
  if (params.facts_json) {
    entries.push({
      name: 'facts.json',
      content: `${JSON.stringify(params.facts_json, null, 2)}\n`,
    });
  }
  if (params.missing_pending_breakdown) {
    entries.push({
      name: 'missing_pending.json',
      content: `${JSON.stringify(params.missing_pending_breakdown, null, 2)}\n`,
    });
  }
  if (params.factor_provenance) {
    entries.push({
      name: 'factors_methods.json',
      content: `${JSON.stringify(params.factor_provenance, null, 2)}\n`,
    });
  }
  if (params.authorized_object_hashes) {
    entries.push({
      name: 'object_hashes.json',
      content: `${JSON.stringify(params.authorized_object_hashes, null, 2)}\n`,
    });
  }
  if (params.prior_revision) {
    entries.push({
      name: 'revision_diff.json',
      content: `${JSON.stringify(params.prior_revision, null, 2)}\n`,
    });
  }
  if (watermark) {
    entries.push({
      name: 'WATERMARK.txt',
      content: `${watermark}\nGenerated with synthetic/demo qualification inputs or factors.\n`,
    });
  }

  if (params.extraEntries) {
    entries.push(...params.extraEntries);
  }

  return buildZipArchive(entries);
}

export interface FrameworkReportZipPackageInput {
  readonly report_id: string;
  readonly org_id: string;
  readonly org_name: string;
  readonly is_synthetic: boolean;
  readonly site_id: string | null;
  readonly framework: EsgFramework;
  readonly period_start: string;
  readonly period_end: string;
  readonly revision_number: number;
  readonly tickets: readonly WeightTicket[];
  readonly mass_diversion: MassDiversionSummary;
  readonly sb253_cat5?: Sb253Category5Summary | null;
  readonly framework_evaluation: Record<string, unknown>;
  readonly factors?: readonly EmissionFactor[];
  readonly authorized_object_hashes?: readonly ExportObjectHashRef[];
  readonly prior_revision?: ExportPriorRevisionRef | null;
}

export interface FrameworkReportZipPackageResult {
  readonly zip: BuiltZipArchive;
  readonly summary_markdown: string;
  readonly facts_csv: string;
  readonly manifest: Record<string, unknown>;
  readonly coverage: Record<string, unknown>;
  readonly watermark: string | null;
}

function csvEscape(val: string | number | boolean | null | undefined): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildFrameworkReportZipPackage(
  input: FrameworkReportZipPackageInput
): FrameworkReportZipPackageResult {
  const containsSyntheticFactors = Boolean(input.sb253_cat5?.contains_synthetic_factors);
  const isSyntheticExport = input.is_synthetic || containsSyntheticFactors;
  const watermark = isSyntheticExport ? SYNTHETIC_WATERMARK_LABEL : null;

  const factsJson = input.tickets.map((t) => ({
    ticket_id: t.id,
    ticket_number: t.ticket_number,
    site_id: t.site_id,
    transfer_date: t.transfer_date,
    hauler_name: t.hauler_name,
    hauler_account_number: t.hauler_account_number ?? null,
    stream: t.stream,
    material_code: t.material_code,
    raw_weight: t.raw_weight,
    raw_unit: t.raw_unit,
    normalized_kg: t.normalized_kg,
    normalized_kg_exact: t.normalized_kg_exact ?? String(t.normalized_kg),
    allocation_method: t.allocation_method,
    declared_destination: t.declared_destination ?? null,
    verified_destination: t.verified_destination ?? (t.destination_verified ? t.destination_facility : null),
    verified_treatment: t.verified_treatment ?? null,
    destination_verified: t.destination_verified,
    ticket_status: t.ticket_status ?? (t.destination_verified ? 'verified' : 'pending_destination'),
    object_id: t.object_id ?? null,
    destination_evidence_object_id: t.destination_evidence_object_id ?? null,
    dedupe_fingerprint: t.dedupe_fingerprint,
  }));

  const factsCsvHeader = [
    'ticket_id',
    'ticket_number',
    'transfer_date',
    'stream',
    'material_code',
    'raw_weight',
    'raw_unit',
    'normalized_kg',
    'normalized_kg_exact',
    'allocation_method',
    'declared_destination',
    'verified_destination',
    'verified_treatment',
    'destination_verified',
    'ticket_status',
    'object_id',
    'dedupe_fingerprint',
  ].join(',');

  const factsCsvRows = factsJson.map((row) =>
    [
      csvEscape(row.ticket_id),
      csvEscape(row.ticket_number),
      csvEscape(row.transfer_date),
      csvEscape(row.stream),
      csvEscape(row.material_code),
      csvEscape(row.raw_weight),
      csvEscape(row.raw_unit),
      csvEscape(row.normalized_kg),
      csvEscape(row.normalized_kg_exact),
      csvEscape(row.allocation_method),
      csvEscape(row.declared_destination),
      csvEscape(row.verified_destination),
      csvEscape(row.verified_treatment),
      csvEscape(row.destination_verified),
      csvEscape(row.ticket_status),
      csvEscape(row.object_id),
      csvEscape(row.dedupe_fingerprint),
    ].join(',')
  );

  const factsCsv = `${factsCsvHeader}\n${factsCsvRows.join('\n')}\n`;

  const missingPendingBreakdown: Record<string, unknown> = {
    valid_kg: input.mass_diversion.valid_kg ?? input.mass_diversion.total_kg,
    duplicate_kg: input.mass_diversion.duplicate_kg ?? 0,
    estimated_kg: input.mass_diversion.estimated_kg ?? 0,
    verified_destination_kg: input.mass_diversion.verified_destination_kg ?? 0,
    pending_destination_kg: input.mass_diversion.pending_destination_kg ?? 0,
    coverage_pct: input.mass_diversion.coverage_pct ?? 0,
    verified_destination_diversion_pct:
      input.mass_diversion.verified_destination_diversion_pct ?? null,
    certified_diversion_pct: input.mass_diversion.certified_diversion_pct,
    missing_evidence_reasons: input.mass_diversion.coverage.missing_evidence_reasons,
    sb253_verified_treatment_kg: input.sb253_cat5?.verified_treatment_kg ?? 0,
    sb253_pending_treatment_kg: input.sb253_cat5?.pending_treatment_kg ?? 0,
    sb253_coverage_pct: input.sb253_cat5?.coverage_pct ?? 0,
    sb253_pending_transfers: input.sb253_cat5?.pending_transfers ?? [],
    incomplete_series_indicator:
      (input.framework_evaluation.incomplete_series_indicator as string | null | undefined) ?? null,
  };

  const factorProvenance = (input.factors ?? []).map((f) => ({
    factor_id: f.id,
    material_code: f.material_code,
    treatment: f.treatment,
    factor_kgco2e_per_tonne: f.factor_kgco2e_per_tonne,
    unit: f.unit,
    source_name: f.source_name,
    source_year: f.source_year,
    effective_from: f.effective_from,
    effective_to: f.effective_to,
    is_synthetic: f.is_synthetic,
    rounding_policy: WEIGHT_ROUNDING_POLICY,
  }));

  const summaryLines = [
    `# VeriWaste OS ESG / Zero Waste Report (${input.framework})`,
    `- Organization: ${input.org_name} (${isSyntheticExport ? SYNTHETIC_WATERMARK_LABEL : 'LIVE'})`,
    `- Period: ${input.period_start} to ${input.period_end}`,
    `- Revision: ${input.revision_number}`,
    `- Valid Mass: ${input.mass_diversion.valid_kg ?? input.mass_diversion.total_kg} kg (Duplicates Excluded: ${input.mass_diversion.duplicate_kg ?? 0} kg)`,
    `- Verified Destination Mass: ${input.mass_diversion.verified_destination_kg ?? 0} kg | Pending Destination Mass: ${input.mass_diversion.pending_destination_kg ?? 0} kg | Coverage: ${input.mass_diversion.coverage_pct ?? 0}%`,
    `- Verified Destination Diversion %: ${input.mass_diversion.verified_destination_diversion_pct ?? 'N/A'}`,
    `- Certified Period Diversion %: ${input.mass_diversion.certified_diversion_pct ?? 'INCOMPLETE (OMITTED)'}`,
  ];
  if (input.sb253_cat5) {
    summaryLines.push(
      `- SB 253 Cat 5 Emissions: ${input.sb253_cat5.total_kg_co2e} kgCO2e (pending_treatment_kg=${input.sb253_cat5.pending_treatment_kg ?? 0}, synthetic_factors=${input.sb253_cat5.contains_synthetic_factors})`
    );
  }
  if (input.prior_revision) {
    summaryLines.push(
      `- Prior Revision: rev ${input.prior_revision.prior_revision_number} (${input.prior_revision.prior_package_sha256})`
    );
  }

  const summaryMarkdown = `${summaryLines.join('\n')}\n`;

  const manifest: Record<string, unknown> = {
    report_id: input.report_id,
    org_id: input.org_id,
    site_id: input.site_id,
    framework: input.framework,
    period_start: input.period_start,
    period_end: input.period_end,
    revision_number: input.revision_number,
    is_synthetic_org: input.is_synthetic,
    contains_synthetic_factors: containsSyntheticFactors,
    official_export_blocked: Boolean(input.sb253_cat5?.official_export_blocked),
    rounding_policy: WEIGHT_ROUNDING_POLICY,
    ...(watermark ? { watermark } : {}),
  };

  const coverage = input.mass_diversion.coverage as unknown as Record<string, unknown>;

  const zip = buildReportExportZip({
    summaryMarkdown,
    factsCsv,
    manifest,
    coverage,
    framework_template: {
      framework: input.framework,
      ...input.framework_evaluation,
    },
    facts_json: factsJson,
    missing_pending_breakdown: missingPendingBreakdown,
    factor_provenance: factorProvenance,
    authorized_object_hashes: input.authorized_object_hashes ?? [],
    prior_revision: input.prior_revision ?? null,
    is_synthetic: isSyntheticExport,
    watermark_label: watermark ?? undefined,
  });

  return {
    zip,
    summary_markdown: summaryMarkdown,
    facts_csv: factsCsv,
    manifest,
    coverage,
    watermark,
  };
}
