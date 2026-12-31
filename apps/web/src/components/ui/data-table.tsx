"use client";

import { isValidElement, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ApiError } from "@/lib/api/client";
import type { PageMeta } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Skeleton } from "./skeleton";
import { EmptyState, ErrorState } from "./states";
import { Pagination } from "./pagination";

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T, index: number) => ReactNode;
  className?: string;
  /** Leave out of the phone row (secondary columns). */
  mobileHidden?: boolean;
  /** The main line of the phone row (default: the first column). */
  primary?: boolean;
  /** Phone row: part of the one quiet line under the title, shown without its heading. */
  meta?: boolean;
  /** Phone row: the value or badge at the end of the row (default: the status or amount column). */
  trailing?: boolean;
  /** Phone row: leave this column out but keep it in the wide table (e.g. when `lead` already shows it). */
  desktopOnly?: boolean;
  /** Keep on one line on wide screens. IDs, classes, dates, phones and amounts do this by themselves. */
  nowrap?: boolean;
  /** Narrow screens (a laptop): never fold this column under the name, however little room there is. */
  keep?: boolean;
  align?: "start" | "end" | "center";
}

/** Columns whose values are short codes, dates or amounts: breaking them in two lines only makes them harder to read. */
const NOWRAP_KEYS = /^(id|uniqueId|code|class|section|roll|date|due|when|start|end|joined|login|seen|phone|cnic|amount|balance|final|paid|fee|cost|total|status|active|period|batch|plan|type|marks|pct|grade|seats|emp|tier|tokens|sev|score)$/i;
/** Phone row: what to show at the end when no column is flagged `trailing`. */
const TRAILING_KEYS = ["status", "active", "listed", "sev", "balance", "amount", "grade", "score", "cost", "paid"];
/** A click on one of these inside a row belongs to that control, not to the row. */
const INTERACTIVE = "a,button,input,select,textarea,label,summary,[role=menuitem],[role=button],[data-no-row-click]";

const isActions = <T,>(c: Column<T>) => c.key === "actions";
const alignCls = (a?: string) => (a === "end" ? "text-end" : a === "center" ? "text-center" : "text-start");

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
/** Nothing to show: empty, a dash, or an element that only wraps a dash (`<span>—</span>`). */
const blank = (v: ReactNode): boolean =>
  v === null || v === undefined || v === false || v === "" || v === "—" || (isValidElement<{ children?: ReactNode }>(v) && typeof v.type === "string" && "children" in v.props && blank(v.props.children));

/**
 * Which columns give way first when the table is wider than its box (a 1366px laptop with the menu open):
 * from the last column backwards. The name, the row's buttons and the status or amount never fold.
 */
export function foldOrder<T>(columns: Column<T>[]): string[] {
  const primary = columns.find((c) => c.primary) ?? columns[0];
  return columns
    .filter((c) => c !== primary && !isActions(c) && !c.keep && !c.trailing && !TRAILING_KEYS.includes(c.key))
    .map((c) => c.key)
    .reverse();
}

/**
 * Makes the table fit its box: `fold` says how many of the least important columns are shown as a quiet line
 * under the name instead of as a column. `fits` is false only when even that is not enough: then the table
 * scrolls sideways and the row's buttons stay pinned at the end, so "Edit" and "⋯" are never cut off.
 */
function useFold(max: number, resetKey: string) {
  const box = useRef<HTMLDivElement | null>(null);
  const [fold, setFold] = useState(0);
  const [fits, setFits] = useState(true);
  const [tick, setTick] = useState(0);
  const width = useRef(0);
  const drawn = resetKey !== "";

  // Other rows (search, next page) or other columns: start again from the full table.
  useIsoLayoutEffect(() => {
    setFold(0);
    setTick((n) => n + 1);
  }, [resetKey, max]);

  useIsoLayoutEffect(() => {
    const el = box.current;
    const table = el?.querySelector("table");
    if (!el || !table || el.clientWidth === 0) return;
    const over = table.scrollWidth > el.clientWidth + 1;
    if (over && fold < max) setFold(fold + 1);
    else setFits(!over);
  }, [fold, tick, max]);

  useEffect(() => {
    const el = box.current;
    const table = el?.querySelector("table");
    if (!el || !table || typeof ResizeObserver === "undefined") return;
    width.current = el.clientWidth;
    const onBox = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - width.current) < 2) return;
      width.current = el.clientWidth;
      setFold(0);
      setTick((n) => n + 1);
    });
    // The table itself changed (late font, a badge arrived): only ever fold more, so this cannot loop.
    const onTable = new ResizeObserver(() => setTick((n) => n + 1));
    onBox.observe(el);
    onTable.observe(table);
    return () => {
      onBox.disconnect();
      onTable.disconnect();
    };
    // The table is not there while loading or empty: watch it from the moment it is.
  }, [drawn]);
  return { box, fold, fits };
}

/** The columns that gave way on a narrow screen, as one quiet line under the name: "Phone 0300… · CNIC 35202…". */
function Folded<T>({ columns, row, index }: { columns: Column<T>[]; row: T; index: number }) {
  const parts = columns.map((c) => ({ c, v: c.cell(row, index) })).filter((p) => !blank(p.v));
  if (parts.length === 0) return null;
  return (
    <dl data-folded className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[13px] font-normal text-muted-foreground">
      {parts.map(({ c, v }) => (
        <div key={c.key} className="flex min-w-0 max-w-full items-baseline gap-1.5">
          {c.header ? <dt className="shrink-0 text-muted-foreground/80">{c.header}</dt> : null}
          <dd className="min-w-0 text-foreground/80 [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Table on wide screens, compact tappable rows on phones. Handles loading, error, empty and
 * pagination so every list page behaves the same.
 *
 * Phone row: title (the `primary` column), one quiet line of details (`meta` columns, or every
 * other visible column with its heading), a value or badge at the end (`trailing`), then the
 * row's own buttons. A row with `onRowClick` / `rowHref` opens on tap and shows a chevron.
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
  rowHref,
  caption,
  className,
  lead,
  quick,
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
  /** The whole row opens something (a sheet, a page). Buttons and links inside the row keep working. */
  onRowClick?: (row: T) => void;
  /** The whole row is a link. */
  rowHref?: (row: T) => string | undefined;
  caption?: string;
  className?: string;
  /** Phone row: what stands before the name (an avatar), so the lines under the name line up with it like in a contacts list. */
  lead?: (row: T) => ReactNode;
  /** Phone row: one-tap buttons at the end of the row (call, message). They do not open the row. */
  quick?: (row: T) => ReactNode;
}) {
  const { t } = useI18n();
  const order = foldOrder(columns);
  // A stable word for "these rows": a new array on every render must not start the measuring again.
  const rowsKey = rows ? rows.map(rowKey).join("|") : "";
  const { box, fold, fits } = useFold(order.length, rowsKey);

  if (loading && !rows) {
    return (
      <div className={cn("surface divide-y overflow-hidden", className)} aria-busy>
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex h-14 items-center gap-3 px-4">
            <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-2/5 max-w-[14rem]" />
              <Skeleton className="h-3 w-1/4 max-w-[8rem]" />
            </div>
            <Skeleton className="hidden h-3.5 w-24 md:block" />
            <Skeleton className="h-5 w-14 rounded-full" />
          </div>
        ))}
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

  const clickable = Boolean(onRowClick || rowHref);
  const open = (row: T, el: HTMLElement) => {
    if (onRowClick) onRowClick(row);
    else el.querySelector<HTMLAnchorElement>("a[data-row-link]")?.click();
  };
  const onRow = (row: T) => (e: MouseEvent<HTMLElement>) => {
    const hit = (e.target as Element).closest?.(INTERACTIVE);
    // Inside the row (or in a menu the row opened): that control handles the click.
    if (hit && hit !== e.currentTarget && !(hit as HTMLElement).dataset.rowLink) return;
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (window.getSelection()?.toString()) return; // the user is selecting text to copy
    open(row, e.currentTarget);
  };
  const onRowKey = (row: T) => (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    open(row, e.currentTarget);
  };
  const rowLink = (row: T) => {
    const href = rowHref?.(row);
    return href && !onRowClick ? <Link data-row-link="1" href={href} tabIndex={-1} aria-hidden className="sr-only" /> : null;
  };

  const primary = columns.find((c) => c.primary) ?? columns[0]!;
  const actions = columns.find((c) => isActions(c) && !c.mobileHidden);
  const visible = columns.filter((c) => c !== primary && !isActions(c) && !c.mobileHidden && !c.desktopOnly);
  const trailing = visible.find((c) => c.trailing) ?? TRAILING_KEYS.map((k) => visible.find((c) => c.key === k && !c.meta)).find(Boolean);
  const flagged = visible.filter((c) => c.meta && c !== trailing);
  const rest = visible.filter((c) => c !== trailing && !c.meta);
  const pages = meta?.totalPages ?? 1;
  // Wide table: the columns that do not fit move under the name, with their heading.
  const foldedKeys = new Set(order.slice(0, fold));
  const folded = columns.filter((c) => foldedKeys.has(c.key));
  const shown = columns.filter((c) => !foldedKeys.has(c.key));
  const firstKey = shown[0]?.key;
  // Still too wide after folding: the row's buttons stay in view while the rest scrolls.
  const pin = <C extends Column<T>>(c: C, head?: boolean) =>
    !fits && isActions(c) && shown[shown.length - 1] === c && cn("sticky end-0 z-[1] shadow-[-10px_0_12px_-12px_hsl(var(--foreground)/0.35)] rtl:shadow-[10px_0_12px_-12px_hsl(var(--foreground)/0.35)]", !head && "bg-card");

  return (
    <div className={cn("surface overflow-clip", loading && "opacity-70 transition-opacity", className)}>
      {/* Desktop / tablet table */}
      <div ref={box} className={cn("hidden md:block", fits ? "overflow-visible" : "overflow-x-auto")}>
        <table className="w-full border-separate border-spacing-0 text-[15px]">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr>
              {shown.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn(
                    "h-11 whitespace-nowrap border-b bg-[hsl(var(--muted))] px-4 text-[13px] font-semibold text-muted-foreground first:rounded-ss-[15px] last:rounded-se-[15px] first:ps-5 last:pe-5",
                    fits && "sticky top-16 z-10 print:static",
                    pin(c, true),
                    alignCls(c.align),
                    c.className
                  )}
                >
                  {c.header || (isActions(c) ? <span className="sr-only">{t("common.actions")}</span> : null)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr
                key={rowKey(row, i)}
                className={cn("group/row transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none", clickable && "cursor-pointer")}
                onClick={clickable ? onRow(row) : undefined}
                onKeyDown={clickable ? onRowKey(row) : undefined}
                tabIndex={clickable ? 0 : undefined}
              >
                {shown.map((c, ci) => (
                  <td
                    key={c.key}
                    className={cn(
                      "h-[60px] px-4 py-2 align-middle first:ps-5 last:pe-5 group-[:not(:last-child)]/row:border-b",
                      ci === 0 && "font-medium",
                      (c.nowrap ?? NOWRAP_KEYS.test(c.key)) && "whitespace-nowrap",
                      // The row's buttons stay side by side: in a shrink-to-fit cell a wrapping row of buttons would stack them.
                      isActions(c) && "w-px whitespace-nowrap [&>*]:flex-nowrap",
                      // A row that opens on click has everything inside it: its buttons stay quiet until the row is
                      // pointed at or focused, so thirty rows do not shout "Edit" thirty times. Touch screens and rows that do not open keep them in full ink.
                      isActions(c) && clickable && "[&>*]:transition-opacity [@media(hover:hover)]:[&>*]:opacity-70 [@media(hover:hover)]:group-focus-within/row:[&>*]:opacity-100 [@media(hover:hover)]:group-hover/row:[&>*]:opacity-100 [@media(hover:hover)]:has-[[data-state=open]]:[&>*]:opacity-100",
                      pin(c),
                      alignCls(c.align),
                      c.className
                    )}
                  >
                    {ci === 0 && rowLink(row)}
                    {c.cell(row, i)}
                    {c.key === firstKey && folded.length > 0 && <Folded columns={folded} row={row} index={i} />}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Phone rows */}
      <ul className="divide-y md:hidden">
        {rows.map((row, i) => {
          const end = trailing?.cell(row, i);
          return (
            <li
              key={rowKey(row, i)}
              className={cn("flex min-h-[68px] items-center gap-3 px-4 py-3.5", clickable && "cursor-pointer transition-colors active:bg-muted/60")}
              onClick={clickable ? onRow(row) : undefined}
              onKeyDown={clickable ? onRowKey(row) : undefined}
              tabIndex={clickable ? 0 : undefined}
              role={clickable && !actions ? "button" : undefined}
            >
              {rowLink(row)}
              {lead && <div className="shrink-0 self-start">{lead(row)}</div>}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1 text-base font-semibold leading-snug [overflow-wrap:anywhere]">{primary.cell(row, i)}</div>
                  {end !== undefined && end !== null && end !== false && <div className="max-w-[45%] shrink-0 text-end text-[15px]">{end}</div>}
                </div>
                {flagged.length > 0 && (
                  <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-muted-foreground [&>*+*]:before:me-1.5 [&>*+*]:before:text-muted-foreground/50 [&>*+*]:before:content-['·']">
                    {flagged.map((c) => {
                      const v = c.cell(row, i);
                      return blank(v) ? null : (
                        <span key={c.key} className="inline-flex min-w-0 max-w-full items-center [overflow-wrap:anywhere]">
                          {v}
                        </span>
                      );
                    })}
                  </div>
                )}
                {rest.length > 0 && (
                  <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
                    {rest.map((c) => (
                      <div key={c.key} className="flex min-w-0 max-w-full items-baseline gap-1.5">
                        <dt className="shrink-0 text-[13px] text-muted-foreground">{c.header}</dt>
                        {/* Wrap instead of truncating: in Urdu (RTL) a long English name was cut from its start. */}
                        <dd className="min-w-0 break-words [overflow-wrap:anywhere]">{c.cell(row, i)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {actions && <div className="mt-2 empty:hidden">{actions.cell(row, i)}</div>}
              </div>
              {quick && (
                <div data-no-row-click className="flex shrink-0 items-center gap-1.5 empty:hidden">
                  {quick(row)}
                </div>
              )}
              {clickable && !quick && <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground/60 rtl:rotate-180" />}
            </li>
          );
        })}
      </ul>
      {meta &&
        onPage &&
        (pages > 1 ? (
          <Pagination page={meta.page} totalPages={pages} total={meta.total} onPage={onPage} />
        ) : meta.total > 0 ? (
          <p className="border-t px-5 py-2.5 text-[13px] text-muted-foreground">{t("common.showing", { count: meta.total })}</p>
        ) : null)}
    </div>
  );
}
