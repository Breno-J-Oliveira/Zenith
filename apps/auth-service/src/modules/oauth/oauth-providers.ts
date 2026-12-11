import { ConfigService } from '@nestjs/config';

export const LEGACY_OAUTH_PROVIDERS = Symbol('LEGACY_OAUTH_PROVIDERS');

export type OAuthProvider = 'google' | 'github';

export interface OAuthCredentials {
  clientID: string;
  clientSecret: string;
  callbackURL: string;
}

export type OAuthProviders = Partial<Record<OAuthProvider, OAuthCredentials>>;

function configuredCredential(value?: string): string | undefined {
  const credential = value?.trim();
  if (!credential || /^(?:placeholders?|your|example|dummy|fake|test|change[-_ ]?me)(?:$|[-_ ])/.test(credential.toLowerCase())) {
    return undefined;
  }
  return credential;
}

function providerCredentials(config: ConfigService, provider: OAuthProvider): OAuthCredentials | undefined {
  const prefix = provider.toUpperCase();
  const clientID = configuredCredential(config.get<string>(prefix + '_CLIENT_ID'));
  const clientSecret = configuredCredential(config.get<string>(prefix + '_CLIENT_SECRET'));
  const callbackURL = config.get<string>(prefix + '_CALLBACK_URL')?.trim();
  if (!clientID || !clientSecret || !callbackURL) return undefined;

  try {
    const callback = new URL(callbackURL);
    if (!['http:', 'https:'].includes(callback.protocol) || callback.username || callback.password || callback.hash) {
      return undefined;
    }
  } catch {
    return undefined;
  }

  return { clientID, clientSecret, callbackURL };
}

export function loadLegacyOAuthProviders(config: ConfigService): OAuthProviders {
  // Legacy callbacks carry tokens in redirect URLs. Keep those routes unavailable in production.
  if (config.get<string>('NODE_ENV') === 'production') return {};
  return {
    google: providerCredentials(config, 'google'),
    github: providerCredentials(config, 'github'),
  };
}
