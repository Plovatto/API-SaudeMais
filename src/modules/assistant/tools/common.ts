import { z } from 'zod';
import { roles } from '../../../database/schema/users.js';
import { translate } from '../../../lib/messages.js';
import { NOTICE_COPY } from '../../email-notifications/email-notifications.messages.js';
import { assistantScreens, type AssistantScreen } from '../assistant.cards.js';
import type { AssistantTool, ToolRegistry } from '../assistant.tools.js';
import { buttonsCard, isScreenOf, listCard, navigateButton, recordScreens } from './cards.js';
import { displayOf, localOf } from './dates.js';
import type { HelpServices } from './deps.js';
import { emptyTexts, itemTexts, listTitles } from './texts.js';

const NOTIFICATIONS_SHOWN = 10;

const recordScreenSet: ReadonlySet<AssistantScreen> = new Set(recordScreens);
const navigableScreens = assistantScreens.filter((screen) => !recordScreenSet.has(screen));
const [firstScreen = 'notifications', ...otherScreens] = navigableScreens;

export function registerCommonTools(registry: ToolRegistry, { notifications }: Pick<HelpServices, 'notifications'>): void {
  const navigate: AssistantTool<{ screens: AssistantScreen[] }> = {
    name: 'navigate',
    description:
      'Show buttons that open screens of the current area (patient.*, doctor.* or admin.*, plus notifications). Use it whenever you explain where something is.',
    args: z.object({ screens: z.array(z.enum([firstScreen, ...otherScreens])).min(1).max(3) }),
    roles,
    modes: ['help'],
    run: ({ screens }, { role, locale }) => {
      const allowed = [...new Set(screens)].filter((screen) => isScreenOf(role, screen));
      if (allowed.length === 0) return Promise.resolve({ response: { error: 'screen_not_in_area' } });
      return Promise.resolve({
        response: { shown: allowed },
        cards: [buttonsCard(allowed.map((screen) => navigateButton(screen, locale)))],
      });
    },
  };

  const listNotifications: AssistantTool<{ unreadOnly?: boolean | undefined }> = {
    name: 'list_notifications',
    description: 'List the latest notifications of the current area (title, date and whether it was read).',
    args: z.object({ unreadOnly: z.boolean().optional() }),
    roles,
    modes: ['help'],
    run: async ({ unreadOnly }, { userId, role, locale }) => {
      const area = { userId, role };
      const [page, unread] = await Promise.all([
        notifications.page(area, { page: 1, pageSize: NOTIFICATIONS_SHOWN }),
        notifications.unreadCount(area),
      ]);
      const shown = page.items
        .filter((item) => !unreadOnly || item.readAt === null)
        .map(({ id, type, readAt, createdAt }) => ({
          id,
          title: translate(NOTICE_COPY[type].subject, locale),
          read: readAt !== null,
          createdAt,
        }));
      return {
        response: { unread, items: shown.map((item) => ({ ...item, createdAt: localOf(item.createdAt) })) },
        cards: [
          listCard(
            listTitles.notifications,
            emptyTexts.notifications,
            shown.map(({ id, title, read, createdAt }) => ({
              id,
              title,
              meta: displayOf(createdAt, locale),
              ...(!read && { badge: { label: translate(itemTexts.unread, locale), tone: 'info' as const } }),
            })),
            locale,
          ),
          buttonsCard([navigateButton('notifications', locale)]),
        ],
      };
    },
  };

  const markNotificationsRead: AssistantTool<{ ids?: string[] | undefined }> = {
    name: 'mark_notifications_read',
    description:
      'Mark notifications as read: the given ids, or every notification of the current area when no id is given. Only when the user asks.',
    args: z.object({ ids: z.array(z.uuid()).min(1).max(NOTIFICATIONS_SHOWN).optional() }),
    roles,
    modes: ['help'],
    run: async ({ ids }, { userId, role }) => {
      if (!ids) {
        await notifications.markAllRead({ userId, role });
        return { response: { ok: true, marked: 'all' } };
      }
      for (const id of new Set(ids)) await notifications.markRead(userId, id);
      return { response: { ok: true, marked: ids.length } };
    },
  };

  registry.register(navigate).register(listNotifications).register(markNotificationsRead);
}
