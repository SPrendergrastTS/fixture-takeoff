import type { Metadata } from "next";

import { PdfViewerPage } from "@/components/pdf-viewer/pdf-viewer-page";

type SearchParams = Record<string, string | string[] | undefined>;

export const metadata: Metadata = {
  title: "PDF",
};

function firstSearchParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function safePdfTarget(src: string | undefined): string | null {
  const trimmed = src?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/api/fixture-intake/")) return trimmed;
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) return trimmed;
  return null;
}

function safeInitialPage(page: string | undefined): number | null {
  const parsed = Number(page);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return Math.trunc(parsed);
}

export default async function PdfViewerRoute({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const target = safePdfTarget(firstSearchParam(params.src));
  if (target) {
    return (
      <PdfViewerPage
        className="min-h-0 flex-1"
        src={target}
        initialPage={safeInitialPage(firstSearchParam(params.page))}
        title={firstSearchParam(params.title)}
        returnTo={firstSearchParam(params.returnTo)}
      />
    );
  }

  return (
    <main className="flex min-h-0 flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
      PDF source not found.
    </main>
  );
}
