#!/usr/bin/env bash
set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
  echo 'Este ensaio só roda com dados fictícios no GitHub Actions.' >&2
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

start=$SECONDS
scratch=$(mktemp -d "$RUNNER_TEMP/zenith-restore.XXXXXXXX")
trap 'rm -f "$scratch/auth.dump" "$scratch/restored.sqlite"; rmdir "$scratch"' EXIT

"${compose[@]}" exec -T postgres sh -eu -c '
  export PGPASSWORD="$POSTGRES_PASSWORD"
  pg_dump -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner
' > "$scratch/auth.dump"

"${compose[@]}" exec -T postgres sh -eu -c '
  export PGPASSWORD="$POSTGRES_PASSWORD"
  target="zenith_restore_$(date +%s)"
  createdb -h 127.0.0.1 -U "$POSTGRES_USER" "$target"
  pg_restore -h 127.0.0.1 -U "$POSTGRES_USER" -d "$target" --exit-on-error --no-owner
  query="SELECT (SELECT count(*) FROM \"User\"), (SELECT count(*) FROM \"Session\");"
  original=$(psql -XAt -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$query")
  restored=$(psql -XAt -h 127.0.0.1 -U "$POSTGRES_USER" -d "$target" -c "$query")
  test "${original%%|*}" -ge 2
  test "$original" = "$restored"
' < "$scratch/auth.dump"
echo 'PostgreSQL fictício restaurado com a mesma contagem de contas e sessões.'

python3 - "${DATABASE_URL#file:}" "$scratch/restored.sqlite" <<'PY'
import pathlib
import sqlite3
import sys

source_path = pathlib.Path(sys.argv[1]).resolve()
restored_path = pathlib.Path(sys.argv[2]).resolve()
tables = ('User', 'Task', 'Page')

def counts(database):
    return tuple(database.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0] for table in tables)

with sqlite3.connect(source_path.as_uri() + '?mode=ro', uri=True) as source:
    original = counts(source)
    with sqlite3.connect(restored_path) as snapshot:
        source.backup(snapshot)
with sqlite3.connect(restored_path.as_uri() + '?mode=ro', uri=True) as restored:
    assert restored.execute('PRAGMA integrity_check').fetchone() == ('ok',)
    assert restored.execute('PRAGMA foreign_key_check').fetchall() == []
    assert all(original)
    assert counts(restored) == original
print('SQLite fictício restaurado com integridade e vínculos verificados.')
PY

echo "Ensaio de restauração dos bancos concluído em $((SECONDS - start))s."