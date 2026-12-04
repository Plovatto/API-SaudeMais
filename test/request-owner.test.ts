import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';
import { createRequireAuth } from '@/middleware/auth.js';
import { currentOwner, runWithOwner } from '@/lib/request-owner.js';
import type { UserService } from '@/modules/users/user.service.js';

describe('request owner', () => {
  it('is unset outside a request and set by the owner scope', () => {
    expect(currentOwner()).toBeUndefined();
    expect(runWithOwner('ana', () => currentOwner())).toBe('ana');
  });

  it('is the signed-in account for everything that runs after authentication', async () => {
    const service = {
      authenticate: () => Promise.resolve({ user: { id: 'user-1', roles: ['patient'] } }),
    } as unknown as Pick<UserService, 'authenticate'>;
    const request = { get: () => 'Bearer token' } as unknown as Request;

    const owner = await runWithOwner('anonymous', () =>
      new Promise<string | undefined>((resolve) => {
        void createRequireAuth(service)(request, {} as Response, () => resolve(currentOwner()));
      }),
    );

    expect(owner).toBe('user-1');
  });
});
