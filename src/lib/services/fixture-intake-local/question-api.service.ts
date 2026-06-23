import type { ProcurementQuestionsResponse } from "@/lib/fixture-intake/questions";
import {
  answerProcurementQuestion,
  buildProcurementQuestions,
  buildValidationSnapshots,
  dismissProcurementQuestion,
  procurementQuestionsResponse,
  syncProcurementQuestions,
} from "@/lib/services/fixture-intake/procurement-questions.service";
import { getLocalBidComparison } from "@/lib/services/fixture-intake-local/bid-api.service";
import {
  getLocalIntakeDocumentResult,
  listLocalAgentResultsForDocument,
  updateLocalModelConfiguratorSelections,
} from "@/lib/services/fixture-intake-local/intake-api.service";

export async function getLocalProcurementQuestions(
  projectDocumentId: string
): Promise<ProcurementQuestionsResponse> {
  const spec = await getLocalIntakeDocumentResult(projectDocumentId);
  const agentResults = await listLocalAgentResultsForDocument(projectDocumentId);
  const bidComparison = await getLocalBidComparison(projectDocumentId).catch(() => null);
  const generated = buildProcurementQuestions({
    projectDocumentId,
    specFixtures: spec.fixtures,
    specFindResults: agentResults.specFindResults,
    modelConfigureResults: agentResults.modelConfigureResults,
    bidComparison,
  });
  const questions = await syncProcurementQuestions({ projectDocumentId, generated });
  const snapshots = buildValidationSnapshots({
    projectDocumentId,
    specFixtures: spec.fixtures,
    modelConfigureResults: agentResults.modelConfigureResults,
    bidComparison,
    questions,
  });
  return procurementQuestionsResponse({ projectDocumentId, questions, snapshots });
}

export async function answerLocalProcurementQuestion(input: {
  projectDocumentId: string;
  questionId: string;
  answer: string;
}): Promise<ProcurementQuestionsResponse> {
  const answered = await answerProcurementQuestion(input);
  if (answered.category === "configuration_gap" && input.answer.trim()) {
    for (const ref of answered.sourceRefs) {
      const segment = ref.field?.trim();
      if (!segment) continue;
      await updateLocalModelConfiguratorSelections({
        fixtureId: ref.fixtureId,
        selections: { [segment]: input.answer.trim() },
      }).catch(() => null);
    }
  }
  return getLocalProcurementQuestions(input.projectDocumentId);
}

export async function dismissLocalProcurementQuestion(input: {
  projectDocumentId: string;
  questionId: string;
}): Promise<ProcurementQuestionsResponse> {
  await dismissProcurementQuestion(input);
  return getLocalProcurementQuestions(input.projectDocumentId);
}
