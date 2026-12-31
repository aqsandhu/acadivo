/**
 * @file src/utils/export.ts
 * @description Tabular export helpers: CSV (Excel-friendly UTF-8 with BOM, so Urdu text opens
 * correctly) and XLSX (exceljs). Cells that could be read as formulas are neutralised (CSV injection).
 */

import { Response } from "express";
import ExcelJS from "exceljs";

export interface ExportColumn<T = Record<string, unknown>> {
  key: string;
  header: string;
  value?: (row: T) => unknown;
}

/** Pakistan is UTC+5 all year (no daylight saving). */
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

/**
 * The calendar day a date falls on in school (Pakistan) time, as YYYY-MM-DD.
 * A birthday typed as 1 March is stored as midnight PKT = 28 Feb 19:00 UTC; cutting the UTC text
 * printed the day before in every export.
 */
export function schoolDate(v: Date): string {
  return new Date(v.getTime() + PKT_OFFSET_MS).toISOString().split("T")[0]!;
}

function cellValue(v: unknown): string | number | boolean {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return schoolDate(v);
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

/**
 * Build an .xlsx workbook. Every value is written as a plain value (never a formula); strings that
 * look like formulas are still prefixed with an apostrophe so a re-export to CSV stays safe.
 */
export async function toXLSX<T>(columns: ExportColumn<T>[], data: T[], sheetName = "Sheet1"): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = "Acadivo";
  book.created = new Date();
  const safeName = sheetName.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31).trim() || "Sheet1";
  const sheet = book.addWorksheet(safeName, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = columns.map((c) => ({ header: neutraliseFormula(c.header), key: c.key, width: Math.max(12, c.header.length + 2) }));
  sheet.getRow(1).font = { bold: true };
  for (const row of toRows(columns, data)) {
    sheet.addRow(row.map((v) => (v === "" ? null : typeof v === "string" ? neutraliseFormula(v) : v)));
  }
  const out = await book.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

export type ExportFormat = "csv" | "xlsx" | "json";

export function parseFormat(v: unknown): ExportFormat {
  const f = String(v || "csv").toLowerCase();
  return f === "xlsx" || f === "json" ? f : "csv";
}

/** Send a table as a CSV / XLSX download (or JSON rows for in-app previews). */
export async function sendExport<T>(res: Response, opts: { name: string; format: ExportFormat; columns: ExportColumn<T>[]; data: T[] }): Promise<void> {
  const stamp = new Date().toISOString().split("T")[0];
  const filename = `${opts.name}_${stamp}`;
  if (opts.format === "json") {
    const headers = opts.columns.map((c) => c.key);
    const rows = toRows(opts.columns, opts.data).map((r) => Object.fromEntries(r.map((v, i) => [headers[i], v])));
    res.status(200).json({ success: true, message: "Export ready", data: rows, meta: { total: rows.length } });
    return;
  }
  if (opts.format === "xlsx") {
    const file = await toXLSX(opts.columns, opts.data, opts.name);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}.xlsx"`);
    res.status(200).send(file);
    return;
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}.csv"`);
  res.status(200).send("\uFEFF" + toCSV(opts.columns, opts.data));
}
