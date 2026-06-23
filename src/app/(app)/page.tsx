import type { Metadata } from "next";
import { Suspense } from "react";

import { FixtureIntakeWorkbench } from "@/components/fixture-intake/fixture-intake-workbench";
import { Skeleton } from "@/components/ui/skeleton";
import {
  loadFixtureIntakeWorkbenchInitialData,
  type FixtureIntakeInitialView,
} from "@/lib/fixture-intake/intake-server-data";

export const metadata: Metadata = {
  title: "Intake",
};

type HomePageProps = {
  searchParams: Promise<{
    documentId?: string | string[];
    view?: string | string[];
  }>;
};

export default function HomePage({ searchParams }: HomePageProps) {
  return (
    <Suspense fallback={<FixtureIntakePageFallback />}>
      <HomePageContent searchParams={searchParams} />
    </Suspense>
  );
}

async function HomePageContent({ searchParams }: HomePageProps) {
  const params = await searchParams;
  const documentId = firstParam(params.documentId);
  const view = intakeViewFromParam(firstParam(params.view));
  const initialData = await loadFixtureIntakeWorkbenchInitialData({ documentId, view });
  const initialSearchParams = buildInitialSearchParams(documentId, view);

  return (
    <FixtureIntakeWorkbench
      key={documentId ?? "new"}
      initialData={initialData}
      initialSearchParams={initialSearchParams}
    />
  );
}

function FixtureIntakePageFallback() {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 md:p-6">
      <div className="space-y-3">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-8 w-full max-w-sm" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
        <div className="grid h-9 grid-cols-[minmax(10rem,1fr)_minmax(12rem,1.6fr)_minmax(12rem,1.6fr)_minmax(8rem,1fr)] gap-px border-b bg-border">
          {["Tag", "Manufacturer", "Model", "Qty"].map((label) => (
            <div key={label} className="bg-muted px-3 py-2">
              <span className="text-xs font-medium text-muted-foreground">{label}</span>
            </div>
          ))}
        </div>
        <div className="divide-y">
          {Array.from({ length: 10 }, (_, index) => (
            <div
              key={index}
              className="grid h-9 grid-cols-[minmax(10rem,1fr)_minmax(12rem,1.6fr)_minmax(12rem,1.6fr)_minmax(8rem,1fr)] items-center gap-4 px-3"
            >
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-3 w-36" />
              <Skeleton className="h-3 w-10" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function intakeViewFromParam(value: string | null): FixtureIntakeInitialView {
  if (value === "files") return "files";
  return "schedule";
}

function buildInitialSearchParams(
  documentId: string | null,
  view: FixtureIntakeInitialView
): string {
  const params = new URLSearchParams();
  if (documentId) params.set("documentId", documentId);
  if (view === "files") params.set("view", "files");
  return params.toString();
}
