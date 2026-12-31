-- A canteen top-up typed wrong at the counter can be taken back like a fee receipt.
ALTER TYPE "PaymentReversalKind" ADD VALUE IF NOT EXISTS 'CANTEEN';
