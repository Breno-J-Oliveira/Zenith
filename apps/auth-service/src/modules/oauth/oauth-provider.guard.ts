import { applyDecorators, CanActivate, ExecutionContext, Inject, Injectable, NotFoundException, SetMetadata, UseGuards } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { LEGACY_OAUTH_PROVIDERS, type OAuthProvider, type OAuthProviders } from './oauth-providers';

const OAUTH_PROVIDER = Symbol('OAUTH_PROVIDER');

@Injectable()
export class OAuthProviderGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(LEGACY_OAUTH_PROVIDERS) private readonly providers: OAuthProviders,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const provider = this.reflector.get<OAuthProvider>(OAUTH_PROVIDER, context.getHandler());
    if (!provider || !this.providers[provider]) throw new NotFoundException();
    return true;
  }
}

export function UseLegacyOAuth(provider: OAuthProvider) {
  return applyDecorators(
    SetMetadata(OAUTH_PROVIDER, provider),
    UseGuards(OAuthProviderGuard, AuthGuard(provider)),
  );
}
