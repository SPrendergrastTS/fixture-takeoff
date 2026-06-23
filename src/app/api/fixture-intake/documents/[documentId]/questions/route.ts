import { z } from "zod";

import {
  answerLocalProcurementQuestion,
  dismissLocalProcurementQuestion,
  getLocalProcurementQuestions,
} from "@/lib/services/fixture-intake-local/question-api.service";

const questionUpdateSchema = z.object({
  questionId: z.string().trim().min(1),
  action: z.enum(["answer", "dismiss"]),
  answer: z.string().trim().max(2000).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  try {
    return Response.json(await getLocalProcurementQuestions(documentId));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load questions.";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;
  const parsed = questionUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Provide questionId and action." }, { status: 400 });
  }
  if (parsed.data.action === "answer" && !parsed.data.answer?.trim()) {
    return Response.json({ error: "Answer text is required." }, { status: 400 });
  }

  try {
    const payload =
      parsed.data.action === "answer"
        ? await answerLocalProcurementQuestion({
            projectDocumentId: documentId,
            questionId: parsed.data.questionId,
            answer: parsed.data.answer ?? "",
          })
        : await dismissLocalProcurementQuestion({
            projectDocumentId: documentId,
            questionId: parsed.data.questionId,
          });
    return Response.json(payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update question.";
    return Response.json({ error: message }, { status: 500 });
  }
}
