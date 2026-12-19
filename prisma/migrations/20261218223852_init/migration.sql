-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateTable
CREATE TABLE "ApiCache" (
    "key" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "response" JSONB NOT NULL,
    "status" INTEGER NOT NULL,
    "creditsUsed" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiCache_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "Application" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "legalName" TEXT NOT NULL,
    "brand" TEXT,
    "website" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "contactPhone" TEXT,
    "declaredCategory" TEXT NOT NULL,
    "claimedEmployees" INTEGER,
    "claimedFounded" INTEGER,
    "claimedVolumeInr" DOUBLE PRECISION,
    "hqCity" TEXT,
    "hqCountry" TEXT,
    "address" TEXT,
    "founders" JSONB NOT NULL,
    "websiteText" TEXT,
    "decision" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',

    CONSTRAINT "Application_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Fingerprint" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Fingerprint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaseFile" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decision" TEXT NOT NULL,
    "trustScore" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "signals" JSONB NOT NULL,
    "entity" JSONB NOT NULL,
    "humanChecklist" JSONB NOT NULL,
    "investigation" JSONB,
    "links" JSONB,
    "creditsUsed" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "timingsMs" JSONB NOT NULL,
    "full" JSONB NOT NULL,

    CONSTRAINT "CaseFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Review" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "caseFileId" TEXT,
    "reviewer" TEXT NOT NULL DEFAULT 'reviewer',
    "action" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Snapshot" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "data" JSONB NOT NULL,

    CONSTRAINT "Snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "signalId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledged" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Sanction" (
    "id" TEXT NOT NULL,
    "list" TEXT NOT NULL,
    "sourceId" TEXT,
    "name" TEXT NOT NULL,
    "type" TEXT,
    "country" TEXT,
    "program" TEXT,

    CONSTRAINT "Sanction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApiCache_provider_expiresAt_idx" ON "ApiCache"("provider", "expiresAt");

-- CreateIndex
CREATE INDEX "Application_domain_idx" ON "Application"("domain");

-- CreateIndex
CREATE INDEX "Application_decision_idx" ON "Application"("decision");

-- CreateIndex
CREATE INDEX "Fingerprint_type_value_idx" ON "Fingerprint"("type", "value");

-- CreateIndex
CREATE INDEX "Fingerprint_applicationId_idx" ON "Fingerprint"("applicationId");

-- CreateIndex
CREATE INDEX "CaseFile_applicationId_createdAt_idx" ON "CaseFile"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "CaseFile_decision_idx" ON "CaseFile"("decision");

-- CreateIndex
CREATE INDEX "Review_applicationId_idx" ON "Review"("applicationId");

-- CreateIndex
CREATE INDEX "Snapshot_applicationId_createdAt_idx" ON "Snapshot"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "Alert_applicationId_createdAt_idx" ON "Alert"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "Sanction_list_idx" ON "Sanction"("list");

-- AddForeignKey
ALTER TABLE "Fingerprint" ADD CONSTRAINT "Fingerprint_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseFile" ADD CONSTRAINT "CaseFile_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Snapshot" ADD CONSTRAINT "Snapshot_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Trigram indexes for fuzzy matching (DESIGN 11): sanctions names and website text (N3).
CREATE INDEX IF NOT EXISTS "Sanction_name_trgm_idx" ON "Sanction" USING GIN ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "Application_websiteText_trgm_idx" ON "Application" USING GIN ("websiteText" gin_trgm_ops);
