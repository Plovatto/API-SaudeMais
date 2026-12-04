import { conflictError, notFound, unprocessable, type AppError } from '../../lib/app-error.js';
import { withConstraintConflicts } from '../../lib/constraint-conflicts.js';
import { refuseExampleChanges, refuseExampleEscalation } from '../../lib/example-account.js';
import { currentLocale } from '../../lib/locale-context.js';
import type { Prefill } from '../content-translations/content-translations.prefill.js';
import { EXAMPLE_MULTI_PROFILE } from '../seed/seed.data.js';
import type {
  CatalogPageQuery,
  CreateExamTypeInput,
  CreateSpecialtyInput,
  CreateUnitInput,
  PolicyInput,
  SaveOfferInput,
  UpdateExamTypeInput,
  UpdateSpecialtyInput,
  UpdateUnitInput,
} from './catalog.model.js';
import {
  CATALOG_LIMIT_CODE,
  catalogLimitMessages,
  councilInUse,
  examTypeInactive,
  notFoundMessages,
  uniqueConflicts,
  type CatalogEntity,
  type Conflict,
} from './catalog.messages.js';
import {
  CatalogLimitError,
  InUseError,
  type Actor,
  type CatalogRepository,
  type CurrentNameGuard,
} from './catalog.repository.js';

function missing(entity: CatalogEntity): AppError {
  return notFound(notFoundMessages[entity]);
}

const purgeFields = ['auditRetentionDays', 'notificationRetentionDays'] as const;

const constraintConflicts: Record<string, Conflict> = {
  ...uniqueConflicts,
  doctor_profiles_specialty_council_fkey: councilInUse,
  doctor_specialties_specialty_council_fkey: councilInUse,
};

async function translated<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await withConstraintConflicts(write, constraintConflicts);
  } catch (error) {
    if (error instanceof InUseError) throw conflictError(error.conflict);
    if (error instanceof CatalogLimitError) {
      throw unprocessable(CATALOG_LIMIT_CODE, catalogLimitMessages[error.entity]);
    }
    throw error;
  }
}

function keepExamplePlace(actor: Actor, reservedName: string): CurrentNameGuard {
  return (currentName, { name, isActive }) => {
    const renames = name !== undefined && name !== currentName;
    if (currentName === reservedName && (renames || isActive === false)) refuseExampleEscalation(actor.actorId);
  };
}

function found<T>(entity: CatalogEntity, value: T | undefined): T {
  if (value === undefined) throw missing(entity);
  return value;
}

export class CatalogService {
  constructor(
    private readonly repository: CatalogRepository,
    private readonly prefill: Prefill,
  ) {}

  activeSpecialties() {
    return this.repository.activeSpecialties(currentLocale());
  }

  activeExamTypes() {
    return this.repository.activeExamTypes(currentLocale());
  }

  activeUnits(examTypeId: string | undefined) {
    return this.repository.activeUnits(examTypeId, currentLocale());
  }

  specialtyPage(query: CatalogPageQuery) {
    return this.repository.specialtyPage(query, currentLocale());
  }

  unitPage(query: CatalogPageQuery) {
    return this.repository.unitPage(query, currentLocale());
  }

  examTypePage(query: CatalogPageQuery) {
    return this.repository.examTypePage(query, currentLocale());
  }

  createSpecialty(input: CreateSpecialtyInput, actor: Actor) {
    return this.prefill.after('specialty', translated(() => this.repository.createSpecialty(input, actor, currentLocale())));
  }

  async updateSpecialty(id: string, changes: UpdateSpecialtyInput, actor: Actor) {
    const guard = keepExamplePlace(actor, EXAMPLE_MULTI_PROFILE.specialty);
    return found(
      'specialty',
      await this.prefill.after(
        'specialty',
        translated(() => this.repository.updateSpecialty(id, changes, actor, currentLocale(), guard)),
      ),
    );
  }

  createUnit(input: CreateUnitInput, actor: Actor) {
    return this.prefill.after('unit', translated(() => this.repository.createUnit(input, actor, currentLocale())));
  }

  async updateUnit(id: string, changes: UpdateUnitInput, actor: Actor) {
    const guard = keepExamplePlace(actor, EXAMPLE_MULTI_PROFILE.unit);
    return found(
      'unit',
      await this.prefill.after('unit', translated(() => this.repository.updateUnit(id, changes, actor, currentLocale(), guard))),
    );
  }

  createExamType(input: CreateExamTypeInput, actor: Actor) {
    return this.prefill.after(
      'exam_type',
      translated(() => this.repository.createExamType(input, actor, currentLocale())),
    );
  }

  async updateExamType(id: string, changes: UpdateExamTypeInput, actor: Actor) {
    return found(
      'exam_type',
      await this.prefill.after(
        'exam_type',
        translated(() => this.repository.updateExamType(id, changes, actor, currentLocale())),
      ),
    );
  }

  async offersOf(unitId: string) {
    if (!(await this.repository.unitExists(unitId))) throw missing('unit');
    return this.repository.offersOf(unitId, currentLocale());
  }

  async saveOffer(unitId: string, examTypeId: string, input: SaveOfferInput, actor: Actor) {
    if (!(await this.repository.unitExists(unitId))) throw missing('unit');
    const status = await this.repository.examTypeStatus(examTypeId);
    if (status === 'missing') throw missing('exam_type');
    if (status === 'inactive' && input.isActive) throw conflictError(examTypeInactive);
    await translated(() => this.repository.saveOffer(unitId, examTypeId, input, actor));
    return this.repository.offersOf(unitId, currentLocale());
  }

  policy() {
    return this.repository.policy();
  }

  async savePolicy(input: PolicyInput, actor: Actor) {
    refuseExampleChanges(actor.actorId, input, await this.repository.policy(), purgeFields);
    return this.repository.savePolicy(input, actor);
  }
}
