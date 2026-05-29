-- CreateTable
CREATE TABLE "FixtureIntakeDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "projectName" TEXT,
    "contentType" TEXT,
    "storedPath" TEXT NOT NULL,
    "documentType" TEXT NOT NULL DEFAULT 'unknown',
    "status" TEXT NOT NULL DEFAULT 'uploaded',
    "classificationReason" TEXT,
    "extractionWarningsJson" TEXT NOT NULL DEFAULT '[]',
    "updatedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "FixtureIntakeSeed" (
    "fixtureId" TEXT NOT NULL PRIMARY KEY,
    "documentId" TEXT NOT NULL,
    "seedJson" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FixtureIntakeSeed_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "FixtureIntakeDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FixtureIntakeSpecFindResult" (
    "fixtureId" TEXT NOT NULL PRIMARY KEY,
    "resultJson" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FixtureIntakeSpecFindResult_fixtureId_fkey" FOREIGN KEY ("fixtureId") REFERENCES "FixtureIntakeSeed" ("fixtureId") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FixtureIntakeModelConfigureResult" (
    "fixtureId" TEXT NOT NULL PRIMARY KEY,
    "resultJson" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FixtureIntakeModelConfigureResult_fixtureId_fkey" FOREIGN KEY ("fixtureId") REFERENCES "FixtureIntakeSeed" ("fixtureId") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "FixtureIntakeDocument_updatedAt_idx" ON "FixtureIntakeDocument"("updatedAt");

-- CreateIndex
CREATE INDEX "FixtureIntakeSeed_documentId_idx" ON "FixtureIntakeSeed"("documentId");
