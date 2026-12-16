import { isSyncTransportError } from '@flash/core';
import { describe, expect, it, vi } from 'vitest';
import { createGoogleSignIn } from '../src/auth/google-social-login.ts';

describe('createGoogleSignIn silentTimeoutMs', () => {
  it('rejects a hung silent sign-in with AUTH_REQUIRED and lets the next call run fresh', async () => {
    let call = 0;
    const login = vi.fn(async () => {
      call += 1;
      if (call === 1) {
        return new Promise<never>(() => {});
      }
      return {
        responseType: 'online',
        accessToken: { token: 'fresh-token' },
      };
    });

    const plugin = createGoogleSignIn(
      {
        login,
        logout: async () => {},
      },
      { silentTimeoutMs: 25 },
    );

    let firstErr: unknown;
    try {
      await plugin.refreshToken({ scopes: ['scope-a'] });
    } catch (err) {
      firstErr = err;
    }
    expect(isSyncTransportError(firstErr)).toBe(true);
    if (isSyncTransportError(firstErr)) {
      expect(firstErr.code).toBe('AUTH_REQUIRED');
    }

    const second = await plugin.refreshToken({ scopes: ['scope-a'] });
    expect(second.accessToken).toBe('fresh-token');
    expect(login).toHaveBeenCalledTimes(2);
  });
});
