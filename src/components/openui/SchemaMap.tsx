"use client";

import { cn, fmtNumber } from "@/lib/format";
import type { WorkerSchemaSummary } from "@/lib/sqlite/types";

export interface SchemaCardColumn {
  name: string;
  type: string;
  pk: boolean;
  fk: string | null;
  nullCount: number;
}

export interface SchemaCard {
  name: string;
  rowCount: number;
  columns: SchemaCardColumn[];
  hiddenColumns: number;
}

/** Live relational overview straight from the worker schema summary. */
export function schemaToCards(schema: WorkerSchemaSummary | null): SchemaCard[] {
  if (!schema) return [];
  return schema.tables.map((table) => {
    const foreignKeys = new Map(
      table.foreignKeys.map((key) => [key.column, `${key.refTable}.${key.refColumn}`]),
    );
    return {
      name: table.name,
      rowCount: table.rowCount,
      columns: table.columns.slice(0, 6).map((column) => ({
        name: column.name,
        type: column.type,
        pk: column.pk,
        fk: foreignKeys.get(column.name) ?? null,
        nullCount: column.nullCount,
      })),
      hiddenColumns: Math.max(0, table.columns.length - 6),
    };
  });
}

export interface SchemaMapProps {
  cards: SchemaCard[];
  active: string;
  onSelect: (name: string) => void;
}

export function SchemaMap({ cards, active, onSelect }: SchemaMapProps) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {cards.map((card) => {
        const isActive = card.name === active;
        return (
          <button
            key={card.name}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelect(card.name)}
            className={cn(
              "press rounded-card border border-transparent bg-[var(--bg-surface)] p-3 text-left shadow-[var(--shadow-surface)]",
              "hover:bg-[var(--bg-elevated)]",
              isActive && "bg-[var(--bg-elevated)] shadow-[var(--accent-ring)]",
            )}
          >
            <div className="flex items-baseline justify-between gap-3">
              <span
                className={cn(
                  "truncate font-mono type-compact",
                  isActive ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]",
                )}
                title={card.name}
              >
                {card.name}
              </span>
              <span className="num shrink-0 font-mono type-micro text-[var(--text-muted)]">
                {fmtNumber(card.rowCount)}
              </span>
            </div>

            <ul className="mt-2.5 space-y-1">
              {card.columns.map((column) => (
                <li key={column.name} className="flex items-center gap-2 type-micro">
                  <span
                    className="w-[74px] shrink-0 truncate font-mono text-[var(--text-secondary)]"
                    title={column.name}
                  >
                    {column.name}
                  </span>
                  <span className="font-mono text-[var(--text-muted)]">{column.type.toLowerCase()}</span>
                  {column.pk ? <Cap>PK</Cap> : null}
                  {column.fk ? <Cap title={column.fk}>FK</Cap> : null}
                  {column.nullCount > 0 ? (
                    <span className="num ml-auto shrink-0 font-mono text-[var(--warn)]">
                      {fmtNumber(column.nullCount)} null
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>

            {card.hiddenColumns > 0 ? (
              <p className="mt-1.5 pl-[82px] type-micro text-[var(--text-muted)]">
                {fmtNumber(card.hiddenColumns)} more
              </p>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function Cap({ children, title }: { children: string; title?: string }) {
  return (
    <span
      title={title}
      className="rounded-cap bg-[var(--bg-subtle-fill)] px-1 py-[1px] font-mono type-micro leading-[1.4] tracking-[0.06em] text-[var(--text-secondary)]"
    >
      {children}
    </span>
  );
}
