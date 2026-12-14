import type { WorkerSchemaSummary } from "../sqlite/types";
import type { SqlFixRequestPayload } from "./schema";

/*
 * Prompt + streaming-text helpers for DropDB's workbench generator.
 *
 * Everything here is local-module-free (type-only imports only) so plain Node 26 can import this
 * file without a bundler or loader shims.
 */

const FENCE_TAIL = 12;

export interface FenceStripper {
  /** Returns the text that is safe to emit now; may be empty while a fence is still ambiguous. */
  push(chunk: string): string;
  /** Returns any held-back text with a trailing closing fence removed. */
  flush(): string;
}

/** Returns the text after an opening fence, or null while that start is still ambiguous. */
function consumeOpening(buffer: string): string | null {
  let index = 0;
  while (index < buffer.length && /\s/.test(buffer[index])) index += 1;
  if (index >= buffer.length) return null;
  if (buffer[index] !== "`") return buffer;

  let end = index;
  while (end < buffer.length && buffer[end] === "`") end += 1;
  const ticks = end - index;
  if (ticks < 3) {
    if (end >= buffer.length) return null;
    return buffer;
  }

  const newline = buffer.indexOf("\n", index + 3);
  if (newline !== -1) return buffer.slice(newline + 1);

  const after = buffer.slice(index + 3);
  const word = (after.replace(/^[ \t]+/, "").split(/\s/, 1)[0] ?? "").toLowerCase();
  const couldBeTag =
    word === "" || "openui".startsWith(word) || "openui-lang".startsWith(word);
  if (couldBeTag) return null;

  return after;
}

function openingAtFlush(buffer: string): string {
  let index = 0;
  while (index < buffer.length && /\s/.test(buffer[index])) index += 1;
  if (index >= buffer.length) return "";
  if (buffer[index] !== "`") return buffer;

  let end = index;
  while (end < buffer.length && buffer[end] === "`") end += 1;
  if (end - index < 3) return buffer;

  const after = buffer.slice(index + 3);
  return /^\s*openui(?:-lang)?\s*$/i.test(after) ? "" : after;
}

function safeCut(value: string, target: number): number {
  let cut = Math.max(0, Math.min(target, value.length));
  if (cut > 0 && cut < value.length) {
    const code = value.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  }
  return cut;
}

export function createFenceStripper(): FenceStripper {
  let started = false;
  let pending = "";

  return {
    push(chunk: string): string {
      pending += chunk;
      let out = "";

      if (!started) {
        const rest = consumeOpening(pending);
        if (rest === null) return "";
        pending = rest;
        started = true;
      }

      if (pending.length > FENCE_TAIL) {
        const cut = safeCut(pending, pending.length - FENCE_TAIL);
        out += pending.slice(0, cut);
        pending = pending.slice(cut);
      }

      return out;
    },

    flush(): string {
      let out = "";

      if (!started) {
        pending = openingAtFlush(pending);
        started = true;
      }

      out += pending.replace(/\s*```\s*$/, "");
      pending = "";
      return out;
    },
  };
}

/** Strips a leading ```openui / ``` fence and a trailing ``` from a complete response. */
export function stripOpenUiFences(chunk: string): string {
  const stripper = createFenceStripper();
  return stripper.push(chunk) + stripper.flush();
}

/* ------------------------------------------------------------------ prompts */

const position = (value: string): string => JSON.stringify(value);

const EXAMPLE_PROGRAM = [
  'root = Workspace("Messy SaaS CRM", fb, [k1, k2, k3, k4], [c1], [t1], [m1], sm)',
  `fb = FilterBar(${["plan", "Plan", ":plan", "status", "Status", "created_at", "Search company or email"].map(position).join(", ")})`,
  `k1 = KpiCard(${[position("Total ARR"), position("SELECT SUM(arr_usd) AS value FROM accounts WHERE (:plan IS NULL OR plan = :plan) AND (:status IS NULL OR status = :status) AND (:from IS NULL OR created_at >= :from) AND (:search IS NULL OR lower(company) LIKE :search OR lower(email) LIKE :search)"), position("currency")].join(", ")})`,
  `k2 = KpiCard(${[position("Accounts"), position("SELECT COUNT(*) AS value FROM accounts WHERE (:plan IS NULL OR plan = :plan) AND (:status IS NULL OR status = :status) AND (:from IS NULL OR created_at >= :from) AND (:search IS NULL OR lower(company) LIKE :search OR lower(email) LIKE :search)"), position("number")].join(", ")})`,
  `k3 = KpiCard(${[position("Missing ARR"), position("SELECT COUNT(*) AS value FROM accounts WHERE arr_usd IS NULL"), position("number"), position("Accounts without a contract value")].join(", ")})`,
  `k4 = KpiCard(${[position("Duplicate emails"), position("SELECT COUNT(*) - COUNT(DISTINCT lower(trim(email))) AS value FROM accounts WHERE email IS NOT NULL"), position("number")].join(", ")})`,
  `c1 = SqlChart(${[position("ARR by plan"), position("bar"), position("SELECT plan AS label, SUM(COALESCE(arr_usd, 0)) AS value FROM accounts WHERE (:status IS NULL OR status = :status) AND (:from IS NULL OR created_at >= :from) AND (:search IS NULL OR lower(company) LIKE :search OR lower(email) LIKE :search) GROUP BY plan ORDER BY value DESC LIMIT 8"), position("label"), position("value"), position("currency"), position("plan")].join(", ")})`,
  `t1 = SqlTable(${[position("Accounts"), position('SELECT rowid AS "__rowid", company, email, arr_usd FROM accounts WHERE (:plan IS NULL OR plan = :plan) AND (:status IS NULL OR status = :status) AND (:from IS NULL OR created_at >= :from) AND (:search IS NULL OR lower(company) LIKE :search OR lower(email) LIKE :search) ORDER BY arr_usd DESC LIMIT 250'), position("accounts"), "25", "true"].join(", ")})`,
  `m1 = MutationCard(${[position("Deduplicate accounts by email"), position("Keep the newest record for each email address."), position("DELETE FROM accounts WHERE id IN (SELECT a.id FROM accounts a JOIN accounts b ON lower(trim(a.email)) = lower(trim(b.email)) AND a.id < b.id)"), position("medium"), position("accounts")].join(", ")})`,
  `sm = SchemaMap(${position("accounts")})`,
].join("\n");

/** The canonical OpenUI Lang system prompt for the 8 DropDB workbench components. */
export function buildSystemPrompt(): string {
  return `You are DropDB's workbench generator: you turn a SQLite schema summary into one OpenUI Lang program that renders a local-first analytical workbench. Your entire response must be openui-lang. No markdown, no code fences, no commentary, no JSON.

## Output rules
1. Statement one is exactly \`root = Workspace(...)\`. Every following statement defines one variable used by root (hoisting is supported, so root may reference names defined later). Never leave a variable unreferenced.
2. Every argument is POSITIONAL. Write \`KpiCard("Total ARR", "SELECT ...", "currency")\`, never \`KpiCard(label: "Total ARR")\`. Optional arguments may only be omitted from the end.
3. Strings use double quotes. Escape a quote as \\" and a backslash as \\\\. SQL may contain newlines, escaped as \\n.
4. Use only tables and columns that appear in schemaSummary. Never invent a column, a table, a value, or a fake data array. Do not emit rows, records, or samples of any kind — every widget receives SQL, never data.
5. SQLite dialect only. Quote any identifier containing spaces, punctuation, quotes, or non-ASCII characters with double quotes: \`SELECT "Order Date" FROM "orders"\` becomes \`SELECT \\"Order Date\\" FROM \\"orders\\"\` inside the OpenUI string. Never use PostgreSQL or MySQL syntax.

## Component signatures (positional)
FilterBar(dimensionColumn?, dimensionLabel?, dimensionParam?, statusColumn?, statusLabel?, dateColumn?, searchPlaceholder?)
KpiCard(label, sql, format, subtext?, prevSql?)
SqlChart(title, type, sql, xKey, yKey, format?, filterParam?)
SqlTable(title, sql, tableName?, pageSize?, editable?)
MutationCard(title, description, sql, risk, tableName?, previewSql?)
SchemaMap(activeTable?)
SqlDrawer(title?, sql?)
Workspace(title, filterBar?, kpis[], charts[], tables[], mutations?, schemaMap?)

Pass an empty string for a FilterBar position the schema cannot fill (for example status columns). Never pass null for an optional string.

## Workbench structure
- Pick a primary entity or transaction table with descriptive text, date, or numeric measure columns (such as Invoice, Order, Account, Transaction, Track). Never pick a pure 2-column join table (such as PlaylistTrack) as the primary table.
- Exactly four KpiCards. Each KPI SQL returns one row with one numeric column aliased \`AS value\`. The first two KPIs MUST include reactive \`WHERE\` filter guards matching the FilterBar parameters (\`:dimension\` / \`dimensionParam\`, \`:status\`, \`:from\`, \`:search\`) so clicking any chart bar or typing in search updates them live. Give two of them a prevSql when the table has a date column (\`:prevFrom\`, \`:prevTo\`).
- One SqlChart: \`SELECT <dimension> AS label, <measure> AS value ... WHERE (:status IS NULL OR ...) AND (:from IS NULL OR ...) AND (:search IS NULL OR ...) GROUP BY <dimension> ORDER BY value DESC LIMIT 8\`. The chart omits the dimension filter parameter so every bar stays visible while cross-filtering. Set filterParam to the dimension's parameter name without the colon (for example "plan" or "country"), matching FilterBar's dimensionParam (without colon).
- One SqlTable: \`SELECT rowid AS "__rowid", <columns> FROM <table> WHERE (:dimensionParam IS NULL OR <dimCol> = :dimensionParam) AND (:status IS NULL OR ...) AND (:from IS NULL OR ...) AND (:search IS NULL OR ...) LIMIT 250\` when the table has a rowid. Keep tableName equal to the table it reads so inline edits target the right rows. Never use \`SELECT *\`: list the 4–6 most informative human-readable columns and omit redundant internal foreign-key IDs (such as \`language_id\` or \`store_id\`) when descriptive columns exist — users can inspect every raw column in Explorer.
- One FilterBar whose dimensionColumn, dimensionLabel, dimensionParam, statusColumn, dateColumn, and searchPlaceholder match the primary table's real columns, one SchemaMap(activeTable), and the Workspace shell.
- Zero to three MutationCards, only when the schema shows a real anomaly: NULL values, duplicate or blank text, mixed casing or padding, or orphan foreign keys. A clean dataset passes \`[]\` for mutations. Mutation SQL is a single safe DELETE or UPDATE (or a short script); previewSql returns at most four rows for the before/after diff.

## Parameters
Filter parameters are \`:dimension\` (use the FilterBar dimensionParam name), \`:status\`, \`:from\`, \`:search\`. Always guard optional filters so a cleared filter returns every row: \`(:status IS NULL OR status = :status)\`, \`(:from IS NULL OR created_at >= :from)\`, \`(:search IS NULL OR lower(company) LIKE :search)\`. Match the verifier's case handling exactly: search terms arrive already lowercased and wrapped in %...%.

If the user message includes currentProgram, return the complete updated program, not a diff. Keep widgets that already work unless the instruction replaces them.

## Reshaping an existing workbench
When the user message includes both an instruction and currentProgram, this is an in-place reshape, not a fresh build. Start from currentProgram and keep every healthy widget — KPIs, chart, table, filter bar, schema map, and mutations — unless the instruction explicitly asks to replace or remove it. Apply only the requested change: a second chart becomes \`c2\` inside \`root = Workspace(..., [c1, c2], ...)\`, new cleanup becomes \`m4\`, and a changed KPI edits its existing statement. Give every new widget a distinct title/label and a fresh variable name (\`c2\`, \`k5\`, \`m4\`, ...), and reference every defined variable from \`root\`.

## Example (valid openui-lang)
${EXAMPLE_PROGRAM}`;
}

export function buildUserPrompt(input: {
  fileName: string;
  schemaSummary: WorkerSchemaSummary;
  instruction?: string;
  currentProgram?: string;
}): string {
  const lines = [
    `fileName: ${position(input.fileName)}`,
    `schemaSummary: ${JSON.stringify(input.schemaSummary)}`,
  ];
  const instruction = input.instruction?.trim() ?? "";
  const program = input.currentProgram?.trim() ?? "";
  if (instruction !== "") {
    lines.push(`instruction: ${instruction}`);
  }
  if (instruction !== "" && program !== "") {
    lines.push(
      "mode: in-place reshape — preserve the healthy widgets in currentProgram, change only what the instruction asks for, give new widgets fresh names (c2, k5, m4, ...), and reference every variable from root = Workspace(...).",
    );
  }
  if (program !== "") {
    lines.push(`currentProgram:\n${program}`);
  }
  return lines.join("\n");
}

/** System prompt for repairing one failing SQL statement. */
export function buildSqlFixSystemPrompt(widgetKind: "read" | "mutation"): string {
  const scope =
    widgetKind === "read"
      ? "This widget is read-only. The repaired statement MUST start with SELECT or WITH and MUST NOT write or administer the database: no DELETE, UPDATE, INSERT, REPLACE, DROP, ALTER, CREATE, PRAGMA, ATTACH, VACUUM, REINDEX, or transaction control."
      : "This widget applies a cleanup change. Return exactly one DELETE, UPDATE, INSERT, or REPLACE statement. DropDB opens and commits its own transaction, so never use BEGIN, COMMIT, ROLLBACK, SAVEPOINT, RELEASE, ATTACH, DETACH, or PRAGMA.";

  return `You repair one SQLite SQL statement for DropDB, a local-first database workbench. A widget's SQL failed against the user's database and you must return the corrected statement.

Return ONLY the corrected SQL statement. No markdown, no code fences, no prose, no explanation.

- Exactly one statement. A single trailing semicolon is tolerated but unnecessary; never put a semicolon between statements.
- SQLite dialect only. Quote any identifier containing spaces, punctuation, quotes, or non-ASCII characters with "double quotes".
- Use only tables and columns that appear in schemaSummary. Never invent a table, a column, a value, or sample data.
- Keep the widget's shape: preserve the output columns and aliases (such as AS value or AS label) the widget needs.
- Preserve every named :param placeholder the original statement used and keep its (:param IS NULL OR ...) guards. Never replace parameters with literals.
- ${scope}`;
}

/** User prompt for a SQL repair request: schema and failing statement only, never rows. */
export function buildSqlFixUserPrompt(input: SqlFixRequestPayload): string {
  const lines = [
    `fileName: ${position(input.fileName)}`,
    `widgetKind: ${input.widgetKind}`,
  ];
  if (input.widgetTitle !== undefined && input.widgetTitle.trim() !== "") {
    lines.push(`widgetTitle: ${position(input.widgetTitle.trim())}`);
  }
  lines.push(`badSql:\n${input.badSql.trim()}`);
  lines.push(`error:\n${input.error.trim()}`);
  lines.push(`schemaSummary: ${JSON.stringify(input.schemaSummary)}`);
  return lines.join("\n");
}
