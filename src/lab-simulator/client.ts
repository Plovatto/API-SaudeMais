import { IntegrationClient, isDeliveryFailure, type DeliveryFailure } from '../lib/integration-client.js';
import {
  imageUploadSchema,
  resultReceiptSchema,
  worklistSchema,
  type ResultImageInput,
  type ResultInput,
  type ResultReceipt,
  type Worklist,
} from '../modules/lab-integration/lab-integration.model.js';

import type { GeneratedImage } from './images.js';

const IMAGE_TYPE = 'image/png';

type Publication = ResultReceipt['outcome'] | DeliveryFailure;

export class LabClient extends IntegrationClient {
  worklist(date: string): Promise<Worklist> {
    return this.read(`/api/integrations/lab/worklist?date=${date}`, worklistSchema, 'Worklist');
  }

  async uploadImage(examCode: string, image: GeneratedImage): Promise<ResultImageInput | DeliveryFailure> {
    const sizeBytes = image.png.length;
    const upload = await this.deliver(
      '/api/integrations/lab/result-images',
      { examCode, contentType: IMAGE_TYPE, sizeBytes },
      imageUploadSchema,
    );
    if (isDeliveryFailure(upload)) return upload;
    if (!(await this.upload(upload.uploadUrl, image.png, upload.headers))) return { failed: 'network' };
    return {
      objectKey: upload.objectKey,
      contentType: IMAGE_TYPE,
      sizeBytes,
      sha256: image.sha256,
      description: image.description,
    };
  }

  async publish(result: ResultInput): Promise<Publication> {
    const delivery = await this.deliver('/api/integrations/lab/results', result, resultReceiptSchema);
    return isDeliveryFailure(delivery) ? delivery : delivery.outcome;
  }
}
