import { IntegrationClient, isDeliveryFailure, type DeliveryFailure } from '../lib/integration-client.js';
import {
  resultReceiptSchema,
  worklistSchema,
  type ResultInput,
  type ResultReceipt,
  type Worklist,
} from '../modules/lab-integration/lab-integration.model.js';

type Publication = ResultReceipt['outcome'] | DeliveryFailure;

export class LabClient extends IntegrationClient {
  worklist(date: string): Promise<Worklist> {
    return this.read(`/api/integrations/lab/worklist?date=${date}`, worklistSchema, 'Worklist');
  }

  async publish(result: ResultInput): Promise<Publication> {
    const delivery = await this.deliver('/api/integrations/lab/results', result, resultReceiptSchema);
    return isDeliveryFailure(delivery) ? delivery : delivery.outcome;
  }
}
