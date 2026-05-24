/**
 * Extract — proof capture and spec field extraction from OEM documents.
 */

import { captureManufacturerProof } from "@/lib/services/fixtureManufacturerProofCapture.service";
import type {
  OfficialManufacturerSite,
  OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

export async function runProcurementExtract(input: {
  line: FixtureScheduleLineDraft;
  search: OpenAiFixtureManufacturerSearch;
  site: OfficialManufacturerSite;
  scheduleExtraFieldKeys: readonly string[];
}): Promise<FixtureManufacturerEnrichment> {
  return captureManufacturerProof(input.line, input.search, input.site, {
    scheduleExtraFieldKeys: input.scheduleExtraFieldKeys,
  });
}
