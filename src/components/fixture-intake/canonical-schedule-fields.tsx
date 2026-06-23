"use client";

import * as React from "react";

import type { CanonicalScheduleField } from "@/schemas/fixtureScheduleColumns";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

function draftFromFields(fields: CanonicalScheduleField[]): Record<string, string> {
  return Object.fromEntries(fields.map((field) => [field.key, field.value]));
}

export function CanonicalScheduleFields({
  fields,
  fixtureId,
  page,
  onSaved,
  className,
}: {
  fields: CanonicalScheduleField[];
  fixtureId?: string;
  page?: number;
  onSaved?: (fixture: FixtureSeed) => void;
  className?: string;
}) {
  const [draft, setDraft] = React.useState<Record<string, string>>(() => draftFromFields(fields));
  const [isSaving, setIsSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setDraft(draftFromFields(fields));
    setSaveError(null);
  }, [fields]);

  if (fields.length === 0) return null;

  const isDirty = fields.some((field) => (draft[field.key] ?? "") !== field.value);
  const canPersist = Boolean(fixtureId && onSaved);

  function handleClear() {
    setDraft(draftFromFields(fields));
    setSaveError(null);
  }

  async function handleSave() {
    if (!fixtureId || !onSaved) return;

    const payload: CanonicalScheduleField[] = fields.map((field) => ({
      ...field,
      value: draft[field.key] ?? field.value,
    }));

    setIsSaving(true);
    setSaveError(null);
    try {
      const response = await fetch(
        `/api/fixture-intake/fixtures/${encodeURIComponent(fixtureId)}/canonical-fields`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fields: payload, page }),
        }
      );
      const data = (await response.json()) as FixtureSeed | { error?: string };
      if (!response.ok) {
        throw new Error(
          typeof data === "object" && data && "error" in data && typeof data.error === "string"
            ? data.error
            : "Could not save fixture fields."
        );
      }
      onSaved(data as FixtureSeed);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save fixture fields.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className={cn("space-y-3 p-3", className)}>
      <div className="space-y-2.5">
        {fields.map((field) => (
          <div key={field.key} className="grid gap-1">
            <Label htmlFor={`canonical-${field.key}`} className="text-xs font-medium">
              {field.label}
            </Label>
            <Input
              id={`canonical-${field.key}`}
              value={draft[field.key] ?? ""}
              onChange={(event) => {
                const value = event.target.value;
                setDraft((current) => ({ ...current, [field.key]: value }));
                setSaveError(null);
              }}
              className="h-8 text-xs"
            />
          </div>
        ))}
      </div>

      {isDirty ? (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button size="sm" disabled={!canPersist || isSaving} onClick={() => void handleSave()}>
            {isSaving ? "Saving…" : "Save"}
          </Button>
          <Button size="sm" variant="outline" disabled={isSaving} onClick={handleClear}>
            Clear
          </Button>
        </div>
      ) : null}

      {saveError ? <p className="text-xs text-destructive">{saveError}</p> : null}
    </div>
  );
}

export function RawExtractedFieldsCollapsible({
  children,
  itemCount,
}: {
  children: React.ReactNode;
  itemCount: number;
}) {
  const [open, setOpen] = React.useState(false);
  if (itemCount === 0) return null;

  return (
    <div className="mt-2 text-center">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      >
        {open ? "Hide" : "Show"} raw extracted fields ({itemCount})
      </button>
      {open ? <div className="mt-2">{children}</div> : null}
    </div>
  );
}
