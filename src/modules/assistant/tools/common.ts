import { z } from 'zod';
import { roles } from '../../../database/schema/users.js';
import { translate } from '../../../lib/messages.js';
import { NOTICE_COPY } from '../../email-notifications/email-notifications.messages.js';
import type { AssistantScreen } from '../assistant.cards.js';
import type { AssistantTool, ToolRegistry } from '../assistant.tools.js';
import { buttonsCard, listCard, navigableScreensOf, navigateButton } from './cards.js';
import { displayOf, localOf } from './dates.js';
import type { HelpServices } from './deps.js';
import { proposal, successCard } from './results.js';
import { emptyTexts, fieldLabels, itemTexts, listTitles, proposalTitles, resultTitles } from './texts.js';

const NOTIFICATIONS_SHOWN = 10;

const markReadArgs = z.object({ ids: z.array(z.uuid()).min(1).max(NOTIFICATIONS_SHOWN).optional() });

export function registerCommonTools(registry: ToolRegistry, { notifications }: Pick<HelpServices, 'notifications'>): void {
  const navigate: AssistantTool<{ screens: AssistantScreen[] }> = {
    name: 'navigate',
    description:
      'Show buttons that open screens of the current area. Use it whenever you explain where something is.',
    args: ({ role }) => z.object({ screens: z.array(z.enum(navigableScreensOf(role))).min(1).max(3) }),
    roles,
    modes: ['help'],
    run: ({ screens }, { locale }) => {
      const allowed = [...new Set(screens)];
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

  const proposeMarkNotificationsRead: AssistantTool<{ ids?: string[] | undefined }> = {
    name: 'propose_mark_notifications_read',
    description:
      'Propose marking notifications as read: the given ids, or every unread notification of the current area when no id is given. Only when the user asks. The user confirms on a card.',
    args: markReadArgs,
    roles,
    modes: ['help'],
    run: async ({ ids }, { userId, role, locale }) => {
      const count = ids ? new Set(ids).size : await notifications.unreadCount({ userId, role });
      if (count === 0) return { response: { error: 'no_unread_notifications' } };
      return {
        response: { proposed: true, awaitingUserConfirmation: true },
        pendingAction: proposal(
          'mark_notifications_read',
          ids ? { ids: [...new Set(ids)] } : {},
          proposalTitles.markNotificationsRead,
          [[fieldLabels.notifications, translate(itemTexts.notificationsToMark(count), locale)]],
          locale,
        ),
      };
    },
  };

  registry
    .register(navigate)
    .register(listNotifications)
    .register(proposeMarkNotificationsRead)
    .registerExecutor({
      tool: 'mark_notifications_read',
      args: markReadArgs,
      roles,
      execute: async ({ ids }, { userId, role, locale }) => {
        if (ids) for (const id of new Set(ids)) await notifications.markRead(userId, id);
        else await notifications.markAllRead({ userId, role });
        return successCard(resultTitles.notificationsRead, locale, [], [navigateButton('notifications', locale)]);
      },
    });
}
