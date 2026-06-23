import { z } from "zod";

import { ensureOpenAiApiKeyAvailable } from "@/lib/env";
import { trimBidComparisonForTransport } from "@/lib/fixture-intake/bid-comparison-transport";
import {
  updateLocalBidFixtureCanonicalFields,
  updateLocalBidFixtureReview,
  validateLocalBidFixtureOemEvidence,
} from "@/lib/services/fixture-intake-local/bid-api.service";
import { LocalIntakeError } from "@/lib/services/fixture-intake-local/intake-api.service";
import { canonicalScheduleFieldSchema } from "@/schemas/fixtureScheduleColumns";

const patchBidFixtureSchema = z
  .object({
    decision: z.enum(["pending", "promoted", "eliminated"]).optional(),
    note: z.string().trim().max(500).optional().nullable(),
    linkedSpecFixtureId: z.string().trim().min(1).optional().nullable(),
    rank: z.number().finite().optional().nullable(),
    fields: z.array(canonicalScheduleFieldSchema).min(1).optional(),
    page: z.number().int().positive().optional(),
  })
  .refine(
    (value) =>
      Boolean(value.fields?.length) ||
      value.decision ||
      "linkedSpecFixtureId" in value ||
      "rank" in value,
    {
      message: "Provide fields, a decision, linkedSpecFixtureId, or rank.",
    }
  );

export async function PATCH(
  req: Request,
  context: {
    params: Promise<{
      documentId: string;
      bidDocumentId: string;
      fixtureId: string;
    }>;
  }
) {
  const { documentId, bidDocumentId, fixtureId } = await context.params;
  const parsed = patchBidFixtureSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: "Provide fields, a decision, linkedSpecFixtureId, or rank." },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.fields?.length) {
      return Response.json(
        trimBidComparisonForTransport(
          await updateLocalBidFixtureCanonicalFields({
            specDocumentId: documentId,
            bidDocumentId,
            bidFixtureId: fixtureId,
            fields: parsed.data.fields,
            page: parsed.data.page,
          })
        )
      );
    }

    return Response.json(
      trimBidComparisonForTransport(
        await updateLocalBidFixtureReview({
          specDocumentId: documentId,
          bidDocumentId,
          bidFixtureId: fixtureId,
          decision: parsed.data.decision,
          note: parsed.data.note,
          ...(Object.prototype.hasOwnProperty.call(parsed.data, "linkedSpecFixtureId")
            ? { linkedSpecFixtureId: parsed.data.linkedSpecFixtureId ?? null }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(parsed.data, "rank")
            ? { rank: parsed.data.rank ?? null }
            : {}),
        })
      )
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Decision update failed.";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function POST(
  _req: Request,
  context: {
    params: Promise<{
      documentId: string;
      bidDocumentId: string;
      fixtureId: string;
    }>;
  }
) {
  const { documentId, bidDocumentId, fixtureId } = await context.params;

  try {
    await ensureOpenAiApiKeyAvailable();
    const payload = await validateLocalBidFixtureOemEvidence(
      documentId,
      bidDocumentId,
      fixtureId
    );
    return Response.json({
      ...payload,
      comparison: trimBidComparisonForTransport(payload.comparison),
    });
  } catch (error) {
    if (error instanceof LocalIntakeError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : "Bid fixture validation failed.";
    return Response.json({ error: message }, { status: 500 });
  }
}
