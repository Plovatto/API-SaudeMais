import { IntegrationClient, isDeliveryFailure, type DeliveryFailure } from '../lib/integration-client.js';
import {
  signatureReceiptSchema,
  signatureRequestsSchema,
  type SignatureInput,
  type SignatureReceipt,
  type SignatureRequests,
} from '../modules/document-signing/document-signing.model.js';

type Submission = SignatureReceipt['outcome'] | DeliveryFailure;

export class SignClient extends IntegrationClient {
  requests(limit: number, after?: string): Promise<SignatureRequests> {
    const query = new URLSearchParams({ limit: String(limit), ...(after ? { after } : {}) });
    return this.read(`/api/integrations/signature/requests?${query.toString()}`, signatureRequestsSchema, 'Signature queue');
  }

  async submit(signature: SignatureInput): Promise<Submission> {
    const delivery = await this.deliver('/api/integrations/signature/signatures', signature, signatureReceiptSchema);
    return isDeliveryFailure(delivery) ? delivery : delivery.outcome;
  }
}
