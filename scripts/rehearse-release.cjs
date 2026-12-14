const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { DatabaseSync, backup } = require('node:sqlite');

const migrationsDir = 'apps/backend/prisma/migrations';
const accounts = ['zenith-fixture-a', 'zenith-fixture-b'];
const fileName = '1700000000000-123456789012abcd.png';
const payload = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH3sAAAAASUVORK5CYII=',
  'base64',
);

function hash(data) {
  return createHash('sha256').update(data).digest('hex');
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', timeout: 30_000 });
}

function migrations(sha) {
  return git(['ls-tree', '-r', '--name-only', sha, '--', migrationsDir])
    .trim().split(/\r?\n/).filter(file => file.endsWith('/migration.sql')).sort()
    .map(file => ({
      file,
      sql: git(['show', `${sha}:${file}`]),
    }));
}

function apply(db, entries) {
  for (const { sql } of entries) db.exec(sql);
}

function verify(db) {
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  const counts = ['User', 'Task', 'Routine'].map(table =>
    db.prepare(`SELECT COUNT(*) AS total FROM "${table}"`).get().total);
  assert.deepEqual(counts, [2, 2, 2]);
  for (const id of accounts) {
    assert.ok(db.prepare('SELECT id FROM "User" WHERE id = ?').get(id));
    assert.deepEqual(db.prepare('SELECT id FROM "Routine" WHERE userId = ?').all(id).map(row => row.id), [`${id}-routine`]);
    const task = db.prepare('SELECT id, routineId FROM "Task" WHERE userId = ?').get(id);
    assert.deepEqual([task?.id, task?.routineId], [`${id}-task`, `${id}-routine`]);
  }
  return { accounts: counts[0], tasks: counts[1], routines: counts[2] };
}

async function main() {
  const [previous, candidate, ...extra] = process.argv.slice(2);
  if (!previous || !candidate || extra.length || ![previous, candidate].every(sha => /^[a-f0-9]{40}$/.test(sha)) ||
      previous === candidate) {
    throw new Error('Uso: node scripts/rehearse-release.cjs <SHA anterior completo> <SHA candidato completo>.');
  }
  git(['merge-base', '--is-ancestor', previous, candidate]);
  const earlier = migrations(previous);
  const later = migrations(candidate);
  assert.ok(earlier.length, 'O SHA anterior deve conter migrações SQLite.');
  assert.deepEqual(later.slice(0, earlier.length), earlier, 'O candidato modificou uma migração já registrada.');

  const temp = fs.realpathSync(os.tmpdir());
  const root = fs.realpathSync(fs.mkdtempSync(path.join(temp, 'zenith-release-fixture-')));
  assert.equal(path.dirname(root), temp);
  const uploadKey = path.join(hash(accounts[0]), fileName);

  function fixture(name) {
    assert.match(name, /^(previous|backup|candidate|rollback)$/);
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    const uploads = path.join(dir, 'uploads');
    fs.mkdirSync(uploads);
    const upload = path.join(uploads, uploadKey);
    fs.mkdirSync(path.dirname(upload));
    return { db: path.join(dir, 'zenith.sqlite'), upload };
  }

  async function copy(source, target) {
    const begin = performance.now();
    const origin = new DatabaseSync(source.db, { readOnly: true });
    try {
      await backup(origin, target.db);
      fs.copyFileSync(source.upload, target.upload, fs.constants.COPYFILE_EXCL);
    } finally {
      origin.close();
    }
    return Math.round(performance.now() - begin);
  }

  function inspect(dest, updates = []) {
    const database = new DatabaseSync(dest.db, { readOnly: updates.length === 0 });
    try {
      apply(database, updates);
      const counts = verify(database);
      assert.equal(hash(fs.readFileSync(dest.upload)), hash(payload));
      return counts;
    } finally {
      database.close();
    }
  }

  const original = fixture('previous');
  const originalDb = new DatabaseSync(original.db);
  try {
    apply(originalDb, earlier);
    for (const account of accounts) {
      originalDb.prepare('INSERT INTO "User" (id, email, name) VALUES (?, ?, ?)').run(account, `${account}@example.invalid`, 'Fixture Zenith');
      originalDb.prepare('INSERT INTO "Routine" (id, userId, title, time) VALUES (?, ?, ?, ?)').run(`${account}-routine`, account, 'Rotina fictícia', '09:00');
      originalDb.prepare('INSERT INTO "Task" (id, userId, routineId, title, date) VALUES (?, ?, ?, ?, ?)').run(
        `${account}-task`, account, `${account}-routine`, 'Tarefa fictícia', '2030-01-02');
    }
    verify(originalDb);
  } finally {
    originalDb.close();
  }
  fs.writeFileSync(original.upload, payload, { flag: 'wx' });
  const snapshot = fixture('backup');
  const backupMs = await copy(original, snapshot);
  const forward = fixture('candidate');
  const candidateRestoreMs = await copy(snapshot, forward);
  const expected = inspect(forward, later.slice(earlier.length));
  const fallback = fixture('rollback');
  const rollbackRestoreMs = await copy(snapshot, fallback);
  assert.deepEqual(inspect(fallback), expected);

  console.log(JSON.stringify({
    previous, candidate,
    migrations: { previous: earlier.length, candidate: later.length },
    verified: expected,
    uploadSha256: hash(payload),
    timesMs: { backup: backupMs, candidateRestore: candidateRestoreMs, rollbackRestore: rollbackRestoreMs },
    fixtureDirectory: root,
  }, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
