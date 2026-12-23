-- Student AI: daily soft limit + cheaper fallback model instead of a monthly check count (owner, 2026-12-23).

-- AlterTable
ALTER TABLE "AiInteraction" ADD COLUMN     "fallback" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "StudentAiSubscription" ALTER COLUMN "quota" SET DEFAULT 0;

-- CreateTable
CREATE TABLE "StudentAiDailyUsage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "checks" INTEGER NOT NULL DEFAULT 0,
    "fallbackChecks" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentAiDailyUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StudentAiDailyUsage_tenantId_day_idx" ON "StudentAiDailyUsage"("tenantId", "day");

-- CreateIndex
CREATE INDEX "StudentAiDailyUsage_day_idx" ON "StudentAiDailyUsage"("day");

-- CreateIndex
CREATE UNIQUE INDEX "StudentAiDailyUsage_studentId_day_key" ON "StudentAiDailyUsage"("studentId", "day");


-- Data: the monthly check count of existing Student AI plans is no longer used (the plan now has a
-- daily soft limit set in AI settings), so its legacy counters are cleared. Periods are unchanged.
UPDATE "StudentAiSubscription" SET "quota" = 0, "used" = 0;

-- Data: drop the obsolete "monthlyVerifications" from stored AI settings (the new daily-limit
-- fields take their defaults until a super admin edits them).
UPDATE "PlatformSetting" SET "value" = "value" #- '{student,monthlyVerifications}' WHERE "key" = 'ai';
