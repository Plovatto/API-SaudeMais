import type { Clock } from '../../lib/clock.js';
import type { AuthContext } from '../users/index.js';
import type { PushSubscriptionInput } from './push.model.js';
import type { PushRepository } from './push.repository.js';

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export class PushService {
  constructor(
    private readonly repository: PushRepository,
    private readonly clock: Clock,
    private readonly config: PushConfig | null,
  ) {}

  publicConfig(): { publicKey: string | null } {
    return { publicKey: this.config?.publicKey ?? null };
  }

  subscribe({ user, sessionId }: AuthContext, { endpoint, keys }: PushSubscriptionInput): Promise<void> {
    return this.repository.save(user.id, sessionId, { endpoint, ...keys }, this.clock.now());
  }

  unsubscribe({ user }: AuthContext, endpoint: string): Promise<void> {
    return this.repository.removeOwned(user.id, endpoint);
  }
}
