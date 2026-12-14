/*
 * Pure SQL repair helpers for the /api/sql-fix route.
 *
 * No imports: plain Node 26 can load this module natively, and the same functions run in the
 * route, in tests, and (if needed) in the browser.
 */

const READ_FORBIDDEN = new Set([
  "DELETE",
  "UPDATE",
  "DROP",
  "ALTER",
  "INSERT",
  "REPLACE",
  "CREATE",
  "ATTACH",
  "DETACH",
  "PRAGMA",
  "VACUUM",
  "REINDEX",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
  "RELEASE",
]);

/** DropDB owns transactions for mutations, and attached databases are outside the session. */
const MUTATION_FORBIDDEN = new Set([
  "ATTACH",
  "DETACH",
  "PRAGMA",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
  "RELEASE",
]);

function skipQuoted(sql: string, start: number, quote: string): number {
  let index = start + 1;
  while (index < sql.length) {
    if (sql[index] === quote) {
      if (sql[index + 1] === quote) {
        index += 2;
        continue;
      }
      return index + 1;
    }
    index += 1;
  }
  return sql.length;
}

function skipBracket(sql: string, start: number): number {
  const end = sql.indexOf("]", start + 1);
  return end === -1 ? sql.length : end + 1;
}

function skipLineComment(sql: string, start: number): number {
  const newline = sql.indexOf("\n", start + 2);
  return newline === -1 ? sql.length : newline + 1;
}

function skipBlockComment(sql: string, start: number): number {
  const end = sql.indexOf("*/", start + 2);
  return end === -1 ? sql.length : end + 2;
}

interface SqlScan {
  words: string[];
  hasSeparator: boolean;
}

/** Scans identifiers and `;` outside quoted strings, bracket identifiers, and comments. */
function scanSql(sql: string): SqlScan {
  const words: string[] = [];
  let hasSeparator = false;
  let index = 0;

  while (index < sql.length) {
    const char = sql[index];

    if (char === "'" || char === '"' || char === "`") {
      index = skipQuoted(sql, index, char);
      continue;
    }
    if (char === "[") {
      index = skipBracket(sql, index);
      continue;
    }
    if (char === "-" && sql[index + 1] === "-") {
      index = skipLineComment(sql, index);
      continue;
    }
    if (char === "/" && sql[index + 1] === "*") {
      index = skipBlockComment(sql, index);
      continue;
    }
    if (char === ";") {
      hasSeparator = true;
      index += 1;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      let end = index + 1;
      while (end < sql.length && /[A-Za-z0-9_$]/.test(sql[end])) end += 1;
      words.push(sql.slice(index, end).toUpperCase());
      index = end;
      continue;
    }

    index += 1;
  }

  return { words, hasSeparator };
}

/** Removes leading whitespace and SQL comments, leaving the first meaningful character. */
function stripLeadingComments(sql: string): string {
  let index = 0;
  while (index < sql.length) {
    while (index < sql.length && /\s/.test(sql[index])) index += 1;
    if (sql.startsWith("--", index)) {
      index = skipLineComment(sql, index);
      continue;
    }
    if (sql.startsWith("/*", index)) {
      index = skipBlockComment(sql, index);
      continue;
    }
    break;
  }
  return sql.slice(index);
}

function stripLeadIn(text: string): string {
  return text.replace(/^(?:sql|query)\s*:\s*/i, "").trim();
}

function stripFence(text: string): string {
  let body = text;

  if (body.startsWith("```")) {
    const newline = body.indexOf("\n");
    if (newline === -1) {
      body = body.slice(3).replace(/^\s*(?:sqlite|sql)\b\s*/i, "");
    } else {
      body = body.slice(newline + 1);
    }
  }

  return body.replace(/\r?\n?```\s*$/, "").trim();
}

/** Normalizes a model reply into a single bare SQL statement. */
export function extractPatchedSql(raw: string): string {
  let text = raw.replace(/^\uFEFF/, "").trim();

  for (let pass = 0; pass < 2; pass += 1) {
    const previous = text;
    text = stripFence(stripLeadIn(text));
    if (text === previous) break;
  }

  return text.replace(/;+\s*$/, "").trim();
}

/** Validates a repaired statement against the widget's read-only or mutation contract. */
export function validatePatchedSql(
  rawSql: string,
  widgetKind: "read" | "mutation",
):
  | { ok: true; sql: string }
  | { ok: false; error: string } {
  const sql = extractPatchedSql(rawSql);
  if (sql === "") {
    return { ok: false, error: "The repaired SQL is empty." };
  }

  const { words, hasSeparator } = scanSql(sql);
  if (hasSeparator) {
    return { ok: false, error: "The repaired SQL must be a single statement." };
  }

  if (widgetKind === "read") {
    if (!/^(?:select|with)\b/i.test(stripLeadingComments(sql))) {
      return { ok: false, error: "Read-only widget SQL must start with SELECT or WITH." };
    }
    const forbidden = words.find((word) => READ_FORBIDDEN.has(word));
    if (forbidden !== undefined) {
      return { ok: false, error: `Read-only widget SQL cannot run ${forbidden}.` };
    }
  } else {
    const forbidden = words.find((word) => MUTATION_FORBIDDEN.has(word));
    if (forbidden !== undefined) {
      return {
        ok: false,
        error: `Mutation widget SQL cannot run ${forbidden}; DropDB manages transactions itself.`,
      };
    }
  }

  return { ok: true, sql };
}
