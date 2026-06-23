import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { POST } from "@/app/api/jobs/fixture-schedule-extraction/route";
import { processFixtureScheduleExtractionRun } from "@/lib/services/fixtureScheduleExtraction.service";

vi.mock("@/lib/env", () => ({
  ensureOpenAiApiKeyAvailable: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/services/fixtureScheduleExtraction.service", () => ({
  processFixtureScheduleExtractionRun: vi.fn(),
}));

describe("POST /api/jobs/fixture-schedule-extraction", () => {
  beforeEach(() => {
    vi.mocked(processFixtureScheduleExtractionRun).mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 503 when FIXTURE_SCHEDULE_JOB_SECRET is unset", async () => {
    vi.stubEnv("FIXTURE_SCHEDULE_JOB_SECRET", "");
    const res = await POST(
      new Request("http://localhost/api/jobs/fixture-schedule-extraction", {
        method: "POST",
        headers: { authorization: "Bearer x" },
        body: JSON.stringify({ runId: "run_1" }),
      })
    );
    expect(res.status).toBe(503);
    expect(vi.mocked(processFixtureScheduleExtractionRun)).not.toHaveBeenCalled();
  });

  it("returns 401 when bearer token does not match", async () => {
    vi.stubEnv("FIXTURE_SCHEDULE_JOB_SECRET", "secret-one");
    const res = await POST(
      new Request("http://localhost/api/jobs/fixture-schedule-extraction", {
        method: "POST",
        headers: { authorization: "Bearer wrong" },
        body: JSON.stringify({ runId: "run_1" }),
      })
    );
    expect(res.status).toBe(401);
    expect(vi.mocked(processFixtureScheduleExtractionRun)).not.toHaveBeenCalled();
  });

  it("accepts run and kicks processFixtureScheduleExtractionRun", async () => {
    vi.stubEnv("FIXTURE_SCHEDULE_JOB_SECRET", "secret-one");
    const res = await POST(
      new Request("http://localhost/api/jobs/fixture-schedule-extraction", {
        method: "POST",
        headers: { authorization: "Bearer secret-one" },
        body: JSON.stringify({ runId: " run_abc " }),
      })
    );
    expect(res.status).toBe(200);
    expect(vi.mocked(processFixtureScheduleExtractionRun)).toHaveBeenCalledWith("run_abc");
  });
});
