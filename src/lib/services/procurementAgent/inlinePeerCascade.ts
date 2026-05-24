/**
 * Inline peer cascade — after a successful OEM proof within a brand batch,
 * immediately retry same-family siblings still pending via peer URL templates.
 */

import {
  findSameModelFamilyPeer,
  needsCrossFixtureRescue,
  rescueFromPeerTemplate,
  rescueFromSameModelFamilyPeer,
} from "@/lib/services/fixtureManufacturerCrossFixture.service";
import type { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import type { BrandBatchLineTracker } from "@/lib/services/procurementAgent/batchSetup";
import type { OfficialManufacturerSite } from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

const MAX_INLINE_PEER_RETRIES_PER_SUCCESS = 2;

/** Retry one pending same-family sibling after a successful proof capture. */
export async function tryInlinePeerCascade(input: {
  successLine: FixtureScheduleLineDraft;
  tracker: BrandBatchLineTracker;
  scratchpad: BrandScratchpad;
  site: OfficialManufacturerSite;
  scheduleExtraFieldKeys: readonly string[];
}): Promise<FixtureScheduleLineDraft[]> {
  const upgraded: FixtureScheduleLineDraft[] = [];
  if (!input.tracker.canRunInlinePeer()) return upgraded;

  input.scratchpad.recordPeer(input.successLine);
  const pending = input.tracker.getPendingSameFamily(input.successLine);
  if (pending.length === 0) return upgraded;

  let retries = 0;
  for (const sibling of pending) {
    if (retries >= MAX_INLINE_PEER_RETRIES_PER_SUCCESS) break;
    if (!needsCrossFixtureRescue(sibling.line)) continue;
    if (!findSameModelFamilyPeer(sibling.line, input.scratchpad.getPeers())) continue;

    retries++;
    input.tracker.recordInlinePeerAttempt();

    const familyResult = await rescueFromSameModelFamilyPeer({
      line: sibling.line,
      scratchpad: input.scratchpad,
      site: input.site,
      scheduleExtraFieldKeys: input.scheduleExtraFieldKeys,
    });
    if (familyResult && !needsCrossFixtureRescue(familyResult.line)) {
      input.tracker.markUpgraded(sibling.index, familyResult.line);
      upgraded.push(familyResult.line);
      input.scratchpad.recordPeer(familyResult.line);
      continue;
    }

    if (input.scratchpad.wasProcurementActionAttempted("peer_url_template")) continue;

    const templateResult = await rescueFromPeerTemplate({
      line: sibling.line,
      scratchpad: input.scratchpad,
      site: input.site,
      scheduleExtraFieldKeys: input.scheduleExtraFieldKeys,
    });
    input.scratchpad.markProcurementActionAttempted("peer_url_template");

    if (!needsCrossFixtureRescue(templateResult.line)) {
      input.tracker.markUpgraded(sibling.index, templateResult.line);
      upgraded.push(templateResult.line);
      input.scratchpad.recordPeer(templateResult.line);
    }
  }

  return upgraded;
}
