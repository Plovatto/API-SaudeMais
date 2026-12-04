import { asc, eq } from 'drizzle-orm';
import { sessions } from '../../database/schema/sessions.js';
import { termsAcceptances, userRoles, users } from '../../database/schema/users.js';
import type { DataExportSection } from '../../lib/data-export.js';
import { ownCpf } from './user.repository.js';

export const accountDataExport: DataExportSection = {
  key: 'account',
  collect: async (tx, { userId }) => {
    const [profile] = await tx
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        phone: users.phone,
        birthDate: users.birthDate,
        cpf: ownCpf,
        sex: users.sex,
        locale: users.locale,
        createdAt: users.createdAt,
        passwordChangedAt: users.passwordChangedAt,
      })
      .from(users)
      .where(eq(users.id, userId));
    const roles = await tx
      .select({ role: userRoles.role, grantedAt: userRoles.grantedAt })
      .from(userRoles)
      .where(eq(userRoles.userId, userId))
      .orderBy(asc(userRoles.role));
    const termsAccepted = await tx
      .select({ termsVersion: termsAcceptances.termsVersion, acceptedAt: termsAcceptances.acceptedAt })
      .from(termsAcceptances)
      .where(eq(termsAcceptances.userId, userId))
      .orderBy(asc(termsAcceptances.acceptedAt));
    return { profile: profile ?? null, roles, termsAccepted };
  },
};

export const sessionsDataExport: DataExportSection = {
  key: 'sessions',
  collect: (tx, { userId }) =>
    tx
      .select({
        id: sessions.id,
        remember: sessions.remember,
        userAgent: sessions.userAgent,
        createdAt: sessions.createdAt,
        lastUsedAt: sessions.lastUsedAt,
        expiresAt: sessions.expiresAt,
      })
      .from(sessions)
      .where(eq(sessions.userId, userId))
      .orderBy(asc(sessions.createdAt)),
};
