import type { ResolvedFixture } from "@/lib/services/spec-searcher/types";
import type { OemConfiguratorAdapter } from "@/lib/services/spec-searcher/configurator-adapters/types";
import { weEfConfiguratorAdapter } from "@/lib/services/spec-searcher/configurator-adapters/we-ef";

export const OEM_CONFIGURATOR_ADAPTERS: readonly OemConfiguratorAdapter[] = [
  weEfConfiguratorAdapter,
];

export function findOemConfiguratorAdapter(
  result: ResolvedFixture,
  sourceText?: string | null
): OemConfiguratorAdapter | null {
  return (
    OEM_CONFIGURATOR_ADAPTERS.find((adapter) => adapter.detect({ result, sourceText })) ?? null
  );
}

export type { OemConfiguratorAdapter } from "@/lib/services/spec-searcher/configurator-adapters/types";
