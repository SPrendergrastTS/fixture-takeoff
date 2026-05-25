"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  CheckCircle2Icon,
  DatabaseZapIcon,
  FileSearchIcon,
  Loader2Icon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  SearchIcon,
  UploadIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { ExtractionResult, FixtureSeed, IntakeDocument, SearchTask } from "@/lib/fixture-intake/types";

type UploadRun = {
  id: string;
  fileName: string;
  document: IntakeDocument | null;
  fixtures: FixtureSeed[];
  state: "queued" | "uploading" | "extracting" | "complete" | "failed";
  error: string | null;
};

const statusLabels: Record<string, string> = {
  ready_for_search: "Ready",
  approved_for_search: "Approved",
  missing_required_data: "Missing data",
  conflicting_data: "Conflict",
  low_confidence_extraction: "Low confidence",
  needs_review: "Review",
};

export function FixtureIntakeWorkbench() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [runs, setRuns] = React.useState<UploadRun[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = React.useState(true);
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(null);
  const [selectedFixtureId, setSelectedFixtureId] = React.useState<string | null>(null);
  const [isCreatingTasks, setIsCreatingTasks] = React.useState(false);
  const [taskMessage, setTaskMessage] = React.useState<string | null>(null);

  const targetDocumentId = searchParams.get("documentId");
  const isDetailOpen = searchParams.get("details") !== "closed";
  const selectedRunKey = targetDocumentId ?? selectedRunId;
  const selectedRun = runs.find((run) => run.id === selectedRunKey) ?? runs[0] ?? null;
  const fixtures = selectedRun?.fixtures ?? [];
  const hasUploads = runs.length > 0;
  const completedWithoutFixtures = selectedRun?.state === "complete" && fixtures.length === 0;
  const selectedFixture =
    fixtures.find((fixture) => fixture.fixtureId === selectedFixtureId) ?? fixtures[0] ?? null;
  const readyFixtures = fixtures.filter((fixture) =>
    ["ready_for_search", "approved_for_search"].includes(fixture.status)
  );

  React.useEffect(() => {
    let cancelled = false;

    async function loadHistory() {
      setIsLoadingHistory(true);
      try {
        const response = await fetch("/api/fixture-intake/documents", { cache: "no-store" });
        const history = await readJson<ExtractionResult[]>(response);
        if (cancelled) return;
        const hydratedRuns = history.map((item) => ({
          id: item.document.id,
          fileName: item.document.filename,
          document: item.document,
          fixtures: item.fixtures,
          state: item.document.status === "extracted" ? "complete" : "queued",
          error: null,
        })) satisfies UploadRun[];
        setRuns(hydratedRuns);
        setSelectedRunId(hydratedRuns[0]?.id ?? null);
        setSelectedFixtureId(hydratedRuns[0]?.fixtures[0]?.fixtureId ?? null);
      } catch (error) {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Could not load intake history.";
          setTaskMessage(message);
        }
      } finally {
        if (!cancelled) setIsLoadingHistory(false);
      }
    }

    void loadHistory();

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleFiles(files: FileList | null) {
    const incoming = Array.from(files ?? []);
    if (incoming.length === 0) return;

    for (const file of incoming) {
      const localId = crypto.randomUUID();
      setRuns((current) => [
        ...current,
        { id: localId, fileName: file.name, document: null, fixtures: [], state: "uploading", error: null },
      ]);

      try {
        const formData = new FormData();
        formData.append("file", file);
        const uploadResponse = await fetch("/api/fixture-intake/documents/upload", {
          method: "POST",
          body: formData,
        });
        const document = await readJson<IntakeDocument>(uploadResponse);
        setSelectedRunId(localId);
        setRuns((current) =>
          current.map((run) =>
            run.id === localId ? { ...run, document, state: "extracting" } : run
          )
        );

        const extractResponse = await fetch(
          `/api/fixture-intake/documents/${encodeURIComponent(document.id)}/extract`,
          { method: "POST" }
        );
        const extracted = await readJson<ExtractionResult>(extractResponse);
        setRuns((current) =>
          current.map((run) =>
            run.id === localId
              ? {
                  ...run,
                  document: extracted.document,
                  fixtures: extracted.fixtures,
                  state: "complete",
                }
              : run
          )
        );
        setSelectedFixtureId((current) => current ?? extracted.fixtures[0]?.fixtureId ?? null);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload failed.";
        setRuns((current) =>
          current.map((run) =>
            run.id === localId ? { ...run, state: "failed", error: message } : run
          )
        );
      }
    }

    if (inputRef.current) inputRef.current.value = "";
  }

  async function approveFixture(fixtureId: string) {
    setTaskMessage(null);

    try {
      const response = await fetch(
        `/api/fixture-intake/fixtures/${encodeURIComponent(fixtureId)}/approve-for-search`,
        { method: "POST" }
      );
      const approved = await readJson<FixtureSeed>(response);
      setRuns((current) =>
        current.map((run) => ({
          ...run,
          fixtures: run.fixtures.map((fixture) =>
            fixture.fixtureId === fixtureId ? approved : fixture
          ),
        }))
      );
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Could not approve this fixture. Check that the intake API is running.";
      setTaskMessage(message);
    }
  }

  async function createSearchTasks() {
    setTaskMessage(null);
    setIsCreatingTasks(true);

    try {
      const response = await fetch("/api/fixture-intake/search-tasks/create-from-fixtures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fixtureIds: readyFixtures.map((fixture) => fixture.fixtureId) }),
      });
      const tasks = await readJson<SearchTask[]>(response);
      setTaskMessage(`${tasks.length} search task${tasks.length === 1 ? "" : "s"} created.`);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Could not create search tasks. Check that the intake API is running.";
      setTaskMessage(message);
    } finally {
      setIsCreatingTasks(false);
    }
  }

  function toggleDetails() {
    const nextParams = new URLSearchParams(searchParams);

    if (isDetailOpen) {
      nextParams.set("details", "closed");
    } else {
      nextParams.delete("details");
    }

    const query = nextParams.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-3 border-b pb-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">Fixture intake workbench</h2>
          <p className="text-sm text-muted-foreground">
            Upload schedules, extract seed records, inspect evidence, and hand ready fixtures to search.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".pdf,.xlsx,.xls,.xlsm,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(event) => void handleFiles(event.target.files)}
          />
          <Button variant="outline" onClick={() => inputRef.current?.click()}>
            <UploadIcon />
            Upload
          </Button>
          <Button disabled={readyFixtures.length === 0 || isCreatingTasks} onClick={() => void createSearchTasks()}>
            {isCreatingTasks ? <Loader2Icon className="animate-spin" /> : <SearchIcon />}
            {isCreatingTasks ? "Creating..." : "Create search tasks"}
          </Button>
        </div>
      </div>

      <div
        className={cn(
          "grid min-h-0 gap-4",
          isDetailOpen
            ? "xl:grid-cols-[minmax(0,1fr)_minmax(360px,440px)]"
            : "xl:grid-cols-[minmax(0,1fr)]"
        )}
      >
        <section className="min-w-0 rounded-lg border bg-background">
          <div className="flex flex-col gap-2 border-b px-3 py-2 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-2 text-sm font-medium">
              <DatabaseZapIcon className="size-4" />
              Fixture seeds
              <Badge variant="outline">{fixtures.length}</Badge>
            </div>
            <div className="flex items-center gap-2">
              {taskMessage ? <p className="text-xs text-muted-foreground">{taskMessage}</p> : null}
              <Button variant="outline" size="sm" onClick={toggleDetails}>
                {isDetailOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
                {isDetailOpen ? "Close details" : "Open details"}
              </Button>
            </div>
          </div>
          <FixtureTable
            fixtures={fixtures}
            hasUploads={hasUploads}
            completedWithoutFixtures={completedWithoutFixtures}
            isLoadingHistory={isLoadingHistory}
            selectedFixtureId={selectedFixture?.fixtureId ?? null}
            onSelect={setSelectedFixtureId}
            onApprove={(fixtureId) => void approveFixture(fixtureId)}
          />
        </section>

        {isDetailOpen ? (
          <FixtureDetail
            fixture={selectedFixture}
            completedWithoutFixtures={completedWithoutFixtures}
          />
        ) : null}
      </div>
    </div>
  );
}

function FixtureTable({
  fixtures,
  hasUploads,
  completedWithoutFixtures,
  isLoadingHistory,
  selectedFixtureId,
  onSelect,
  onApprove,
}: {
  fixtures: FixtureSeed[];
  hasUploads: boolean;
  completedWithoutFixtures: boolean;
  isLoadingHistory: boolean;
  selectedFixtureId: string | null;
  onSelect: (fixtureId: string) => void;
  onApprove: (fixtureId: string) => void;
}) {
  if (fixtures.length === 0) {
    return (
      <div className="flex min-h-[260px] items-center justify-center px-4 py-10 text-center text-sm text-muted-foreground">
        {isLoadingHistory ? (
          <div className="flex items-center gap-2">
            <Loader2Icon className="size-4 animate-spin" />
            Loading previous intake results...
          </div>
        ) : completedWithoutFixtures ? (
          <div className="max-w-md">
            <p className="font-medium text-foreground">No fixture schedule rows found.</p>
            <p className="mt-2">
              The upload completed, but intake could not identify a structured fixture schedule table.
              Try a schedule page or spreadsheet with Type/Tag, Manufacturer, Model, and Qty columns.
            </p>
          </div>
        ) : hasUploads ? (
          "Extraction is running. Results will appear here when fixture rows are found."
        ) : (
          "Upload a PDF or Excel fixture schedule to populate this table."
        )}
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-[90px]">Tag</TableHead>
          <TableHead>Manufacturer</TableHead>
          <TableHead>Model</TableHead>
          <TableHead className="w-[90px]">Qty</TableHead>
          <TableHead className="w-[140px]">Status</TableHead>
          <TableHead className="w-[110px]">Overall</TableHead>
          <TableHead className="w-[90px]" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {fixtures.map((fixture) => (
          <TableRow
            key={fixture.fixtureId}
            data-state={fixture.fixtureId === selectedFixtureId ? "selected" : undefined}
            className="cursor-pointer"
            onClick={() => onSelect(fixture.fixtureId)}
          >
            <TableCell className="font-medium">{fixture.tag || "-"}</TableCell>
            <TableCell className="max-w-[220px] truncate">{fixture.manufacturerRaw || "-"}</TableCell>
            <TableCell className="max-w-[340px] truncate font-mono text-xs">
              {fixture.modelNumberRaw || "-"}
            </TableCell>
            <TableCell>{fixture.quantity ?? "-"}</TableCell>
            <TableCell>
              <StatusBadge status={fixture.status} />
            </TableCell>
            <TableCell>{Math.round(fixture.confidence.overall * 100)}%</TableCell>
            <TableCell onClick={(event) => event.stopPropagation()}>
              <Button
                size="sm"
                variant="outline"
                disabled={fixture.status !== "ready_for_search"}
                onClick={() => onApprove(fixture.fixtureId)}
              >
                <CheckCircle2Icon />
                Approve
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function FixtureDetail({
  fixture,
  completedWithoutFixtures,
}: {
  fixture: FixtureSeed | null;
  completedWithoutFixtures: boolean;
}) {
  if (!fixture) {
    return (
      <section className="rounded-lg border bg-background xl:sticky xl:top-4">
        <DetailPanelHeader title="Fixture details" />
        <div className="px-4 py-8 text-sm text-muted-foreground">
          {completedWithoutFixtures
            ? "No extracted fixture evidence is available for this upload."
            : "Select a fixture to inspect source evidence."}
        </div>
      </section>
    );
  }

  return (
    <section className="min-w-0 rounded-lg border bg-background xl:sticky xl:top-4 xl:max-h-[calc(100vh-8rem)] xl:overflow-hidden">
      <DetailPanelHeader title="Fixture details">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <FileSearchIcon className="size-4" />
          <h3 className="text-sm font-semibold">{fixture.tag || "Untitled fixture"}</h3>
          <StatusBadge status={fixture.status} />
        </div>
      </DetailPanelHeader>

      <div className="max-h-[calc(100vh-11rem)] overflow-y-auto p-3">
        <dl className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-1">
          <Field label="Manufacturer" value={fixture.manufacturerRaw} />
          <Field label="Model" value={fixture.modelNumberRaw} mono />
          <Field label="Description" value={fixture.description} wide />
          <Field label="Quantity" value={fixture.quantity?.toString() ?? null} />
          <Field label="Confidence" value={`${Math.round(fixture.confidence.overall * 100)}% overall`} />
        </dl>

        <div className="mt-4 min-w-0 border-t pt-3">
          <h4 className="mb-2 text-xs font-medium uppercase text-muted-foreground">Evidence</h4>
          <div className="space-y-2">
            {fixture.sourceEvidence.map((item) => (
              <div key={item.id ?? `${item.fieldName}-${item.rawText}`} className="rounded-md border p-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="secondary">{item.fieldName}</Badge>
                  <span className="text-muted-foreground">
                    {item.page ? `p.${item.page}` : item.sheet ? item.sheet : item.sourceFile}
                    {item.row ? ` row ${item.row}` : ""}
                  </span>
                </div>
                <p className="mt-2 break-words font-mono text-xs text-foreground/85">{item.value}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function DetailPanelHeader({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="min-h-11 border-b px-3 py-2">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {children ? <div className="mt-1">{children}</div> : null}
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  mono,
  wide,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
  wide?: boolean;
}) {
  return (
    <div className={cn("min-w-0", wide && "md:col-span-2 xl:col-span-1")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1 break-words", mono && "font-mono text-xs")}>{value || "-"}</dd>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const variant =
    status === "ready_for_search" || status === "approved_for_search" || status === "complete"
      ? "default"
      : status === "failed" || status === "conflicting_data"
        ? "destructive"
        : "outline";
  const busy = status === "uploading" || status === "extracting";
  return (
    <Badge variant={variant} className="gap-1">
      {busy ? <Loader2Icon className="size-3 animate-spin" /> : null}
      {statusLabels[status] ?? status.replaceAll("_", " ")}
    </Badge>
  );
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      body && typeof body === "object" && "error" in body
        ? String((body as { error: unknown }).error)
        : body && typeof body === "object" && "detail" in body
          ? String((body as { detail: unknown }).detail)
          : "Request failed.";
    throw new Error(message);
  }
  return body as T;
}
