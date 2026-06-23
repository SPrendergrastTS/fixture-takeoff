import { db } from "@/lib/repos/db";

type FixtureIntakeResultRow = {
  fixtureId: string;
  resultJson: string;
  updatedAt: Date;
  createdAt: Date;
};

export type FixtureIntakeDocumentRow = {
  id: string;
  filename: string;
  projectName: string | null;
  contentType: string | null;
  storedPath: string;
  documentType: string;
  status: string;
  classificationReason: string | null;
  extractionWarningsJson: string;
  updatedAt: Date;
  createdAt: Date;
};

export type FixtureIntakeSeedRow = {
  fixtureId: string;
  documentId: string;
  seedJson: string;
  updatedAt: Date;
  createdAt: Date;
};

type FixtureIntakeSeedWithResults = {
  fixtureId: string;
  documentId: string;
  seedJson: string;
  updatedAt: Date;
  createdAt: Date;
  specFindResult: FixtureIntakeResultRow | null;
  modelConfigureResult: FixtureIntakeResultRow | null;
};

export type FixtureIntakeDocumentWithFixtures = {
  id: string;
  filename: string;
  projectName: string | null;
  contentType: string | null;
  storedPath: string;
  documentType: string;
  status: string;
  classificationReason: string | null;
  extractionWarningsJson: string;
  updatedAt: Date;
  createdAt: Date;
  fixtures: FixtureIntakeSeedWithResults[];
};

export async function listFixtureIntakeDocumentRowsFromDb(): Promise<
  FixtureIntakeDocumentRow[]
> {
  return db.fixtureIntakeDocument.findMany({
    orderBy: { updatedAt: "desc" },
  }) as Promise<FixtureIntakeDocumentRow[]>;
}

export async function listFixtureIntakeDocumentsFromDb(): Promise<
  FixtureIntakeDocumentWithFixtures[]
> {
  return db.fixtureIntakeDocument.findMany({
    orderBy: { updatedAt: "desc" },
    include: {
      fixtures: {
        include: {
          specFindResult: true,
          modelConfigureResult: true,
        },
      },
    },
  }) as Promise<FixtureIntakeDocumentWithFixtures[]>;
}

export async function listFixtureIntakeSeedRefsFromDb(): Promise<
  Array<Pick<FixtureIntakeSeedRow, "fixtureId" | "documentId">>
> {
  return db.fixtureIntakeSeed.findMany({
    select: { fixtureId: true, documentId: true },
  }) as Promise<Array<Pick<FixtureIntakeSeedRow, "fixtureId" | "documentId">>>;
}

export async function listFixtureIntakeSeedsForDocumentFromDb(
  documentId: string
): Promise<Array<Pick<FixtureIntakeSeedRow, "fixtureId" | "documentId" | "seedJson">>> {
  return db.fixtureIntakeSeed.findMany({
    where: { documentId },
    select: { fixtureId: true, documentId: true, seedJson: true },
  }) as Promise<Array<Pick<FixtureIntakeSeedRow, "fixtureId" | "documentId" | "seedJson">>>;
}

export async function upsertFixtureIntakeDocument(data: {
  id: string;
  filename: string;
  projectName: string | null;
  contentType: string | null;
  storedPath: string;
  documentType: string;
  status: string;
  classificationReason: string | null;
  extractionWarningsJson: string;
  updatedAt: Date;
}) {
  return db.fixtureIntakeDocument.upsert({
    where: { id: data.id },
    create: data,
    update: {
      filename: data.filename,
      projectName: data.projectName,
      contentType: data.contentType,
      storedPath: data.storedPath,
      documentType: data.documentType,
      status: data.status,
      classificationReason: data.classificationReason,
      extractionWarningsJson: data.extractionWarningsJson,
      updatedAt: data.updatedAt,
    },
  });
}

export async function updateFixtureIntakeDocumentProjectName(
  documentId: string,
  projectName: string,
  updatedAt: Date
) {
  return db.fixtureIntakeDocument.update({
    where: { id: documentId },
    data: {
      projectName,
      updatedAt,
    },
  }) as Promise<FixtureIntakeDocumentRow>;
}

export async function deleteFixtureIntakeDocumentFromDb(documentId: string) {
  return db.fixtureIntakeDocument.delete({ where: { id: documentId } });
}

export async function upsertFixtureIntakeSeeds(
  documentId: string,
  seeds: Array<{ fixtureId: string; seedJson: string; updatedAt: Date }>
) {
  await db.fixtureIntakeSeed.upsertManyForDocument({ documentId, seeds });
}

export async function upsertFixtureIntakeSeed(
  documentId: string,
  seed: { fixtureId: string; seedJson: string; updatedAt: Date }
) {
  return db.fixtureIntakeSeed.upsert({
    where: { fixtureId: seed.fixtureId },
    create: {
      fixtureId: seed.fixtureId,
      documentId,
      seedJson: seed.seedJson,
      updatedAt: seed.updatedAt,
    },
    update: {
      documentId,
      seedJson: seed.seedJson,
      updatedAt: seed.updatedAt,
    },
  });
}

export async function upsertFixtureIntakeSpecFindResults(
  results: Array<{ fixtureId: string; resultJson: string; updatedAt: Date }>
) {
  await db.fixtureIntakeSpecFindResult.upsertMany({ data: results });
}

export async function upsertFixtureIntakeModelConfigureResults(
  results: Array<{ fixtureId: string; resultJson: string; updatedAt: Date }>
) {
  await db.fixtureIntakeModelConfigureResult.upsertMany({ data: results });
}
