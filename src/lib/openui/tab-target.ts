import type { TabKey } from "../db/types";
import { parseOpenUiProgram } from "./schema";

// Tab decisions read the returned program, not prompt keywords: "remove the second chart" is overview work.

/** A widget noun means layout work, even behind a cleanup verb. */
const UI_WIDGET_RE =
  /\b(?:chart|charts|graph|graphs|plot|plots|table|tables|kpi|kpis|card|cards|widget|widgets|column|columns|layout|dashboard|overview)\b/i;

/** Anchored, so "cleanly" and "Rebuild this workbench cleanly" stay overview. */
const CLEANUP_VERB_RE =
  /^\s*(?:audit|clean|cleanup|dedup|deduplicate|normalize|normalise|delete|remove|drop|trim|scan|find\s+duplicate\w*)\b/i;

/** True when a prompt asks for data cleanup and names no UI widget. */
export function isCleanupIntent(instruction: string): boolean {
  return CLEANUP_VERB_RE.test(instruction) && !UI_WIDGET_RE.test(instruction);
}

type ProgramNode = NonNullable<ReturnType<typeof parseOpenUiProgram>["root"]>;

interface ProgramShape {
  /** Serialized `kpis` + `charts` + `tables` nodes. */
  overview: string[];
  mutations: string[];
}

/** Drops statement ids, which change between runs. */
function normalizeNode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeNode);
  if (value === null || typeof value !== "object") return value;

  const node = value as { type?: unknown; typeName?: unknown; props?: unknown };
  if (node.type === "element" && typeof node.typeName === "string") {
    return [node.typeName, normalizeNode(node.props ?? {})];
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, child]) => [key, normalizeNode(child)]),
  );
}

function collectNodes(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(collectNodes);
  if (value === null || typeof value !== "object") return [];
  const node = value as { type?: unknown };
  if (node.type !== "element") return [];
  return [JSON.stringify(normalizeNode(value))];
}

/** Null when the program is not a parseable `Workspace`. */
export function programShape(source: string | null): ProgramShape | null {
  if (source === null || source.trim() === "") return null;
  let root: ProgramNode | null;
  try {
    root = parseOpenUiProgram(source).root;
  } catch {
    return null;
  }
  if (root === null || root.typeName !== "Workspace") return null;

  const props = root.props as Record<string, unknown>;
  return {
    overview: [...collectNodes(props.kpis), ...collectNodes(props.charts), ...collectNodes(props.tables)],
    mutations: collectNodes(props.mutations),
  };
}

function sameKeys(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

export interface ReshapeTabInput {
  instruction: string;
  currentTab: TabKey;
  targetTab?: TabKey;
  previousProgram: string | null;
  nextProgram: string;
}

/** Explicit target wins; cleanup only for real data work, never Explorer or Schema. */
export function resolveReshapeTab({
  instruction,
  currentTab,
  targetTab,
  previousProgram,
  nextProgram,
}: ReshapeTabInput): TabKey {
  if (targetTab !== undefined) return targetTab;
  if (currentTab === "cleanup") return currentTab;

  const next = programShape(nextProgram);
  if (next === null || next.mutations.length === 0) return currentTab;

  const previous = programShape(previousProgram);
  const mutationsChanged = previous === null || !sameKeys(previous.mutations, next.mutations);
  const visualsUnchanged = previous !== null && sameKeys(previous.overview, next.overview);

  if (mutationsChanged && visualsUnchanged) return "cleanup";
  if (isCleanupIntent(instruction)) return "cleanup";
  return currentTab;
}
