"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { ApiError } from "@/lib/api/client";
import type { PageMeta } from "@/lib/api/types";
import { Skeleton } from "./skeleton";
import { EmptyState, ErrorState } from "./states";
import { Pagination } from "./pagination";

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T, index: number) => ReactNode;
  className?: string;
  /** Hide in the phone card view (e.g. secondary columns). */
  mobileHidden?: boolean;
  /** The main line of the phone card. */
  primary?: boolean;
  align?: "start" | "end" | "center";
}

/**
 * Table on wide screens, stacked cards on phones. Handles loading,
 * error, empty and pagination so every list page behaves the same.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  error,
  onRetry,
  empty,
  meta,
  onPage,
  onRowClick,
  caption,
  className,
}: {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T, i: number) => string;
  loading?: boolean;
  error?: ApiError;
  onRetry?: () => void;
  empty?: ReactNode;
  meta?: PageMeta;
  onPage?: (p: number) => void;
  onRowClick?: (row: T) => void;
  caption?: string;
  className?: string;
}) {
  const alignCls = (a?: string) => (a === "end" ? "text-end" : a === "center" ? "text-center" : "text-start");

  if (loading && !rows) {
    return (
      <div className={cn("surface p-4", className)} aria-busy>
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      </div>
    );
  }
  if (error && !rows) {
    return (
      <div className={cn("surface", className)}>
        <ErrorState error={error} onRetry={onRetry} />
      </div>
    );
  }
  if (!rows || rows.length === 0) {
    // A plain sentence gets the same padded empty state as the default (it used to sit unpadded on the border).
    return <div className={cn("surface", className)}>{typeof empty === "string" ? <EmptyState compact title={empty} /> : (empty ?? <EmptyState />)}</div>;
  }

  const primary = columns.find((c) => c.primary) ?? columns[0]!;
  return (
    <div className={cn("surface overflow-hidden", loading && "opacity-70 transition-opacity", className)}>
      {/* Desktop / tablet table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cn("px-4 py-3 font-semibold", alignCls(c.align), c.className)}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((row, i) => (
              <tr
                key={rowKey(row, i)}
                className={cn("transition-colors hover:bg-muted/40", onRowClick && "cursor-pointer")}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={cn("px-4 py-3 align-middle", alignCls(c.align), c.className)}>
                    {c.cell(row, i)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Phone cards */}
      <ul className="divide-y md:hidden">
        {rows.map((row, i) => (
          <li
            key={rowKey(row, i)}
            className={cn("space-y-2 p-4", onRowClick && "cursor-pointer active:bg-muted/50")}
            onClick={onRowClick ? () => onRowClick(row) : undefined}
          >
            <div className="font-medium">{primary.cell(row, i)}</div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
              {columns
                .filter((c) => c !== primary && !c.mobileHidden)
                .map((c) => (
                  <div key={c.key} className={cn("min-w-0", c.key === "actions" && "col-span-2")}>
                    {c.key !== "actions" && <dt className="text-xs text-muted-foreground">{c.header}</dt>}
                    {/* Wrap instead of truncating: in Urdu (RTL) a long English name was cut from its start. */}
                    <dd className="min-w-0 break-words [overflow-wrap:anywhere]">{c.cell(row, i)}</dd>
                  </div>
                ))}
            </dl>
          </li>
        ))}
      </ul>
      {meta && onPage && <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={onPage} />}
    </div>
  );
}
