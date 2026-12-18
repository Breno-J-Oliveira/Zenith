CREATE TABLE "TaskChecklist" (
 "taskId" TEXT NOT NULL PRIMARY KEY REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "items" TEXT NOT NULL,
 "revision" INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE "DailyReview" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "date" TEXT NOT NULL,
 "note" TEXT NOT NULL,
 "revision" INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX "DailyReview_userId_date_key" ON "DailyReview"("userId","date");
CREATE TABLE "FocusSession" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "userId" TEXT NOT NULL,
 "taskId" TEXT NOT NULL REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "durationSeconds" INTEGER NOT NULL,
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "FocusSession_userId_createdAt_idx" ON "FocusSession"("userId","createdAt");
CREATE INDEX "FocusSession_taskId_idx" ON "FocusSession"("taskId");
