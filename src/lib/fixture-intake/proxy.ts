import { NextResponse } from "next/server";

const DEFAULT_BASE_URLS = ["http://127.0.0.1:8000", "http://127.0.0.1:8001"];

export function fixtureIntakeBaseUrls() {
  const configured = process.env.FIXTURE_INTAKE_API_BASE_URL?.trim();
  return configured ? [configured] : DEFAULT_BASE_URLS;
}

/** True when an external Python intake API URL is explicitly configured. */
export function isRemoteFixtureIntakeConfigured(): boolean {
  return Boolean(process.env.FIXTURE_INTAKE_API_BASE_URL?.trim());
}

export async function fetchFixtureIntake(path: string, init?: RequestInit) {
  let lastError: unknown;

  for (const baseUrl of fixtureIntakeBaseUrls()) {
    try {
      return await fetch(`${baseUrl}${path}`, {
        ...init,
        cache: "no-store",
      });
    } catch (error) {
      lastError = error;
    }
  }

  const detail = lastError instanceof Error ? lastError.message : "connection failed";
  return NextResponse.json(
    { ok: false, error: `Fixture intake API is not reachable (${detail}).` },
    { status: 503 }
  );
}

export async function proxyJson(response: Response) {
  const text = await response.text();
  return new NextResponse(text, {
    status: response.status,
    headers: {
      "Content-Type": response.headers.get("content-type") ?? "application/json",
    },
  });
}

