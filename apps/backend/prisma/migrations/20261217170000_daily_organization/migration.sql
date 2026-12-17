ALTER TABLE "Task" ADD COLUMN "deadline" TEXT;
ALTER TABLE "Task" ADD COLUMN "bucket" TEXT NOT NULL DEFAULT 'inbox' CHECK ("bucket" IN ('inbox', 'someday', 'archived'));
ALTER TABLE "Routine" ADD COLUMN "resumeOn" TEXT;
