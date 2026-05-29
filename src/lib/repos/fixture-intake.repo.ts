import { prisma } from "@/lib/repos/db";

export async function listFixtureIntakeDocumentsFromDb() {
  return prisma.fixtureIntakeDocument.findMany({
    orderBy: { updatedAt: "desc" },
    include: {
      fixtures: {
        include: {
          specFindResult: true,
          modelConfigureResult: true,
        },
      },
    },
  });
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
  return prisma.fixtureIntakeDocument.upsert({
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

export async function deleteFixtureIntakeDocumentFromDb(documentId: string) {
  return prisma.fixtureIntakeDocument.delete({ where: { id: documentId } });
}

export async function upsertFixtureIntakeSeeds(
  documentId: string,
  seeds: Array<{ fixtureId: string; seedJson: string; updatedAt: Date }>
) {
  if (seeds.length === 0) {
    await prisma.fixtureIntakeSeed.deleteMany({ where: { documentId } });
    return;
  }

  const fixtureIds = seeds.map((seed) => seed.fixtureId);
  await prisma.$transaction([
    prisma.fixtureIntakeSeed.deleteMany({
      where: {
        documentId,
        fixtureId: { notIn: fixtureIds },
      },
    }),
    ...seeds.map((seed) =>
      prisma.fixtureIntakeSeed.upsert({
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
      })
    ),
  ]);
}

export async function upsertFixtureIntakeSpecFindResults(
  results: Array<{ fixtureId: string; resultJson: string; updatedAt: Date }>
) {
  await Promise.all(
    results.map((result) =>
      prisma.fixtureIntakeSpecFindResult.upsert({
        where: { fixtureId: result.fixtureId },
        create: result,
        update: {
          resultJson: result.resultJson,
          updatedAt: result.updatedAt,
        },
      })
    )
  );
}

export async function upsertFixtureIntakeModelConfigureResults(
  results: Array<{ fixtureId: string; resultJson: string; updatedAt: Date }>
) {
  await Promise.all(
    results.map((result) =>
      prisma.fixtureIntakeModelConfigureResult.upsert({
        where: { fixtureId: result.fixtureId },
        create: result,
        update: {
          resultJson: result.resultJson,
          updatedAt: result.updatedAt,
        },
      })
    )
  );
}
