-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clerkId" TEXT NOT NULL,
    "email" TEXT,
    "firstName" TEXT,
    "lastName" TEXT,
    "imageUrl" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clerkId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "OrganizationMembership" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrganizationMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "OrganizationMembership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FixtureAgentMemory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "payloadJson" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "StoredFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "originalName" TEXT NOT NULL,
    "storedPath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "organizationId" TEXT,
    "uploadedById" TEXT,
    CONSTRAINT "StoredFile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DrawingUpload" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storedFileId" TEXT NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "pageCount" INTEGER,
    "label" TEXT,
    "organizationId" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DrawingUpload_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "StoredFile" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DrawingUpload_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FixtureScheduleExtractionRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "drawingUploadId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "step" TEXT,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" DATETIME,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "traceJson" TEXT,
    "previewJson" TEXT,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FixtureScheduleExtractionRun_drawingUploadId_fkey" FOREIGN KEY ("drawingUploadId") REFERENCES "DrawingUpload" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FixtureSchedule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "drawingUploadId" TEXT NOT NULL,
    "extractionRunId" TEXT,
    "committedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "organizationId" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FixtureSchedule_drawingUploadId_fkey" FOREIGN KEY ("drawingUploadId") REFERENCES "DrawingUpload" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FixtureSchedule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "FixtureScheduleLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "fixtureScheduleId" TEXT NOT NULL,
    "tag" TEXT NOT NULL,
    "sortIndex" INTEGER NOT NULL DEFAULT 0,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "description" TEXT,
    "manufacturer" TEXT,
    "catalogNumber" TEXT,
    "model" TEXT,
    "lampType" TEXT,
    "wattage" TEXT,
    "load" TEXT,
    "wattsPerFoot" TEXT,
    "driver" TEXT,
    "voltage" TEXT,
    "mounting" TEXT,
    "dimming" TEXT,
    "colorTemp" TEXT,
    "lumens" TEXT,
    "roomOrArea" TEXT,
    "sheetReference" TEXT,
    "remarks" TEXT,
    "extraFieldsJson" TEXT,
    "sourcePageNumbersJson" TEXT,
    "confidence" REAL,
    "manufacturerEnrichmentJson" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FixtureScheduleLine_fixtureScheduleId_fkey" FOREIGN KEY ("fixtureScheduleId") REFERENCES "FixtureSchedule" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "User_clerkId_key" ON "User"("clerkId");

-- CreateIndex
CREATE UNIQUE INDEX "Organization_clerkId_key" ON "Organization"("clerkId");

-- CreateIndex
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

-- CreateIndex
CREATE INDEX "OrganizationMembership_organizationId_idx" ON "OrganizationMembership"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationMembership_userId_organizationId_key" ON "OrganizationMembership"("userId", "organizationId");

-- CreateIndex
CREATE INDEX "StoredFile_organizationId_idx" ON "StoredFile"("organizationId");

-- CreateIndex
CREATE INDEX "DrawingUpload_organizationId_idx" ON "DrawingUpload"("organizationId");

-- CreateIndex
CREATE INDEX "DrawingUpload_createdById_createdAt_idx" ON "DrawingUpload"("createdById", "createdAt");

-- CreateIndex
CREATE INDEX "FixtureScheduleExtractionRun_drawingUploadId_createdAt_idx" ON "FixtureScheduleExtractionRun"("drawingUploadId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FixtureSchedule_drawingUploadId_key" ON "FixtureSchedule"("drawingUploadId");

-- CreateIndex
CREATE INDEX "FixtureSchedule_organizationId_idx" ON "FixtureSchedule"("organizationId");

-- CreateIndex
CREATE INDEX "FixtureScheduleLine_fixtureScheduleId_idx" ON "FixtureScheduleLine"("fixtureScheduleId");

-- CreateIndex
CREATE UNIQUE INDEX "FixtureScheduleLine_fixtureScheduleId_tag_key" ON "FixtureScheduleLine"("fixtureScheduleId", "tag");
