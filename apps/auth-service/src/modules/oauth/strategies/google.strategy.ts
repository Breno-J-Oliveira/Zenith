import { PassportStrategy } from '@nestjs/passport';
import { Strategy, VerifyCallback } from 'passport-google-oauth20';
import type { OAuthCredentials } from '../oauth-providers';

export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(credentials: OAuthCredentials) {
    super({
      ...credentials,
      scope: ['email', 'profile'],
      state: true, // M1 fix: enable CSRF protection via state parameter
      passReqToCallback: true, // Required for custom state management
    });
  }

  async validate(
    req: any,
    accessToken: string,
    refreshToken: string,
    profile: any,
    done: VerifyCallback,
  ): Promise<any> {
    // NA3 FIX: Handle empty/missing emails array safely.
    const primaryEmail = profile.emails?.[0];
    if (!primaryEmail?.value) {
      return done(new Error('No email returned from Google OAuth.'), false);
    }

    const user = {
      provider: 'google',
      providerId: profile.id,
      email: primaryEmail.value,
      name: profile.displayName,
      emailVerified: primaryEmail.verified ?? false,
    };
    done(null, user);
  }
}
