-- Sumsub webhook journal + event-level idempotence (behind SUMSUB_ENABLED).
-- Additive only: new table, no change to existing tables/data, no balance or
-- transaction touched. Fixes the dedup collision where a GREEN after a RED on
-- the same applicant was dropped as a "duplicate".

CREATE TABLE "SumsubWebhookEvent" (
    "id" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "applicantId" TEXT,
    "externalUserId" TEXT,
    "type" TEXT,
    "reviewAnswer" TEXT,
    "reviewRejectType" TEXT,
    "rejectLabels" TEXT[] NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL,
    "outcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SumsubWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SumsubWebhookEvent_eventKey_idx" ON "SumsubWebhookEvent"("eventKey");
CREATE INDEX "SumsubWebhookEvent_applicantId_idx" ON "SumsubWebhookEvent"("applicantId");
CREATE INDEX "SumsubWebhookEvent_createdAt_idx" ON "SumsubWebhookEvent"("createdAt");
