#!/usr/bin/env bash
set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
  echo 'O ensaio de produção usa somente a fixture no GitHub Actions.' >&2
  exit 1
fi
if [[ "${NEXUS_AUTH_ENV_FILE:-}" != "$RUNNER_TEMP/zenith-nexus.env" ||
      "${DATABASE_URL:-}" != "file:$GITHUB_WORKSPACE/apps/backend/prisma/zenith-ci.sqlite" ]]; then
  echo 'Os caminhos da fixture do Zenith são obrigatórios.' >&2
  exit 1
fi

compose=(docker compose --project-name zenith-ci-browser --env-file "$NEXUS_AUTH_ENV_FILE"
  -f apps/auth-service/docker-compose.yml -f apps/auth-service/compose.zenith-test.yml
  -f apps/auth-service/compose.zenith-mail-test.yml)
container=$("${compose[@]}" ps -q postgres)
test -n "$container"
docker inspect --format '{{range $path, $options := .HostConfig.Tmpfs}}{{println $path}}{{end}}' "$container" |
  grep -Fxq /var/lib/postgresql/data
"${compose[@]}" exec -T api sh -eu -c 'test -s /app/keys/private.pem && test -s /app/keys/public.pem'

fixture_env=$NEXUS_AUTH_ENV_FILE
production_env=$(mktemp "$RUNNER_TEMP/zenith-nexus-prod.XXXXXXXX.env")
trap 'rm -f "$production_env"' EXIT
{
  cat "$fixture_env"
  printf '\nCOOKIE_SECRET=%s\nENCRYPTION_KEY=%s\nTURNSTILE_SECRET_KEY=%s\n' \
    "$(openssl rand -hex 48)" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)"
} > "$production_env"
export NEXUS_AUTH_ENV_FILE="$production_env"

# Reutiliza imagem, PostgreSQL, Redis, chaves e coletor SMTP já isolados.
# O trap do workflow encerra o projeto depois deste ensaio.
"${compose[@]}" -f apps/auth-service/compose.zenith-prod-smoke.yml \
  up -d --no-deps --no-build --force-recreate --wait --wait-timeout 90 api

node <<'JS'
const assert = require('node:assert/strict');

const base = 'http://127.0.0.1:3104';
const allowed = 'https://zenith-ci.example.test';
const foreign = 'https://outside-ci.example.test';
const request = (route, options) => fetch(base + route, {
  redirect: 'manual',
  signal: AbortSignal.timeout(5000),
  ...options,
});

async function verifyProductionAuth() {
  const readiness = await request('/health/ready');
  assert.equal(readiness.status, 200);
  const health = await readiness.json();
  assert.equal(health.status, 'ok');
  assert.equal(health.services.database.status, 'ok');
  assert.equal(health.services.redis.status, 'ok');

  for (const origin of [allowed, foreign]) {
    const preflight = await request('/auth/register', {
      method: 'OPTIONS',
      headers: {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin === allowed ? origin : null);
    if (origin === allowed) assert.equal(preflight.status, 204);
  }

  const oauth = await request('/auth/oauth/providers');
  assert.equal(oauth.status, 200);
  assert.deepEqual(await oauth.json(), { google: false, github: false });
  for (const provider of ['google', 'github']) {
    for (const suffix of ['', '/callback']) {
      const response = await request('/auth/' + provider + suffix);
      assert.equal(response.status, 404);
      assert.equal(response.headers.get('location'), null);
    }
  }

  const register = await request('/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: allowed },
    body: JSON.stringify({
      email: 'production-smoke@example.com',
      password: 'Fixture!9A-Smoke7',
      name: 'Production smoke fixture',
    }),
  });
  assert.equal(register.status, 400);
  assert.equal((await register.json()).code, 'INVALID_CAPTCHA_TOKEN');
  console.log('NexusAuth em production pronto. CORS, OAuth desativado e exigência de CAPTCHA verificados com a fixture.');
}

verifyProductionAuth().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
JS
