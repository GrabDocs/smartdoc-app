/**
 * Client-side mirror of the send route's signer check
 * (validate_each_signer_has_assignment): when an envelope has field
 * assignments, every signer needs at least one, on any document.
 * A signer does not need a field on every document.
 */

export type AssignmentCoverageRow = {
  recipient_id?: number | null;
};

export type SignerCoverageRow = {
  id: number;
  email: string;
  name?: string | null;
};

export type AssignmentCoverageResult =
  | { ok: true }
  | { ok: false; message: string; missingEmails: string[] };

function signerLabel(s: SignerCoverageRow): string {
  return (s.name && s.name.trim()) || s.email || `Signer #${s.id}`;
}

/** Signers who have nothing to fill in or sign. */
export function signersWithoutFields<T extends SignerCoverageRow>(
  signers: T[],
  assignments: AssignmentCoverageRow[]
): T[] {
  return signers.filter((s) => !assignments.some((a) => a.recipient_id === s.id));
}

/**
 * Returns an error when a field has no signer or a signer has no fields.
 * Envelopes without any assignments are acknowledge-only and skip this,
 * matching the backend.
 */
export function validateSignerFieldCoverage(
  signers: SignerCoverageRow[],
  assignments: AssignmentCoverageRow[]
): AssignmentCoverageResult {
  if (!signers.length) {
    return { ok: false, message: 'Add at least one signer before continuing.', missingEmails: [] };
  }
  if (!assignments.length) {
    return { ok: true };
  }

  const unassignedFields = assignments.filter((a) => a.recipient_id == null || a.recipient_id === 0);
  if (unassignedFields.length) {
    return {
      ok: false,
      message: `${unassignedFields.length} field(s) still need a signer.`,
      missingEmails: [],
    };
  }

  const missing = signersWithoutFields(signers, assignments);
  if (!missing.length) return { ok: true };
  return {
    ok: false,
    message: `Every signer needs at least one field. Still missing fields for:\n${missing.map(signerLabel).join('\n')}`,
    missingEmails: missing.map((s) => s.email),
  };
}
