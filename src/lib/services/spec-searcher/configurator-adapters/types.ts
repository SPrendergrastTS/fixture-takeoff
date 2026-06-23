import type {
  OrderingGuide,
  OrderingGuideOptionRow,
  OrderingGuideSegment,
  ResolvedFixture,
  SpecEvidence,
} from "@/lib/services/spec-searcher/types";

export type OemConfiguratorAdapterInput = {
  result: ResolvedFixture;
  sourceText?: string | null;
};

export type OemConfiguratorAdapter = {
  id: string;
  label: string;
  detect(input: OemConfiguratorAdapterInput): boolean;
  parseOrderingGuide?(input: OemConfiguratorAdapterInput): OrderingGuide | null;
  buildSegments(input: {
    result: ResolvedFixture;
    guideSegments: OrderingGuideSegment[];
    optionRows: OrderingGuideOptionRow[];
    sourceText?: string | null;
  }): OrderingGuideSegment[];
  assembleModel?(input: {
    result: ResolvedFixture;
    selections: Record<string, string>;
  }): string | null;
  evidenceGroups?(input: OemConfiguratorAdapterInput): SpecEvidence[][];
  normalizeFeatureMap?(input: OemConfiguratorAdapterInput): Record<string, string | null>;
};
