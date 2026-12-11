import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { OAuthController } from './oauth.controller';
import { OAuthService } from './oauth.service';
import { OAuthProviderGuard } from './oauth-provider.guard';
import { LEGACY_OAUTH_PROVIDERS, loadLegacyOAuthProviders, type OAuthProviders } from './oauth-providers';
import { GoogleStrategy } from './strategies/google.strategy';
import { GithubStrategy } from './strategies/github.strategy';
import { JwtService } from '../auth/jwt.service';
import { AuditModule } from '../audit/audit.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { MetricsModule } from '../metrics/metrics.module';

@Module({
  imports: [PassportModule, AuditModule, WebhooksModule, MetricsModule],
  controllers: [OAuthController],
  providers: [
    OAuthService,
    OAuthProviderGuard,
    JwtService,
    { provide: LEGACY_OAUTH_PROVIDERS, useFactory: loadLegacyOAuthProviders, inject: [ConfigService] },
    {
      provide: GoogleStrategy,
      useFactory: (providers: OAuthProviders) => providers.google ? new GoogleStrategy(providers.google) : null,
      inject: [LEGACY_OAUTH_PROVIDERS],
    },
    {
      provide: GithubStrategy,
      useFactory: (providers: OAuthProviders) => providers.github ? new GithubStrategy(providers.github) : null,
      inject: [LEGACY_OAUTH_PROVIDERS],
    },
  ],
  exports: [OAuthService],
})
export class OAuthModule {}
