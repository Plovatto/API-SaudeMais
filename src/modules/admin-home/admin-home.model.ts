import '../../docs/zod-extend.js';
import { z } from 'zod';
import { countSchema } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';

export const adminHomeSchema = registry.register(
  'AdminHome',
  z.object({
    patients: z.int().nonnegative().openapi({
      description:
        'Active accounts with the patient role. Every account starts as a patient, so doctors and administrators are included too.',
      example: 127,
    }),
    doctors: z.int().nonnegative().openapi({ description: 'Active accounts with the doctor role.', example: 61 }),
    appointmentsToday: countSchema(
      'Appointments starting today in São Paulo time that are pending, confirmed, completed or with a recorded no-show, excluding cancelled ones and those not confirmed in time.',
      24,
    ),
  }),
);

export type AdminHome = z.infer<typeof adminHomeSchema>;
