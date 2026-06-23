"use client";

export type FixtureSeedSortMode =
  | "schedule"
  | "tag-asc"
  | "tag-desc"
  | "manufacturer-asc"
  | "manufacturer-desc"
  | "model-asc"
  | "model-desc";

export const FIXTURE_SEED_SORT_OPTIONS: Array<{
  value: FixtureSeedSortMode;
  label: string;
}> = [
  { value: "schedule", label: "Schedule order" },
  { value: "tag-asc", label: "Tag A-Z" },
  { value: "tag-desc", label: "Tag Z-A" },
  { value: "manufacturer-asc", label: "Manufacturer A-Z" },
  { value: "manufacturer-desc", label: "Manufacturer Z-A" },
  { value: "model-asc", label: "Model A-Z" },
  { value: "model-desc", label: "Model Z-A" },
];
