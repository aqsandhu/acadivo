-- CreateEnum
CREATE TYPE "LiveClassProvider" AS ENUM ('JITSI', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "LiveClassStatus" AS ENUM ('SCHEDULED', 'LIVE', 'ENDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LiveAttendanceStatus" AS ENUM ('PRESENT', 'LATE', 'ABSENT', 'EXCUSED');

-- CreateEnum
CREATE TYPE "PtmMode" AS ENUM ('IN_PERSON', 'ONLINE');

-- CreateEnum
CREATE TYPE "PtmEventStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PtmSlotStatus" AS ENUM ('OPEN', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PtmBookingStatus" AS ENUM ('BOOKED', 'CANCELLED', 'COMPLETED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "StaffModulePermission" AS ENUM ('LIBRARIAN', 'CANTEEN_MANAGER');

-- CreateEnum
CREATE TYPE "LibraryCopyStatus" AS ENUM ('AVAILABLE', 'ON_LOAN', 'ON_HOLD', 'LOST', 'DAMAGED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "LibraryLoanStatus" AS ENUM ('ACTIVE', 'RETURNED', 'LOST');

-- CreateEnum
CREATE TYPE "LibraryFineStatus" AS ENUM ('NONE', 'UNPAID', 'PAID', 'WAIVED', 'CHARGED_TO_FEE');

-- CreateEnum
CREATE TYPE "LibraryHoldStatus" AS ENUM ('WAITING', 'READY', 'FULFILLED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "CanteenOrderStatus" AS ENUM ('PLACED', 'PREPARING', 'READY', 'COLLECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CanteenTxnType" AS ENUM ('TOPUP', 'ORDER', 'REFUND', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "TransportTripType" AS ENUM ('PICKUP', 'DROP');

-- CreateEnum
CREATE TYPE "TransportTripStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TransportRiderStatus" AS ENUM ('WAITING', 'BOARDED', 'DROPPED', 'ABSENT');

-- CreateEnum
CREATE TYPE "AlumniLeaveReason" AS ENUM ('GRADUATED', 'LEFT');

-- CreateEnum
CREATE TYPE "AlumniPostKind" AS ENUM ('EVENT', 'NEWS', 'JOB', 'INTERNSHIP');

-- CreateEnum
CREATE TYPE "AlumniPostStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "AlumniRsvpStatus" AS ENUM ('GOING', 'MAYBE', 'NOT_GOING');

-- CreateEnum
CREATE TYPE "MentorshipRequestStatus" AS ENUM ('PENDING_ADMIN', 'PENDING_MENTOR', 'ACCEPTED', 'DECLINED', 'REJECTED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'TRANSPORT';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TenantType" ADD VALUE 'INSTITUTE';
ALTER TYPE "TenantType" ADD VALUE 'ACADEMY';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "UserRole" ADD VALUE 'DRIVER';
ALTER TYPE "UserRole" ADD VALUE 'ALUMNI';

-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "aiAssisted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SchoolSubscription" ADD COLUMN     "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Tenant" ALTER COLUMN "maxTeachers" SET DEFAULT 10000,
ALTER COLUMN "maxStudents" SET DEFAULT 100000;

-- CreateTable
CREATE TABLE "LiveClass" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "provider" "LiveClassProvider" NOT NULL DEFAULT 'JITSI',
    "roomName" TEXT,
    "externalUrl" TEXT,
    "recordingUrl" TEXT,
    "status" "LiveClassStatus" NOT NULL DEFAULT 'SCHEDULED',
    "seriesId" TEXT,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "reminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LiveClass_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiveClassAttendance" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "liveClassId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "status" "LiveAttendanceStatus" NOT NULL DEFAULT 'PRESENT',
    "source" TEXT NOT NULL DEFAULT 'AUTO',
    "firstJoinedAt" TIMESTAMP(3),
    "lastJoinedAt" TIMESTAMP(3),
    "joinCount" INTEGER NOT NULL DEFAULT 0,
    "joinedVia" TEXT,
    "markedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LiveClassAttendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PtmEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'SCHOOL',
    "createdBy" TEXT NOT NULL,
    "cancelCutoffHours" INTEGER NOT NULL DEFAULT 6,
    "status" "PtmEventStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PtmEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PtmSlot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "eventId" TEXT,
    "teacherId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "mode" "PtmMode" NOT NULL DEFAULT 'IN_PERSON',
    "location" TEXT,
    "roomName" TEXT,
    "externalUrl" TEXT,
    "status" "PtmSlotStatus" NOT NULL DEFAULT 'OPEN',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PtmSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PtmBooking" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "eventId" TEXT,
    "teacherId" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "status" "PtmBookingStatus" NOT NULL DEFAULT 'BOOKED',
    "agenda" TEXT,
    "teacherNotes" TEXT,
    "notesVisibleToParent" BOOLEAN NOT NULL DEFAULT false,
    "activeSlotKey" TEXT,
    "activeChildKey" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" TEXT,
    "cancelReason" TEXT,
    "dayReminderSentAt" TIMESTAMP(3),
    "hourReminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PtmBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AiUsage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiInteraction" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "questionId" TEXT,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "tier" TEXT,
    "provider" TEXT,
    "model" TEXT,
    "input" TEXT,
    "output" TEXT,
    "verdict" TEXT,
    "result" JSONB,
    "blockReason" TEXT,
    "errorCode" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd" BIGINT NOT NULL DEFAULT 0,
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiInteraction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentAiSubscription" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "quota" INTEGER NOT NULL,
    "used" INTEGER NOT NULL DEFAULT 0,
    "purchasedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentAiSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "payerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "tier" TEXT,
    "studentId" TEXT,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'PKR',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "gateway" TEXT,
    "gatewayRef" TEXT,
    "transactionId" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffModuleGrant" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "permission" "StaffModulePermission" NOT NULL,
    "grantedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffModuleGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibrarySettings" (
    "tenantId" TEXT NOT NULL,
    "loanDaysStudent" INTEGER NOT NULL DEFAULT 14,
    "loanDaysTeacher" INTEGER NOT NULL DEFAULT 30,
    "loanDaysStaff" INTEGER NOT NULL DEFAULT 30,
    "maxLoansStudent" INTEGER NOT NULL DEFAULT 3,
    "maxLoansTeacher" INTEGER NOT NULL DEFAULT 10,
    "maxLoansStaff" INTEGER NOT NULL DEFAULT 10,
    "maxRenewals" INTEGER NOT NULL DEFAULT 2,
    "finePerDay" DECIMAL(10,2) NOT NULL DEFAULT 10,
    "maxFinePerLoan" DECIMAL(10,2),
    "graceDays" INTEGER NOT NULL DEFAULT 0,
    "lostBookCharge" DECIMAL(10,2) NOT NULL DEFAULT 1000,
    "holdPickupDays" INTEGER NOT NULL DEFAULT 3,
    "chargeFinesToFee" BOOLEAN NOT NULL DEFAULT false,
    "reminderDaysBefore" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibrarySettings_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "LibraryBook" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "author" TEXT,
    "isbn" TEXT,
    "category" TEXT,
    "language" TEXT NOT NULL DEFAULT 'English',
    "publisher" TEXT,
    "publishYear" INTEGER,
    "edition" TEXT,
    "description" TEXT,
    "coverImageUrl" TEXT,
    "shelfLocation" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "LibraryBook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryCopy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "accessionNumber" TEXT NOT NULL,
    "barcode" TEXT,
    "status" "LibraryCopyStatus" NOT NULL DEFAULT 'AVAILABLE',
    "condition" TEXT,
    "shelfLocation" TEXT,
    "price" DECIMAL(10,2),
    "acquiredAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "LibraryCopy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryLoan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "copyId" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "borrowerId" TEXT NOT NULL,
    "borrowerRole" "UserRole" NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "returnedAt" TIMESTAMP(3),
    "renewCount" INTEGER NOT NULL DEFAULT 0,
    "status" "LibraryLoanStatus" NOT NULL DEFAULT 'ACTIVE',
    "issuedBy" TEXT,
    "returnedTo" TEXT,
    "returnCondition" TEXT,
    "fineAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "fineStatus" "LibraryFineStatus" NOT NULL DEFAULT 'NONE',
    "fineSettledAt" TIMESTAMP(3),
    "fineSettledBy" TEXT,
    "feeRecordId" TEXT,
    "lastReminderAt" TIMESTAMP(3),
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryLoan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryHold" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userRole" "UserRole" NOT NULL,
    "status" "LibraryHoldStatus" NOT NULL DEFAULT 'WAITING',
    "copyId" TEXT,
    "readyAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "fulfilledAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LibraryHold_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanteenSettings" (
    "tenantId" TEXT NOT NULL,
    "isOpen" BOOLEAN NOT NULL DEFAULT true,
    "orderCutoff" TEXT NOT NULL DEFAULT '09:30',
    "maxAdvanceDays" INTEGER NOT NULL DEFAULT 7,
    "allowStudentOrders" BOOLEAN NOT NULL DEFAULT true,
    "lowBalanceThreshold" DECIMAL(10,2) NOT NULL DEFAULT 200,
    "openDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanteenSettings_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "CanteenItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameUr" TEXT,
    "description" TEXT,
    "price" DECIMAL(10,2) NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'MEAL',
    "imageUrl" TEXT,
    "availableDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "dailyStock" INTEGER,
    "dietaryTags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "CanteenItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanteenMenuDay" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "itemIds" TEXT[],
    "note" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanteenMenuDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanteenWallet" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "balance" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "dailyLimit" DECIMAL(10,2),
    "lowBalanceNotifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanteenWallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanteenWalletTxn" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "type" "CanteenTxnType" NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "balanceAfter" DECIMAL(10,2),
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "method" "PaymentMethod",
    "orderId" TEXT,
    "gateway" TEXT,
    "gatewayRef" TEXT,
    "transactionId" TEXT,
    "initiatedBy" TEXT,
    "recordedBy" TEXT,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanteenWalletTxn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanteenOrder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "classId" TEXT,
    "sectionId" TEXT,
    "placedBy" TEXT NOT NULL,
    "placedByRole" "UserRole" NOT NULL,
    "forDate" DATE NOT NULL,
    "status" "CanteenOrderStatus" NOT NULL DEFAULT 'PLACED',
    "total" DECIMAL(10,2) NOT NULL,
    "notes" TEXT,
    "preparingAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "collectedAt" TIMESTAMP(3),
    "handledBy" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" TEXT,
    "cancelReason" TEXT,
    "refundedAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanteenOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanteenOrderItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameUr" TEXT,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "lineTotal" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "CanteenOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Driver" (
    "userId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "licenseNumber" TEXT,
    "licenseExpiry" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,

    CONSTRAINT "Driver_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "TransportVehicle" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "plateNumber" TEXT NOT NULL,
    "name" TEXT,
    "capacity" INTEGER NOT NULL DEFAULT 0,
    "driverId" TEXT,
    "helperName" TEXT,
    "helperPhone" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,

    CONSTRAINT "TransportVehicle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransportRoute" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "vehicleId" TEXT,
    "feeStructureId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,

    CONSTRAINT "TransportRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransportStop" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "sequence" INTEGER NOT NULL,
    "pickupTime" TEXT,
    "dropTime" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransportStop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransportAssignment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "stopId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,

    CONSTRAINT "TransportAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransportTrip" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "type" "TransportTripType" NOT NULL,
    "status" "TransportTripStatus" NOT NULL DEFAULT 'ACTIVE',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "endedReason" TEXT,
    "delayMinutes" INTEGER NOT NULL DEFAULT 0,
    "delayNote" TEXT,
    "lastLat" DOUBLE PRECISION,
    "lastLng" DOUBLE PRECISION,
    "lastSpeed" DOUBLE PRECISION,
    "lastHeading" DOUBLE PRECISION,
    "lastPositionAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransportTrip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransportTripRider" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "stopId" TEXT,
    "status" "TransportRiderStatus" NOT NULL DEFAULT 'WAITING',
    "boardedAt" TIMESTAMP(3),
    "droppedAt" TIMESTAMP(3),
    "approachNotifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransportTripRider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransportPosition" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "speed" DOUBLE PRECISION,
    "heading" DOUBLE PRECISION,
    "accuracy" DOUBLE PRECISION,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TransportPosition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlumniProfile" (
    "userId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "batchYear" INTEGER NOT NULL,
    "reason" "AlumniLeaveReason" NOT NULL DEFAULT 'GRADUATED',
    "formerStudentId" TEXT NOT NULL,
    "lastClassName" TEXT,
    "previousStatus" "StudentStatus",
    "currentCity" TEXT,
    "occupation" TEXT,
    "organization" TEXT,
    "university" TEXT,
    "linkedinUrl" TEXT,
    "bio" TEXT,
    "showInDirectory" BOOLEAN NOT NULL DEFAULT false,
    "showCity" BOOLEAN NOT NULL DEFAULT false,
    "showOccupation" BOOLEAN NOT NULL DEFAULT false,
    "showOrganization" BOOLEAN NOT NULL DEFAULT false,
    "showUniversity" BOOLEAN NOT NULL DEFAULT false,
    "showLinkedin" BOOLEAN NOT NULL DEFAULT false,
    "mentorshipOptIn" BOOLEAN NOT NULL DEFAULT false,
    "mentorshipTopics" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,

    CONSTRAINT "AlumniProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AlumniPost" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "kind" "AlumniPostKind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "eventAt" TIMESTAMP(3),
    "location" TEXT,
    "company" TEXT,
    "applyUrl" TEXT,
    "status" "AlumniPostStatus" NOT NULL DEFAULT 'APPROVED',
    "moderatedBy" TEXT,
    "moderatedAt" TIMESTAMP(3),
    "moderationNote" TEXT,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlumniPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlumniComment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlumniComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlumniRsvp" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "AlumniRsvpStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlumniRsvp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MentorshipRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "mentorId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" "MentorshipRequestStatus" NOT NULL DEFAULT 'PENDING_ADMIN',
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "adminNote" TEXT,
    "mentorReply" TEXT,
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MentorshipRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LiveClass_roomName_key" ON "LiveClass"("roomName");

-- CreateIndex
CREATE INDEX "LiveClass_tenantId_startAt_idx" ON "LiveClass"("tenantId", "startAt");

-- CreateIndex
CREATE INDEX "LiveClass_tenantId_sectionId_startAt_idx" ON "LiveClass"("tenantId", "sectionId", "startAt");

-- CreateIndex
CREATE INDEX "LiveClass_tenantId_teacherId_startAt_idx" ON "LiveClass"("tenantId", "teacherId", "startAt");

-- CreateIndex
CREATE INDEX "LiveClass_seriesId_idx" ON "LiveClass"("seriesId");

-- CreateIndex
CREATE INDEX "LiveClass_status_startAt_idx" ON "LiveClass"("status", "startAt");

-- CreateIndex
CREATE INDEX "LiveClassAttendance_tenantId_idx" ON "LiveClassAttendance"("tenantId");

-- CreateIndex
CREATE INDEX "LiveClassAttendance_studentId_idx" ON "LiveClassAttendance"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "LiveClassAttendance_liveClassId_studentId_key" ON "LiveClassAttendance"("liveClassId", "studentId");

-- CreateIndex
CREATE INDEX "PtmEvent_tenantId_date_idx" ON "PtmEvent"("tenantId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "PtmSlot_roomName_key" ON "PtmSlot"("roomName");

-- CreateIndex
CREATE INDEX "PtmSlot_tenantId_teacherId_startAt_idx" ON "PtmSlot"("tenantId", "teacherId", "startAt");

-- CreateIndex
CREATE INDEX "PtmSlot_tenantId_startAt_idx" ON "PtmSlot"("tenantId", "startAt");

-- CreateIndex
CREATE INDEX "PtmSlot_eventId_idx" ON "PtmSlot"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "PtmBooking_activeSlotKey_key" ON "PtmBooking"("activeSlotKey");

-- CreateIndex
CREATE UNIQUE INDEX "PtmBooking_activeChildKey_key" ON "PtmBooking"("activeChildKey");

-- CreateIndex
CREATE INDEX "PtmBooking_tenantId_teacherId_idx" ON "PtmBooking"("tenantId", "teacherId");

-- CreateIndex
CREATE INDEX "PtmBooking_tenantId_parentId_idx" ON "PtmBooking"("tenantId", "parentId");

-- CreateIndex
CREATE INDEX "PtmBooking_tenantId_studentId_idx" ON "PtmBooking"("tenantId", "studentId");

-- CreateIndex
CREATE INDEX "PtmBooking_slotId_idx" ON "PtmBooking"("slotId");

-- CreateIndex
CREATE INDEX "AiUsage_month_idx" ON "AiUsage"("month");

-- CreateIndex
CREATE UNIQUE INDEX "AiUsage_tenantId_month_scope_key" ON "AiUsage"("tenantId", "month", "scope");

-- CreateIndex
CREATE INDEX "AiInteraction_tenantId_createdAt_idx" ON "AiInteraction"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "AiInteraction_questionId_kind_idx" ON "AiInteraction"("questionId", "kind");

-- CreateIndex
CREATE INDEX "AiInteraction_userId_idx" ON "AiInteraction"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentAiSubscription_studentId_key" ON "StudentAiSubscription"("studentId");

-- CreateIndex
CREATE INDEX "StudentAiSubscription_tenantId_idx" ON "StudentAiSubscription"("tenantId");

-- CreateIndex
CREATE INDEX "StudentAiSubscription_periodEnd_idx" ON "StudentAiSubscription"("periodEnd");

-- CreateIndex
CREATE UNIQUE INDEX "BillingPayment_gatewayRef_key" ON "BillingPayment"("gatewayRef");

-- CreateIndex
CREATE INDEX "BillingPayment_tenantId_idx" ON "BillingPayment"("tenantId");

-- CreateIndex
CREATE INDEX "BillingPayment_payerId_idx" ON "BillingPayment"("payerId");

-- CreateIndex
CREATE INDEX "BillingPayment_status_idx" ON "BillingPayment"("status");

-- CreateIndex
CREATE INDEX "StaffModuleGrant_tenantId_permission_idx" ON "StaffModuleGrant"("tenantId", "permission");

-- CreateIndex
CREATE UNIQUE INDEX "StaffModuleGrant_tenantId_userId_permission_key" ON "StaffModuleGrant"("tenantId", "userId", "permission");

-- CreateIndex
CREATE INDEX "LibraryBook_tenantId_isDeleted_idx" ON "LibraryBook"("tenantId", "isDeleted");

-- CreateIndex
CREATE INDEX "LibraryBook_tenantId_isbn_idx" ON "LibraryBook"("tenantId", "isbn");

-- CreateIndex
CREATE INDEX "LibraryBook_tenantId_title_idx" ON "LibraryBook"("tenantId", "title");

-- CreateIndex
CREATE INDEX "LibraryBook_tenantId_category_idx" ON "LibraryBook"("tenantId", "category");

-- CreateIndex
CREATE INDEX "LibraryCopy_tenantId_bookId_idx" ON "LibraryCopy"("tenantId", "bookId");

-- CreateIndex
CREATE INDEX "LibraryCopy_tenantId_status_idx" ON "LibraryCopy"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryCopy_tenantId_accessionNumber_key" ON "LibraryCopy"("tenantId", "accessionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "LibraryCopy_tenantId_barcode_key" ON "LibraryCopy"("tenantId", "barcode");

-- CreateIndex
CREATE INDEX "LibraryLoan_tenantId_status_idx" ON "LibraryLoan"("tenantId", "status");

-- CreateIndex
CREATE INDEX "LibraryLoan_tenantId_borrowerId_status_idx" ON "LibraryLoan"("tenantId", "borrowerId", "status");

-- CreateIndex
CREATE INDEX "LibraryLoan_tenantId_bookId_idx" ON "LibraryLoan"("tenantId", "bookId");

-- CreateIndex
CREATE INDEX "LibraryLoan_tenantId_dueDate_idx" ON "LibraryLoan"("tenantId", "dueDate");

-- CreateIndex
CREATE INDEX "LibraryLoan_copyId_idx" ON "LibraryLoan"("copyId");

-- CreateIndex
CREATE INDEX "LibraryHold_tenantId_bookId_status_idx" ON "LibraryHold"("tenantId", "bookId", "status");

-- CreateIndex
CREATE INDEX "LibraryHold_tenantId_userId_status_idx" ON "LibraryHold"("tenantId", "userId", "status");

-- CreateIndex
CREATE INDEX "CanteenItem_tenantId_isDeleted_idx" ON "CanteenItem"("tenantId", "isDeleted");

-- CreateIndex
CREATE UNIQUE INDEX "CanteenMenuDay_tenantId_date_key" ON "CanteenMenuDay"("tenantId", "date");

-- CreateIndex
CREATE INDEX "CanteenWallet_tenantId_idx" ON "CanteenWallet"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "CanteenWallet_tenantId_studentId_key" ON "CanteenWallet"("tenantId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "CanteenWalletTxn_gatewayRef_key" ON "CanteenWalletTxn"("gatewayRef");

-- CreateIndex
CREATE INDEX "CanteenWalletTxn_tenantId_studentId_idx" ON "CanteenWalletTxn"("tenantId", "studentId");

-- CreateIndex
CREATE INDEX "CanteenWalletTxn_tenantId_type_createdAt_idx" ON "CanteenWalletTxn"("tenantId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "CanteenWalletTxn_walletId_idx" ON "CanteenWalletTxn"("walletId");

-- CreateIndex
CREATE INDEX "CanteenOrder_tenantId_forDate_status_idx" ON "CanteenOrder"("tenantId", "forDate", "status");

-- CreateIndex
CREATE INDEX "CanteenOrder_tenantId_studentId_forDate_idx" ON "CanteenOrder"("tenantId", "studentId", "forDate");

-- CreateIndex
CREATE UNIQUE INDEX "CanteenOrder_tenantId_orderNumber_key" ON "CanteenOrder"("tenantId", "orderNumber");

-- CreateIndex
CREATE INDEX "CanteenOrderItem_tenantId_itemId_idx" ON "CanteenOrderItem"("tenantId", "itemId");

-- CreateIndex
CREATE INDEX "CanteenOrderItem_orderId_idx" ON "CanteenOrderItem"("orderId");

-- CreateIndex
CREATE INDEX "Driver_tenantId_idx" ON "Driver"("tenantId");

-- CreateIndex
CREATE INDEX "TransportVehicle_tenantId_isDeleted_idx" ON "TransportVehicle"("tenantId", "isDeleted");

-- CreateIndex
CREATE INDEX "TransportVehicle_driverId_idx" ON "TransportVehicle"("driverId");

-- CreateIndex
CREATE UNIQUE INDEX "TransportVehicle_tenantId_plateNumber_key" ON "TransportVehicle"("tenantId", "plateNumber");

-- CreateIndex
CREATE INDEX "TransportRoute_tenantId_isDeleted_idx" ON "TransportRoute"("tenantId", "isDeleted");

-- CreateIndex
CREATE INDEX "TransportRoute_vehicleId_idx" ON "TransportRoute"("vehicleId");

-- CreateIndex
CREATE INDEX "TransportStop_tenantId_routeId_sequence_idx" ON "TransportStop"("tenantId", "routeId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "TransportAssignment_studentId_key" ON "TransportAssignment"("studentId");

-- CreateIndex
CREATE INDEX "TransportAssignment_tenantId_routeId_idx" ON "TransportAssignment"("tenantId", "routeId");

-- CreateIndex
CREATE INDEX "TransportAssignment_stopId_idx" ON "TransportAssignment"("stopId");

-- CreateIndex
CREATE INDEX "TransportTrip_tenantId_status_idx" ON "TransportTrip"("tenantId", "status");

-- CreateIndex
CREATE INDEX "TransportTrip_tenantId_startedAt_idx" ON "TransportTrip"("tenantId", "startedAt");

-- CreateIndex
CREATE INDEX "TransportTrip_vehicleId_status_idx" ON "TransportTrip"("vehicleId", "status");

-- CreateIndex
CREATE INDEX "TransportTrip_driverId_status_idx" ON "TransportTrip"("driverId", "status");

-- CreateIndex
CREATE INDEX "TransportTripRider_tenantId_studentId_idx" ON "TransportTripRider"("tenantId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "TransportTripRider_tripId_studentId_key" ON "TransportTripRider"("tripId", "studentId");

-- CreateIndex
CREATE INDEX "TransportPosition_tripId_recordedAt_idx" ON "TransportPosition"("tripId", "recordedAt");

-- CreateIndex
CREATE INDEX "TransportPosition_tenantId_recordedAt_idx" ON "TransportPosition"("tenantId", "recordedAt");

-- CreateIndex
CREATE INDEX "TransportPosition_recordedAt_idx" ON "TransportPosition"("recordedAt");

-- CreateIndex
CREATE INDEX "AlumniProfile_tenantId_batchYear_idx" ON "AlumniProfile"("tenantId", "batchYear");

-- CreateIndex
CREATE INDEX "AlumniProfile_tenantId_showInDirectory_idx" ON "AlumniProfile"("tenantId", "showInDirectory");

-- CreateIndex
CREATE INDEX "AlumniProfile_tenantId_mentorshipOptIn_idx" ON "AlumniProfile"("tenantId", "mentorshipOptIn");

-- CreateIndex
CREATE INDEX "AlumniPost_tenantId_kind_status_isDeleted_idx" ON "AlumniPost"("tenantId", "kind", "status", "isDeleted");

-- CreateIndex
CREATE INDEX "AlumniPost_tenantId_authorId_idx" ON "AlumniPost"("tenantId", "authorId");

-- CreateIndex
CREATE INDEX "AlumniComment_tenantId_postId_idx" ON "AlumniComment"("tenantId", "postId");

-- CreateIndex
CREATE INDEX "AlumniRsvp_tenantId_postId_idx" ON "AlumniRsvp"("tenantId", "postId");

-- CreateIndex
CREATE UNIQUE INDEX "AlumniRsvp_postId_userId_key" ON "AlumniRsvp"("postId", "userId");

-- CreateIndex
CREATE INDEX "MentorshipRequest_tenantId_status_idx" ON "MentorshipRequest"("tenantId", "status");

-- CreateIndex
CREATE INDEX "MentorshipRequest_tenantId_studentId_idx" ON "MentorshipRequest"("tenantId", "studentId");

-- CreateIndex
CREATE INDEX "MentorshipRequest_tenantId_mentorId_idx" ON "MentorshipRequest"("tenantId", "mentorId");

-- AddForeignKey
ALTER TABLE "LiveClassAttendance" ADD CONSTRAINT "LiveClassAttendance_liveClassId_fkey" FOREIGN KEY ("liveClassId") REFERENCES "LiveClass"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PtmSlot" ADD CONSTRAINT "PtmSlot_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "PtmEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PtmBooking" ADD CONSTRAINT "PtmBooking_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "PtmSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PtmBooking" ADD CONSTRAINT "PtmBooking_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "PtmEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryCopy" ADD CONSTRAINT "LibraryCopy_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "LibraryBook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryLoan" ADD CONSTRAINT "LibraryLoan_copyId_fkey" FOREIGN KEY ("copyId") REFERENCES "LibraryCopy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryLoan" ADD CONSTRAINT "LibraryLoan_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "LibraryBook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryHold" ADD CONSTRAINT "LibraryHold_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "LibraryBook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CanteenWalletTxn" ADD CONSTRAINT "CanteenWalletTxn_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "CanteenWallet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CanteenOrderItem" ADD CONSTRAINT "CanteenOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "CanteenOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportRoute" ADD CONSTRAINT "TransportRoute_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "TransportVehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportStop" ADD CONSTRAINT "TransportStop_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "TransportRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportAssignment" ADD CONSTRAINT "TransportAssignment_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "TransportRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportAssignment" ADD CONSTRAINT "TransportAssignment_stopId_fkey" FOREIGN KEY ("stopId") REFERENCES "TransportStop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportTrip" ADD CONSTRAINT "TransportTrip_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "TransportVehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportTrip" ADD CONSTRAINT "TransportTrip_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "TransportRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportTripRider" ADD CONSTRAINT "TransportTripRider_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "TransportTrip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportTripRider" ADD CONSTRAINT "TransportTripRider_stopId_fkey" FOREIGN KEY ("stopId") REFERENCES "TransportStop"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransportPosition" ADD CONSTRAINT "TransportPosition_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "TransportTrip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlumniComment" ADD CONSTRAINT "AlumniComment_postId_fkey" FOREIGN KEY ("postId") REFERENCES "AlumniPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlumniRsvp" ADD CONSTRAINT "AlumniRsvp_postId_fkey" FOREIGN KEY ("postId") REFERENCES "AlumniPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Data: new pricing model (2026-12-22, owner-approved). Normal use is free for every
-- institution, so existing schools get the high abuse ceiling instead of old plan caps,
-- and the built-in tiers carry the approved monthly prices (PKR).
UPDATE "Tenant" SET "maxStudents" = GREATEST("maxStudents", 100000), "maxTeachers" = GREATEST("maxTeachers", 10000);
UPDATE "PlatformPlan" SET "priceMonthly" = 0     WHERE "tier" = 'FREE';
UPDATE "PlatformPlan" SET "priceMonthly" = 2999  WHERE "tier" = 'BASIC';
UPDATE "PlatformPlan" SET "priceMonthly" = 6999  WHERE "tier" = 'STANDARD';
UPDATE "PlatformPlan" SET "priceMonthly" = 14999 WHERE "tier" = 'PREMIUM';
