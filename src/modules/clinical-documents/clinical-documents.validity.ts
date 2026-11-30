import type { ClinicalDocumentPayload, PrescriptionPayload } from '../../database/schema/clinical-documents.js';
import { addCivilDays, civilDateIn, CLINIC_TIME_ZONE } from '../../lib/time.js';
import { PRESCRIPTION_VALIDITY_DAYS } from './clinical-documents.model.js';

export function validUntilOf(payload: ClinicalDocumentPayload, issuedAt: Date): string | null {
  const days = PRESCRIPTION_VALIDITY_DAYS[(payload as PrescriptionPayload).type];
  if (days === null) return null;
  return addCivilDays(civilDateIn(CLINIC_TIME_ZONE, issuedAt), days - 1);
}
