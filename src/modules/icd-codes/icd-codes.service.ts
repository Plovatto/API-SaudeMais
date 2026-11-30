import type { Page } from '../../lib/pagination.js';
import type { IcdCode, IcdSearchQuery } from './icd-codes.model.js';
import type { IcdCodesRepository } from './icd-codes.repository.js';

export class IcdCodesService {
  constructor(private readonly repository: IcdCodesRepository) {}

  search({ search, ...pagination }: IcdSearchQuery): Promise<Page<IcdCode>> {
    return this.repository.search(search, pagination);
  }
}
