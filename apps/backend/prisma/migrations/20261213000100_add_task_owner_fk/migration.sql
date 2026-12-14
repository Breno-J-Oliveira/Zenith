PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;

-- Interrompe antes de reconstruir Task caso existam vínculos sem dono.
CREATE TEMP TABLE "_zenith_task_owner_preflight" (
    "has_orphans" INTEGER NOT NULL CONSTRAINT "Task_userId_requires_existing_User" CHECK ("has_orphans" = 0)
);
INSERT OR ROLLBACK INTO "_zenith_task_owner_preflight" ("has_orphans")
SELECT EXISTS (
    SELECT 1 FROM "Task" AS task
    WHERE NOT EXISTS (SELECT 1 FROM "User" AS account WHERE account."id" = task."userId")
);
DROP TABLE "_zenith_task_owner_preflight";

CREATE TABLE "new_Task" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "goalId" TEXT,
    "milestoneId" TEXT,
    "routineId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "date" TEXT,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "time" TEXT,
    "duration" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Task_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Task_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT OR ROLLBACK INTO "new_Task" (
    "id", "userId", "goalId", "milestoneId", "routineId", "title", "description",
    "status", "date", "completed", "time", "duration", "createdAt"
)
SELECT
    "id", "userId", "goalId", "milestoneId", "routineId", "title", "description",
    "status", "date", "completed", "time", "duration", "createdAt"
FROM "Task";
DROP TABLE "Task";
ALTER TABLE "new_Task" RENAME TO "Task";
CREATE INDEX "Task_userId_idx" ON "Task" ("userId");
CREATE INDEX "Task_goalId_idx" ON "Task" ("goalId");
CREATE INDEX "Task_routineId_idx" ON "Task" ("routineId");
CREATE INDEX "Task_date_idx" ON "Task" ("date");

COMMIT;
