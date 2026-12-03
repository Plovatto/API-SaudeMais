import type { Page } from '../../lib/pagination.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { IcdCode, IcdSearchQuery } from './icd-codes.model.js';
import { translateIcdNames } from './icd-codes.names.js';
import type { IcdCodesRepository } from './icd-codes.repository.js';

export class IcdCodesService {
  constructor(
    private readonly repository: IcdCodesRepository,
    private readonly freeText: FreeTextTranslator,
  ) {}

  async search({ search, ...pagination }: IcdSearchQuery): Promise<Page<IcdCode>> {
    const page = await this.repository.search(search, pagination);
    return { ...page, items: await translateIcdNames(this.freeText, page.items) };
  }
}
