import type { Request } from 'express';
import { GithubStrategy } from '../src/modules/oauth/strategies/github.strategy';

describe('Dependency upgrade compatibility', () => {
  it('preserves session-backed OAuth state and rejects a mismatched callback before contacting the provider', async () => {
    const strategy = new GithubStrategy({
      clientID: 'fixture-client',
      clientSecret: 'fixture-secret',
      callbackURL: 'http://localhost/auth/github/callback',
    });
    const session = {};
    const authorization = await new Promise<string>((resolve, reject) => {
      strategy.redirect = resolve;
      strategy.error = reject;
      strategy.authenticate({ query: {}, session } as Request);
    });
    const state = new URL(authorization).searchParams.get('state');
    expect(state).toBeTruthy();
    expect(state).not.toBe('true');

    const denied = await new Promise<number | undefined>((resolve, reject) => {
      strategy.fail = (_challenge, status) => resolve(status);
      strategy.error = reject;
      strategy.authenticate({
        query: { code: 'fixture-code', state: 'incorrect-fixture-state' },
        session,
      } as unknown as Request);
    });
    expect(denied).toBe(403);
  });
});
