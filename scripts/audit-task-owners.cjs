const { DatabaseSync } = require('node:sqlite');
const { resolve } = require('node:path');

const [copy, ...extra] = process.argv.slice(2);
if (!copy || extra.length) {
  console.error('Uso com Node 24 ou superior: node scripts/audit-task-owners.cjs <cópia.sqlite>');
  process.exitCode = 1;
} else {
  const database = new DatabaseSync(resolve(copy), { readOnly: true });
  try {
    const tasks = database.prepare('SELECT COUNT(*) AS count FROM Task').get().count;
    const orphans = database.prepare(
      'SELECT task.id, task.userId FROM Task task WHERE NOT EXISTS ' +
      '(SELECT 1 FROM User account WHERE account.id = task.userId) ORDER BY task.id',
    ).all();
    console.log(JSON.stringify({ tasks, orphanCount: orphans.length, orphans }, null, 2));
    process.exitCode = orphans.length ? 2 : 0;
  } finally {
    database.close();
  }
}
