// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

export type TicketDuplicateClassification =
  | 'unique'
  | 'rejected_duplicate'
  | 'excluded_duplicate'
  | 'needs_review';

export interface TicketIdentityRecord {
  readonly id?: string;
  readonly sha256?: string | null;
  readonly hauler_account_number?: string | null;
  readonly hauler_name?: string | null;
  readonly facility?: string | null;
  readonly transfer_date: string;
  readonly ticket_number: string;
  readonly normalized_kg?: number | null;
  readonly material_code?: string | null;
}

export interface TicketDuplicateClassificationResult {
  readonly classification: TicketDuplicateClassification;
  readonly duplicate_of_id: string | null;
  readonly reason: string;
}

function normToken(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function classifyTicketDuplicate(
  candidate: TicketIdentityRecord,
  existingTickets: readonly TicketIdentityRecord[]
): TicketDuplicateClassificationResult {
  const candSha = candidate.sha256 ? candidate.sha256.trim().toLowerCase() : null;

  // 1. Byte-exact SHA-256 duplicate -> rejected_duplicate
  if (candSha) {
    const exactMatch = existingTickets.find(
      (ex) => ex.sha256 && ex.sha256.trim().toLowerCase() === candSha
    );
    if (exactMatch) {
      return {
        classification: 'rejected_duplicate',
        duplicate_of_id: exactMatch.id ?? null,
        reason: 'EXACT_SHA256_DUPLICATE',
      };
    }
  }

  const candTicket = normToken(candidate.ticket_number);
  const candDate = normToken(candidate.transfer_date);
  const candAccount = normToken(candidate.hauler_account_number);
  const candHauler = normToken(candidate.hauler_name);
  const candFacility = normToken(candidate.facility);

  for (const ex of existingTickets) {
    const exTicket = normToken(ex.ticket_number);
    const exDate = normToken(ex.transfer_date);

    // Different ticket_number or different transfer_date => distinct ticket
    if (candTicket !== exTicket || candDate !== exDate) {
      continue;
    }

    const exAccount = normToken(ex.hauler_account_number);
    const exHauler = normToken(ex.hauler_name);
    const exFacility = normToken(ex.facility);

    // Explicit distinct hauler_account_number => legitimate ticket_number reuse (ZW-02)
    if (candAccount && exAccount && candAccount !== exAccount) {
      continue;
    }

    // Explicit distinct hauler_name when accounts aren't both identical => legitimate reuse (ZW-02)
    if (!candAccount && !exAccount && candHauler && exHauler && candHauler !== exHauler) {
      continue;
    }
    if (candHauler && exHauler && candHauler !== exHauler && (!candAccount || !exAccount)) {
      continue;
    }

    // Explicit distinct facility => legitimate reuse
    if (candFacility && exFacility && candFacility !== exFacility) {
      continue;
    }

    const hasDiscriminatingScope =
      Boolean((candAccount && exAccount && candAccount === exAccount) ||
        (candHauler && exHauler && candHauler === exHauler)) &&
      Boolean(candFacility && exFacility ? candFacility === exFacility : !candFacility && !exFacility);

    // If both accounts/haulers match and facility matches (or both omitted with matching hauler),
    // same (hauler_account, facility, date, ticket_number) => transcoded/re-photo excluded_duplicate (ZW-01)
    if (hasDiscriminatingScope) {
      return {
        classification: 'excluded_duplicate',
        duplicate_of_id: ex.id ?? null,
        reason: 'TRANSCODED_OR_REPHOTO_SAME_TICKET_IDENTITY',
      };
    }

    // Scope missing on one side so we cannot safely discriminate (ZW-02)
    return {
      classification: 'needs_review',
      duplicate_of_id: ex.id ?? null,
      reason: 'AMBIGUOUS_TICKET_SCOPE_REQUIRES_REVIEW',
    };
  }

  return {
    classification: 'unique',
    duplicate_of_id: null,
    reason: 'UNIQUE_TICKET_IDENTITY',
  };
}
