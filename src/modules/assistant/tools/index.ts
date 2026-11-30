import type { ToolRegistry } from '../assistant.tools.js';
import { registerAdminTools } from './admin.js';
import { registerCommonTools } from './common.js';
import type { HelpServices } from './deps.js';
import { registerDoctorTools } from './doctor.js';
import { registerPatientActions } from './patient-actions.js';
import { registerPatientTools } from './patient.js';

export type { HelpServices } from './deps.js';

export function registerHelpTools(registry: ToolRegistry, services: HelpServices): void {
  registerCommonTools(registry, services);
  registerPatientTools(registry, services);
  registerPatientActions(registry, services);
  registerDoctorTools(registry, services);
  registerAdminTools(registry, services);
}
