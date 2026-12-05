import { describe, expect, it } from 'vitest';
import {
  checkScaleTicketBalance,
  parseScaleDisplayReading,
  reconcileVoiceAndDocument,
} from '../src/index.js';

describe('Gate 2 Challenger Regressions: Perception scale & voice/document reconciliation', () => {
  it('rejects negative net weight and net > gross when tare is omitted in checkScaleTicketBalance', () => {
    const negNet = checkScaleTicketBalance({ net: -50, unit: 'lb' });
    expect(negNet.valid).toBe(false);
    expect(negNet.status).toBe('contradictory');
    expect(negNet.net_kg).toBeNull();

    const netExceedsGross = checkScaleTicketBalance({ gross: 100, net: 260, unit: 'lb' });
    expect(netExceedsGross.valid).toBe(false);
    expect(netExceedsGross.status).toBe('contradictory');
    expect(netExceedsGross.net_kg).toBeNull();
  });

  it('extracts 260 lb instead of prefix label digit in parseScaleDisplayReading ("Scale 1: 260 lb")', () => {
    const res = parseScaleDisplayReading({ text: 'Scale 1: 260 lb' });
    expect(res.status).toBe('proposed');
    expect(res.numeric_value).toBe(260);
    expect(res.raw_unit).toBe('lb');
    expect(res.normalized_kg).toBe(117.9340162);
  });

  it('accepts equivalent normalized mass across compatible weight units in reconcileVoiceAndDocument (1000 lb vs 453.592 kg)', () => {
    const res = reconcileVoiceAndDocument({
      voice_transcript: 'Net weight 1000 lb',
      document_reading: { value: 453.592, unit: 'kg' },
    });
    expect(res.status).toBe('proposed');
    expect(res.contradiction_details).toBeNull();
  });

  it('does not misparse street abbreviation "500 St" as 500 short_ton in voice transcript', () => {
    const res = reconcileVoiceAndDocument({
      voice_transcript: 'Delivered to 500 St Jude Way, net weight 260 lb',
      document_reading: { value: 260, unit: 'lb' },
    });
    expect(res.voice_reading.value).toBe(260);
    expect(res.voice_reading.unit).toBe('lb');
    expect(res.status).toBe('proposed');
  });
});
