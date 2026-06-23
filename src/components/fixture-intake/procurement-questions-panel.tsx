"use client";

import * as React from "react";
import {
  CheckIcon,
  CircleDashedIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type {
  ProcurementQuestion,
  ProcurementQuestionsResponse,
} from "@/lib/fixture-intake/questions";

export function ProcurementQuestionsPanel({
  response,
  loading,
  message,
  onRefresh,
  onAnswer,
  onDismiss,
}: {
  response: ProcurementQuestionsResponse | null;
  loading: boolean;
  message: string | null;
  onRefresh: () => void;
  onAnswer: (questionId: string, answer: string) => void;
  onDismiss: (questionId: string) => void;
}) {
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  const openQuestions = response?.questions.filter((question) => question.status === "open") ?? [];
  const designer = openQuestions.filter((question) => question.audience === "designer");
  const bidder = openQuestions.filter((question) => question.audience === "bidder");

  function updateDraft(questionId: string, value: string) {
    setDrafts((current) => ({ ...current, [questionId]: value }));
  }

  function submitAnswer(question: ProcurementQuestion) {
    const answer = drafts[question.id]?.trim();
    if (!answer) return;
    onAnswer(question.id, answer);
    setDrafts((current) => {
      const next = { ...current };
      delete next[question.id];
      return next;
    });
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2 className="text-sm font-semibold text-foreground">Question register</h2>
          <div className="flex flex-wrap gap-1.5">
            <SummaryBadge label="Open" count={response?.summary.open ?? 0} />
            <SummaryBadge label="Blockers" count={response?.summary.blockers ?? 0} />
            <SummaryBadge label="Designer" count={response?.summary.designerOpen ?? 0} />
            <SummaryBadge label="Bidder" count={response?.summary.bidderOpen ?? 0} />
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRefresh}
          disabled={loading}
        >
          {loading ? (
            <CircleDashedIcon className="size-3.5 animate-spin" />
          ) : (
            <RefreshCwIcon className="size-3.5" />
          )}
          Refresh
        </Button>
      </div>

      {message ? <p className="text-xs text-destructive">{message}</p> : null}

      {loading && !response ? (
        <div className="rounded-md border p-3 text-xs text-muted-foreground">
          Loading questions...
        </div>
      ) : openQuestions.length === 0 ? (
        <div className="rounded-md border p-3 text-xs text-muted-foreground">
          No open validation questions.
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          <QuestionGroup
            title="Designer"
            questions={designer}
            drafts={drafts}
            onDraftChange={updateDraft}
            onAnswer={submitAnswer}
            onDismiss={onDismiss}
          />
          <QuestionGroup
            title="Bidder"
            questions={bidder}
            drafts={drafts}
            onDraftChange={updateDraft}
            onAnswer={submitAnswer}
            onDismiss={onDismiss}
          />
        </div>
      )}
    </section>
  );
}

function SummaryBadge({ label, count }: { label: string; count: number }) {
  return (
    <Badge variant="outline" className="text-[11px] font-normal">
      {label}: {count}
    </Badge>
  );
}

function QuestionGroup({
  title,
  questions,
  drafts,
  onDraftChange,
  onAnswer,
  onDismiss,
}: {
  title: string;
  questions: ProcurementQuestion[];
  drafts: Record<string, string>;
  onDraftChange: (questionId: string, value: string) => void;
  onAnswer: (question: ProcurementQuestion) => void;
  onDismiss: (questionId: string) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex h-7 items-center justify-between">
        <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
        <Badge variant="secondary" className="text-[11px] font-normal">
          {questions.length}
        </Badge>
      </div>
      {questions.length === 0 ? (
        <div className="rounded-md border p-3 text-xs text-muted-foreground">Clear</div>
      ) : (
        questions.map((question) => (
          <article
            key={question.id}
            className={cn(
              "space-y-2 rounded-md border bg-background p-3",
              question.severity === "blocker"
                ? "border-amber-500/40"
                : "border-border"
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-medium leading-relaxed text-foreground">
                {question.question}
              </p>
              <Badge
                variant={question.severity === "blocker" ? "destructive" : "outline"}
                className="shrink-0 text-[11px] font-normal"
              >
                {question.severity === "blocker" ? "Blocker" : "Review"}
              </Badge>
            </div>

            {question.suggestedOptions.length > 0 ? (
              <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
                {question.suggestedOptions.map((option) => (
                  <Badge
                    key={option}
                    variant="outline"
                    className="max-w-full truncate font-mono text-[11px] font-normal"
                    title={option}
                  >
                    {option}
                  </Badge>
                ))}
              </div>
            ) : null}

            <Textarea
              value={drafts[question.id] ?? ""}
              onChange={(event) => onDraftChange(question.id, event.target.value)}
              placeholder="Answer"
              className="min-h-16 text-xs"
            />
            <div className="flex justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onDismiss(question.id)}
              >
                <XIcon className="size-3.5" />
                Dismiss
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!drafts[question.id]?.trim()}
                onClick={() => onAnswer(question)}
              >
                <CheckIcon className="size-3.5" />
                Save answer
              </Button>
            </div>
          </article>
        ))
      )}
    </div>
  );
}
