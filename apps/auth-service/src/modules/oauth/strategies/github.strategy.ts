import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-github2';
import type { OAuthCredentials } from '../oauth-providers';

export class GithubStrategy extends PassportStrategy(Strategy, 'github') {
  constructor(credentials: OAuthCredentials) {
    super({
      ...credentials,
      scope: ['user:email'],
      // O runtime aceita true para usar estado de sessão. A tipagem do provider exige string.
      state: true as unknown as string,
      passReqToCallback: true, // Required for custom state management
    });
  }

  async validate(
    req: any,
    accessToken: string,
    refreshToken: string,
    profile: any,
    done: any,
  ): Promise<any> {
    // NA3 FIX: Handle empty/missing emails array safely — profile.emails can be
    // undefined or empty in edge cases (e.g. GitHub user with no public email).
    const primaryEmail = profile.emails?.[0];
    if (!primaryEmail?.value) {
      return done(new Error('No email returned from GitHub. Ensure the user:email scope is granted.'), false);
    }

    const user = {
      provider: 'github',
      providerId: profile.id,
      email: primaryEmail.value,
      name: profile.displayName || profile.username,
      emailVerified: primaryEmail.verified ?? false,
    };
    done(null, user);
  }
}
