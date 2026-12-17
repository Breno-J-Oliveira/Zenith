CREATE TABLE "DayPlan" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "userId" TEXT NOT NULL,
 "date" TEXT NOT NULL,
 "capacityMinutes" INTEGER NOT NULL DEFAULT 480,
 "priorities" TEXT NOT NULL DEFAULT '[]',
 "revision" INTEGER NOT NULL DEFAULT 1,
 CONSTRAINT "DayPlan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "DayPlan_userId_date_key" ON "DayPlan"("userId", "date");
