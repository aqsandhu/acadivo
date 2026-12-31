-- Cash office: roles CASHIER and SUPER_CASHIER, cash drawers, reversals of wrong receipts.
-- CreateEnum
CREATE TYPE "CashSessionStatus" AS ENUM ('OPEN', 'CLOSED', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "CashDirection" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "CashSource" AS ENUM ('FEE', 'CANTEEN_TOPUP', 'LIBRARY_FINE', 'PLAN_PAYMENT', 'OTHER_INCOME', 'EXPENSE', 'BANK_DEPOSIT', 'REFUND', 'REVERSAL');

-- CreateEnum
CREATE TYPE "PaymentReversalKind" AS ENUM ('FEE', 'PLAN');

-- CreateEnum
CREATE TYPE "PaymentReversalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "UserRole" ADD VALUE 'CASHIER';
ALTER TYPE "UserRole" ADD VALUE 'SUPER_CASHIER';

-- AlterTable
ALTER TABLE "BillingPayment" ADD COLUMN     "effect" JSONB,
ADD COLUMN     "receiptNumber" TEXT;

-- CreateTable
CREATE TABLE "CashSession" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "openKey" TEXT,
    "status" "CashSessionStatus" NOT NULL DEFAULT 'OPEN',
    "openingFloat" DECIMAL(12,2) NOT NULL,
    "openingNote" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "expectedAmount" DECIMAL(12,2),
    "countedAmount" DECIMAL(12,2),
    "denominations" JSONB,
    "closingNote" TEXT,
    "receivedAmount" DECIMAL(12,2),
    "confirmedAt" TIMESTAMP(3),
    "confirmedBy" TEXT,
    "confirmNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CashSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "direction" "CashDirection" NOT NULL,
    "source" "CashSource" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "sourceId" TEXT,
    "description" TEXT NOT NULL,
    "partyName" TEXT,
    "reference" TEXT,
    "voucherNumber" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentReversal" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "PaymentReversalKind" NOT NULL,
    "paymentId" TEXT NOT NULL,
    "activeKey" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "PaymentReversalStatus" NOT NULL DEFAULT 'PENDING',
    "requestedBy" TEXT NOT NULL,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "planRolledBack" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentReversal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CashSession_number_key" ON "CashSession"("number");

-- CreateIndex
CREATE UNIQUE INDEX "CashSession_openKey_key" ON "CashSession"("openKey");

-- CreateIndex
CREATE INDEX "CashSession_tenantId_status_idx" ON "CashSession"("tenantId", "status");

-- CreateIndex
CREATE INDEX "CashSession_tenantId_openedAt_idx" ON "CashSession"("tenantId", "openedAt");

-- CreateIndex
CREATE INDEX "CashSession_cashierId_openedAt_idx" ON "CashSession"("cashierId", "openedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CashEntry_voucherNumber_key" ON "CashEntry"("voucherNumber");

-- CreateIndex
CREATE INDEX "CashEntry_tenantId_createdAt_idx" ON "CashEntry"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "CashEntry_sessionId_idx" ON "CashEntry"("sessionId");

-- CreateIndex
CREATE INDEX "CashEntry_cashierId_createdAt_idx" ON "CashEntry"("cashierId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CashEntry_source_sourceId_key" ON "CashEntry"("source", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReversal_activeKey_key" ON "PaymentReversal"("activeKey");

-- CreateIndex
CREATE INDEX "PaymentReversal_tenantId_status_idx" ON "PaymentReversal"("tenantId", "status");

-- CreateIndex
CREATE INDEX "PaymentReversal_paymentId_idx" ON "PaymentReversal"("paymentId");

-- CreateIndex
CREATE INDEX "PaymentReversal_requestedBy_idx" ON "PaymentReversal"("requestedBy");

-- CreateIndex
CREATE UNIQUE INDEX "BillingPayment_receiptNumber_key" ON "BillingPayment"("receiptNumber");

-- AddForeignKey
ALTER TABLE "CashEntry" ADD CONSTRAINT "CashEntry_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "CashSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

