import type { PrescriptionPayload } from '../../database/schema/clinical-documents.js';
import { deliveredOnSignature } from '../document-signing/document-signing.service.js';

export const withheldUntilSigned = (kind: string, payload: unknown, signatureStatus: string) =>
  deliveredOnSignature(kind, payload) && signatureStatus !== 'signed';

export const withheldContent = ({ type }: Pick<PrescriptionPayload, 'type'>) => ({ type, items: [] });
