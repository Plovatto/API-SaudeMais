import '../../docs/zod-extend.js';
import { z } from 'zod';
import { notificationTypes } from '../../database/schema/notifications.js';
import { roles } from '../../database/schema/users.js';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';

export const areaQuery = z.strictObject({
  role: z.enum(roles, localized({
    pt: 'Informe o perfil da área aberta.',
    en: 'Enter the role of the open area.',
  })).openapi({
    description: 'Role of the area open in the client; must be a role of the account.',
    example: 'patient',
  }),
});

export const notificationsQuery = paginationQuery.extend(areaQuery.shape);

export const notificationSchema = registry.register(
  'Notification',
  z.object({
    id: z.uuid(),
    type: z.enum(notificationTypes).openapi({ description: 'Notification type; the client builds the text from it.' }),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).openapi({
      description:
        'Data to build the text. In `user_registered`, `fullName` is the current name of the account, read at that moment, and `cpfHeld` is `true` when the CPF of the sign-up already belonged to another account and waits for a review by the clinic team. Never carries notes, reasons or exam results.',
      example: { userId: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', fullName: 'Ana Maria Silva' },
    }),
    bookingId: z.uuid().nullable().openapi({ description: 'Booking of the notification; null only in `user_registered`.' }),
    readAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  }),
);

export const notificationPageSchema = registry.register('NotificationPage', paginatedSchema(notificationSchema));

export const unreadCountSchema = registry.register(
  'UnreadNotificationCount',
  z.object({ count: z.number().int().openapi({ example: 3 }) }),
);

export type Area = z.infer<typeof areaQuery> & { userId: string };
export type NotificationView = z.infer<typeof notificationSchema>;
