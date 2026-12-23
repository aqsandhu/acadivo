-- AlterTable
ALTER TABLE "BillingPayment" ADD COLUMN     "method" TEXT,
ADD COLUMN     "note" TEXT,
ADD COLUMN     "recordedBy" TEXT,
ADD COLUMN     "reference" TEXT;

-- AlterTable
ALTER TABLE "SchoolSubscription" ADD COLUMN     "paymentReference" TEXT;

-- CreateIndex
CREATE INDEX "BillingPayment_method_reference_idx" ON "BillingPayment"("method", "reference");

