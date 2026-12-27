import type { UserProfile } from '@spendora/shared';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      traceId: string;
      auth?: {
        user: UserProfile;
        sessionId: string;
        csrfTokenHash: string;
      };
    }
  }
}

export {};
