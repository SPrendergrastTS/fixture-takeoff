import { db } from "@/lib/repos/db";
import type {
  ProcurementQuestion,
  ProcurementQuestionStatus,
} from "@/lib/fixture-intake/questions";

type ProcurementQuestionRow = {
  id: string;
  projectDocumentId: string;
  dedupeKey: string;
  status: string;
  questionJson: string;
  updatedAt: Date;
  createdAt: Date;
};

function parseQuestion(row: ProcurementQuestionRow): ProcurementQuestion {
  const parsed = JSON.parse(row.questionJson) as ProcurementQuestion;
  return {
    ...parsed,
    id: row.id,
    projectDocumentId: row.projectDocumentId,
    dedupeKey: row.dedupeKey,
    status: row.status as ProcurementQuestionStatus,
    createdAt: parsed.createdAt || row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listProcurementQuestionsFromDb(input: {
  projectDocumentId: string;
  status?: ProcurementQuestionStatus;
}): Promise<ProcurementQuestion[]> {
  const rows = (await db.procurementQuestion.findMany({
    where: {
      projectDocumentId: input.projectDocumentId,
      ...(input.status ? { status: input.status } : {}),
    },
    orderBy: { updatedAt: "desc" },
  })) as ProcurementQuestionRow[];
  return rows.map(parseQuestion);
}

export async function upsertProcurementQuestionInDb(
  question: ProcurementQuestion
): Promise<ProcurementQuestion> {
  const now = new Date();
  const questionJson = JSON.stringify({
    ...question,
    updatedAt: now.toISOString(),
  });
  const row = (await db.procurementQuestion.upsert({
    where: {
      projectDocumentId_dedupeKey: {
        projectDocumentId: question.projectDocumentId,
        dedupeKey: question.dedupeKey,
      },
    },
    create: {
      id: question.id,
      projectDocumentId: question.projectDocumentId,
      dedupeKey: question.dedupeKey,
      status: question.status,
      questionJson,
      updatedAt: now,
    },
    update: {
      status: question.status,
      questionJson,
      updatedAt: now,
    },
  })) as ProcurementQuestionRow;
  return parseQuestion(row);
}

export async function updateProcurementQuestionInDb(
  question: ProcurementQuestion
): Promise<ProcurementQuestion> {
  const now = new Date();
  const questionJson = JSON.stringify({
    ...question,
    updatedAt: now.toISOString(),
  });
  const row = (await db.procurementQuestion.update({
    where: { id: question.id },
    data: {
      status: question.status,
      questionJson,
      updatedAt: now,
    },
  })) as ProcurementQuestionRow;
  return parseQuestion(row);
}

export async function replaceProcurementQuestionsForProjectInDb(
  projectDocumentId: string,
  questions: ProcurementQuestion[]
): Promise<ProcurementQuestion[]> {
  await db.procurementQuestion.deleteMany({ where: { projectDocumentId } });
  const out: ProcurementQuestion[] = [];
  for (const question of questions) {
    out.push(await upsertProcurementQuestionInDb(question));
  }
  return out;
}
