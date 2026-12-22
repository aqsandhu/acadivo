/**
 * @file src/utils/export.ts
 * @description Tabular export helpers: CSV (Excel-friendly UTF-8 with BOM, so Urdu text opens
 * correctly) and XLSX. Cells that could be read as formulas are neutralised (CSV injection).
 */

import { Response } from "express";
import * as XLSX from "xlsx";

export interface ExportColumn<T = Record<string, unknown>> {
  key: string;
  header: string;
  value?: (row: T) => unknown;
}

function cellValue(v: unknown): string | number | boolean {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().split("T")[0];
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "object" && typeof (v as { toNumber?: () => number }).toNumber === "function") {
    return (v as { toNumber: () => number }).toNumber(); // Prisma.Decimal
  }
  return String(v);
}

/** Prefix formula-looking text with an apostrophe so spreadsheets never execute it. */
export function neutraliseFormula(v: string): string {
  // Phone numbers and plain signed numbers (+923001234567, -5) carry no formula risk.
  if (/^[+-][\d\s().-]+$/.test(v)) return v;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

function csvEscape(v: string | number | boolean): string {
  if (typeof v !== "string") return String(v);
  const s = neutraliseFormula(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toRows<T>(columns: ExportColumn<T>[], data: T[]): Array<Array<string | number | boolean>> {
  return data.map((row) => columns.map((c) => cellValue(c.value ? c.value(row) : (row as Record<string, unknown>)[c.key])));
}

export function toCSV<T>(columns: ExportColumn<T>[], data: T[]): string {
  const lines = [columns.map((c) => csvEscape(c.header)).join(",")];
  for (const row of toRows(columns, data)) lines.push(row.map(csvEscape).join(","));
  return lines.join("\r\n");
}

export function toXLSX<T>(columns: ExportColumn<T>[], data: T[], sheetName = "Sheet1"): Buffer {
  const rows = toRows(columns, data).map((r) => r.map((v) => (typeof v === "string" ? neutraliseFormula(v) : v)));
  const sheet = XLSX.utils.aoa_to_sheet([columns.map((c) => c.header), ...rows]);
  sheet["!cols"] = columns.map((c) => ({ wch: Math.max(12, c.header.length + 2) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName.slice(0, 31));
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export type ExportFormat = "csv" | "xlsx" | "json";

export function parseFormat(v: unknown): ExportFormat {
  const f = String(v || "csv").toLowerCase();
  return f === "xlsx" || f === "json" ? f : "csv";
}

/** Send a table as a CSV / XLSX download (or JSON rows for in-app previews). */
export function sendExport<T>(res: Response, opts: { name: string; format: ExportFormat; columns: ExportColumn<T>[]; data: T[] }): void {
  const stamp = new Date().toISOString().split("T")[0];
  const filename = `${opts.name}_${stamp}`;
  if (opts.format === "json") {
    const headers = opts.columns.map((c) => c.key);
    const rows = toRows(opts.columns, opts.data).map((r) => Object.fromEntries(r.map((v, i) => [headers[i], v])));
    res.status(200).json({ success: true, message: "Export ready", data: rows, meta: { total: rows.length } });
    return;
  }
  if (opts.format === "xlsx") {
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}.xlsx"`);
    res.status(200).send(toXLSX(opts.columns, opts.data, opts.name));
    return;
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}.csv"`);
  res.status(200).send("\uFEFF" + toCSV(opts.columns, opts.data));
}
