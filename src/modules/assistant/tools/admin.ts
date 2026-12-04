import { z } from 'zod';
import { roles, type Role } from '../../../database/schema/users.js';
import { translate } from '../../../lib/messages.js';
import type { AssistantTool, ToolRegistry } from '../assistant.tools.js';
import { untrusted } from '../assistant.untrusted.js';
import { buttonsCard, listCard, navigateButton } from './cards.js';
import type { HelpServices } from './deps.js';
import { accountStatusLabels, emptyTexts, listTitles, roleLabels } from './texts.js';

const ADMIN = ['admin'] as const;
const USERS_SHOWN = 10;

type AccountStatus = keyof typeof accountStatusLabels;

const statusOf = ({ anonymizedAt, deactivatedAt }: { anonymizedAt: string | null; deactivatedAt: string | null }): AccountStatus =>
  anonymizedAt ? 'deleted' : deactivatedAt ? 'inactive' : 'active';

export function registerAdminTools(registry: ToolRegistry, { adminUsers }: Pick<HelpServices, 'adminUsers'>): void {
  const searchUsers: AssistantTool<{
    search?: string | undefined;
    role?: Role | undefined;
    status?: 'active' | 'inactive' | undefined;
  }> = {
    name: 'search_users',
    description:
      'Find accounts by part of the name or e-mail, role or status. Returns only name, roles and status, with a button to open each account.',
    args: z.object({
      search: z.string().trim().min(2).max(120).optional(),
      role: z.enum(roles).optional(),
      status: z.enum(['active', 'inactive']).optional(),
    }),
    roles: ADMIN,
    modes: ['help'],
    run: async ({ search, role, status }, { locale }) => {
      const page = await adminUsers.page({
        page: 1,
        pageSize: USERS_SHOWN,
        ...(search && { search }),
        ...(role && { role }),
        ...(status && { status }),
      });
      const users = page.items.map((user) => ({
        id: user.id,
        name: user.fullName,
        roles: user.roles,
        status: statusOf(user),
      }));
      return {
        response: { total: page.total, items: users.map((user) => ({ ...user, name: untrusted(user.name) })) },
        cards: [
          listCard(
            listTitles.users,
            emptyTexts.list,
            users.map(({ id, name, roles: userRoles, status: userStatus }) => ({
              id,
              title: name,
              subtitle: userRoles.map((userRole) => translate(roleLabels[userRole], locale)).join(', '),
              badge: {
                label: translate(accountStatusLabels[userStatus], locale),
                tone: userStatus === 'active' ? ('success' as const) : ('neutral' as const),
              },
              buttons: [navigateButton('admin.user', locale, id)],
            })),
            locale,
          ),
          buttonsCard([navigateButton('admin.users', locale)]),
        ],
      };
    },
  };

  registry.register(searchUsers);
}
