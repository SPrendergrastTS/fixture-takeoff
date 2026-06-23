-- CreateTable
CREATE TABLE "FixtureIntakeBidLink" (
    "specDocumentId" TEXT NOT NULL,
    "bidDocumentId" TEXT NOT NULL,
    "linkJson" TEXT NOT NULL,
    "uploadedAt" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("specDocumentId", "bidDocumentId")
);

-- CreateTable
CREATE TABLE "ProcurementQuestion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectDocumentId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "questionJson" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "FixtureIntakeBidLink_specDocumentId_uploadedAt_idx" ON "FixtureIntakeBidLink"("specDocumentId", "uploadedAt");

-- CreateIndex
CREATE INDEX "FixtureIntakeBidLink_bidDocumentId_idx" ON "FixtureIntakeBidLink"("bidDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "ProcurementQuestion_projectDocumentId_dedupeKey_key" ON "ProcurementQuestion"("projectDocumentId", "dedupeKey");

-- CreateIndex
CREATE INDEX "ProcurementQuestion_projectDocumentId_status_idx" ON "ProcurementQuestion"("projectDocumentId", "status");
