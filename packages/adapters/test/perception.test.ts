import { describe, expect, it } from 'vitest';
import {
  checkScaleTicketBalance,
  classifyArtifactKind,
  classifyTicketDuplicate,
  parseScaleDisplayReading,
  reconcileVoiceAndDocument,
} from '../src/index.js';

describe('Perception: Artifact Classification, Scale Balance, Voice/Doc Contradiction & Dedup', () => {
  it('classifies artifact kind with ROI, abstains on poor quality, and processes legible captures even when operator mode differs', () => {
    const scaleRead = classifyArtifactKind({
      ocr_text: 'NET WT 260 lb',
      operator_selected_kind: 'container',
      quality_status: 'ok',
    });
    expect(scaleRead.detected_kind).toBe('scale_display');
    expect(scaleRead.operator_mode_mismatch).toBe(true);
    expect(scaleRead.should_process).toBe(true);
    expect(scaleRead.abstained).toBe(false);
    expect(scaleRead.roi_bbox).not.toBeNull();

    const singleScaleGross = classifyArtifactKind({
      ocr_text: 'GROSS 380 lb',
      operator_selected_kind: 'scale_display',
    });
    expect(singleScaleGross.detected_kind).toBe('scale_display');
    expect(singleScaleGross.should_process).toBe(true);

    const ticketRead = classifyArtifactKind({
      ocr_text: 'WEIGHT TICKET #WT-101 Hauler: Recology Gross 380 lb Tare 120 lb Net 260 lb',
      operator_selected_kind: 'weight_ticket',
    });
    expect(ticketRead.detected_kind).toBe('weight_ticket');
    expect(ticketRead.operator_mode_mismatch).toBe(false);

    const blurry = classifyArtifactKind({
      ocr_text: '260 lb',
      quality_status: 'blurry',
    });
    expect(blurry.abstained).toBe(true);
    expect(blurry.should_process).toBe(false);
    expect(blurry.abstention_reason).toBe('UNREADABLE_QUALITY_BLURRY');
  });

  it('requires unit on scale display (CAM-05) and verifies VW-CAM-01 gross-tare-net balance with 7-decimal kg precision (CAM-06)', () => {
    const missingUnit = parseScaleDisplayReading({ text: 'WT: 260' });
    expect(missingUnit.status).toBe('needs_review');
    expect(missingUnit.raw_value).toBe('260');
    expect(missingUnit.raw_unit).toBeNull();
    expect(missingUnit.normalized_kg).toBeNull();
    expect(missingUnit.review_reason).toBe('MISSING_WEIGHT_UNIT');
    expect(missingUnit.auto_confirmed).toBe(false);

    const validDisplay = parseScaleDisplayReading({ text: 'NET 260 lb' });
    expect(validDisplay.status).toBe('proposed');
    expect(validDisplay.raw_unit).toBe('lb');
    expect(validDisplay.normalized_kg).toBe(117.9340162);
    expect(validDisplay.normalized_kg_exact).toBe('117.9340162');
    expect(validDisplay.weight_kind).toBe('net');
    expect(validDisplay.auto_confirmed).toBe(false);

    const datedPrefix = parseScaleDisplayReading({ text: '2026-12-02 Scale #2: 260 lb' });
    expect(datedPrefix.status).toBe('proposed');
    expect(datedPrefix.numeric_value).toBe(260);
    expect(datedPrefix.raw_unit).toBe('lb');

    const negativeReading = parseScaleDisplayReading({ text: '-50 lb' });
    expect(negativeReading.status).toBe('abstained');
    expect(negativeReading.review_reason).toBe('INVALID_SCALE_NUMERIC_VALUE');

    const balanced = checkScaleTicketBalance({
      gross: 380,
      tare: 120,
      net: 260,
      unit: 'lb',
    });
    expect(balanced.valid).toBe(true);
    expect(balanced.status).toBe('proposed');
    expect(balanced.net_kg).toBe(117.9340162);
    expect(balanced.net_kg_exact).toBe('117.9340162');

    const incompatible = checkScaleTicketBalance({
      gross: 380,
      tare: 120,
      net: 300,
      unit: 'lb',
    });
    expect(incompatible.valid).toBe(false);
    expect(incompatible.status).toBe('contradictory');
    expect(incompatible.discrepancy).toBe(40);
    expect(incompatible.reason).toBe('SCALE_TICKET_BALANCE_MISMATCH');
  });

  it('detects VW-CAM-02 voice/document contradiction and extracts declared_destination as unverified (CAM-07, ZW-05)', () => {
    const rec = reconcileVoiceAndDocument({
      voice_transcript: 'Peso neto doscientos sesenta kilos destino Recology Pier 96',
      document_reading: {
        value: 260,
        unit: 'lb',
        source_ref: { artifact_id: 'art-ticket-1', page: 1 },
      },
      voice_source_ref: { artifact_id: 'art-audio-1', offset_ms: 1200 },
    });

    expect(rec.status).toBe('contradictory');
    expect(rec.requires_human_review).toBe(true);
    expect(rec.auto_confirmed).toBe(false);
    expect(rec.voice_reading.value).toBe(260);
    expect(rec.voice_reading.unit).toBe('kg');
    expect(rec.document_reading?.unit).toBe('lb');
    expect(rec.contradiction_details?.voice_source.unit).toBe('kg');
    expect(rec.contradiction_details?.document_source?.unit).toBe('lb');
    expect(rec.declared_destination).toBe('Recology Pier 96');
    expect(rec.destination_status).toBe('pending_destination');
    expect(rec.destination_verified).toBe(false);
  });

  it('distinguishes sha256 duplicate, transcoded ticket duplicate, and legitimate ticket_number reuse across haulers (ZW-01, ZW-02)', () => {
    const existing = [
      {
        id: 'wt-orig-1',
        sha256: 'a'.repeat(64),
        hauler_account_number: 'ACCT-100',
        hauler_name: 'Recology SF',
        facility: 'Pier 96 MRF',
        transfer_date: '2026-10-15',
        ticket_number: 'TK-500',
      },
    ];

    // Exact sha256 -> rejected_duplicate
    const exactDup = classifyTicketDuplicate(
      {
        sha256: 'a'.repeat(64),
        hauler_account_number: 'ACCT-100',
        hauler_name: 'Recology SF',
        facility: 'Pier 96 MRF',
        transfer_date: '2026-10-15',
        ticket_number: 'TK-500',
      },
      existing
    );
    expect(exactDup.classification).toBe('rejected_duplicate');
    expect(exactDup.duplicate_of_id).toBe('wt-orig-1');

    // Different sha256 (transcoded/re-photographed) same (account, facility, date, ticket_number) -> excluded_duplicate
    const transcodedDup = classifyTicketDuplicate(
      {
        sha256: 'b'.repeat(64),
        hauler_account_number: 'ACCT-100',
        hauler_name: 'Recology SF',
        facility: 'Pier 96 MRF',
        transfer_date: '2026-10-15',
        ticket_number: 'TK-500',
      },
      existing
    );
    expect(transcodedDup.classification).toBe('excluded_duplicate');
    expect(transcodedDup.duplicate_of_id).toBe('wt-orig-1');

    // Same ticket_number across distinct hauler account -> unique (legitimate reuse)
    const distinctHauler = classifyTicketDuplicate(
      {
        sha256: 'c'.repeat(64),
        hauler_account_number: 'ACCT-200',
        hauler_name: 'GreenWaste',
        facility: 'Pier 96 MRF',
        transfer_date: '2026-10-15',
        ticket_number: 'TK-500',
      },
      existing
    );
    expect(distinctHauler.classification).toBe('unique');
    expect(distinctHauler.duplicate_of_id).toBeNull();

    // Ambiguous missing hauler scope on same ticket_number & date -> needs_review
    const ambiguous = classifyTicketDuplicate(
      {
        sha256: 'd'.repeat(64),
        transfer_date: '2026-10-15',
        ticket_number: 'TK-500',
      },
      existing
    );
    expect(ambiguous.classification).toBe('needs_review');
  });
});
