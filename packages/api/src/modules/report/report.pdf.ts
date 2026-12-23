// ─────────────────────────────────────────────
// Progress report PDF renderer (pure JS: pdfkit + fontkit).
// No headless browser needed, so it works on any server.
// Urdu: text runs in Arabic script are drawn with Noto Naskh Arabic
// (OFL font from @fontsource), shaped by fontkit; pure-Urdu paragraphs are
// right-aligned. Latin runs use Helvetica.
// ─────────────────────────────────────────────

import fs from "fs";
import path from "path";
import PDFDocument from "pdfkit";
import { schoolDateKey } from "../academic-common/dates";
import { contactLine, PDF_BRAND, type SchoolInfo } from "../academic-common/branding";

export interface ReportSubjectRow {
  subject: string;
  obtained: number;
  total: number;
  percentage: number;
  grade: string;
  remarks?: string | null;
}

export interface ReportData {
  school: SchoolInfo;
  student: {
    name: string;
    uniqueId: string;
    className: string;
    sectionName: string;
    rollNumber: string;
  };
  reportType: string;
  period: { from: string; to: string; academicYear?: string | null; term?: string | null };
  attendance: {
    totalDays: number;
    present: number;
    absent: number;
    late: number;
    leave: number;
    halfDay: number;
    percentage: number;
  };
  academics: {
    source: "RESULT" | "MARKS" | "NONE";
    subjects: ReportSubjectRow[];
    overall: { obtained: number; total: number; percentage: number; grade: string } | null;
  };
  homework: { assigned: number; submitted: number; late: number; completionRate: number };
  behaviour: { rating: number | null; label: string | null };
  teacher: { name: string; uniqueId: string };
  comments: { remarks: string; strengths?: string | null; improvements?: string | null };
  parentNote?: string | null;
  generatedAt: string;
}

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_LETTER = /[A-Za-z]/;

function resolveFont(file: string): string | null {
  const candidates = [
    () => require.resolve(`@fontsource/noto-naskh-arabic/files/${file}`),
    () => path.resolve(process.cwd(), "node_modules/@fontsource/noto-naskh-arabic/files", file),
    () => path.resolve(process.cwd(), "../../node_modules/@fontsource/noto-naskh-arabic/files", file),
  ];
  for (const c of candidates) {
    try {
      const p = c();
      if (fs.existsSync(p)) return p;
    } catch {
      /* try next */
    }
  }
  return null;
}

const URDU_REGULAR = resolveFont("noto-naskh-arabic-arabic-400-normal.woff");
const URDU_BOLD = resolveFont("noto-naskh-arabic-arabic-700-normal.woff");

type Doc = InstanceType<typeof PDFDocument>;

const COLORS = {
  brand: PDF_BRAND.brand,
  accent: PDF_BRAND.accent,
  text: "#111827",
  muted: "#6B7280",
  line: "#E5E7EB",
  zebra: PDF_BRAND.soft,
};

/** Split text into runs of Arabic-script vs other characters. */
function runs(text: string): { text: string; arabic: boolean }[] {
  const out: { text: string; arabic: boolean }[] = [];
  for (const ch of text) {
    const isAr = ARABIC.test(ch);
    const neutral = !isAr && !LATIN_LETTER.test(ch) && !/\d/.test(ch);
    const last = out[out.length - 1];
    if (last && (last.arabic === isAr || (neutral && last.arabic))) last.text += ch;
    else out.push({ text: ch, arabic: isAr });
  }
  return out;
}

function hasUrduFont(doc: Doc) {
  return !!(doc as any)._acadivoUrdu;
}

/**
 * Write a paragraph that may contain Urdu. Pure Arabic-script text is
 * right-aligned in the Urdu font; mixed text is drawn run by run.
 */
function write(doc: Doc, text: string, opts: PDFKit.Mixins.TextOptions & { bold?: boolean; size?: number } = {}) {
  const { bold, size, ...rest } = opts;
  if (size) doc.fontSize(size);
  const latin = bold ? "Helvetica-Bold" : "Helvetica";
  const urdu = bold ? "UrduBold" : "Urdu";
  if (!ARABIC.test(text) || !hasUrduFont(doc)) {
    doc.font(latin).text(text, rest);
    return;
  }
  if (!LATIN_LETTER.test(text)) {
    doc.font(urdu).text(text, { align: "right", ...rest, features: ["rlig", "liga", "calt", "init", "medi", "fina", "isol"] } as any);
    doc.font(latin);
    return;
  }
  const parts = runs(text);
  parts.forEach((p, i) => {
    doc.font(p.arabic ? urdu : latin).text(p.text, { ...rest, continued: i < parts.length - 1 });
  });
  doc.font(latin);
}

function sectionTitle(doc: Doc, title: string) {
  doc.moveDown(0.8);
  const y = doc.y;
  doc.rect(doc.page.margins.left, y, 4, 16).fill(COLORS.accent);
  doc.fillColor(COLORS.brand).font("Helvetica-Bold").fontSize(13).text(title, doc.page.margins.left + 10, y + 1);
  doc.fillColor(COLORS.text).moveDown(0.4);
}

function ensureSpace(doc: Doc, needed: number) {
  if (doc.y + needed > doc.page.height - doc.page.margins.bottom - 30) doc.addPage();
}

function table(doc: Doc, headers: string[], rows: string[][], widths: number[]) {
  const left = doc.page.margins.left;
  const rowH = 20;
  ensureSpace(doc, rowH * 2);
  let y = doc.y;
  doc.rect(left, y, widths.reduce((a, b) => a + b, 0), rowH).fill(COLORS.brand);
  let x = left;
  doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(10);
  headers.forEach((hd, i) => {
    doc.text(hd, x + 6, y + 6, { width: widths[i] - 12, lineBreak: false, ellipsis: true });
    x += widths[i];
  });
  y += rowH;
  rows.forEach((r, idx) => {
    if (y + rowH > doc.page.height - doc.page.margins.bottom - 30) {
      doc.addPage();
      y = doc.y;
    }
    if (idx % 2 === 0) doc.rect(left, y, widths.reduce((a, b) => a + b, 0), rowH).fill(COLORS.zebra);
    x = left;
    doc.fillColor(COLORS.text).fontSize(10);
    r.forEach((cell, i) => {
      const useUrdu = ARABIC.test(cell) && hasUrduFont(doc) && !LATIN_LETTER.test(cell);
      doc.font(useUrdu ? "Urdu" : "Helvetica").text(cell, x + 6, y + (useUrdu ? 3 : 6), {
        width: widths[i] - 12,
        lineBreak: false,
        ellipsis: true,
        align: useUrdu ? "right" : "left",
      });
      x += widths[i];
    });
    y += rowH;
  });
  doc.font("Helvetica").fillColor(COLORS.text);
  doc.x = left;
  doc.y = y + 6;
}

function keyValues(doc: Doc, pairs: [string, string][]) {
  const left = doc.page.margins.left;
  const colW = (doc.page.width - doc.page.margins.left - doc.page.margins.right) / 2;
  for (let i = 0; i < pairs.length; i += 2) {
    ensureSpace(doc, 22);
    const y = doc.y;
    [pairs[i], pairs[i + 1]].forEach((p, j) => {
      if (!p) return;
      const x = left + j * colW;
      doc.fillColor(COLORS.muted).font("Helvetica").fontSize(9).text(p[0].toUpperCase(), x, y, { width: colW - 10 });
      doc.fillColor(COLORS.text).fontSize(11);
      const v = p[1] || "-";
      if (ARABIC.test(v) && hasUrduFont(doc) && !LATIN_LETTER.test(v)) {
        doc.font("UrduBold").text(v, x, doc.y, { width: colW - 10, align: "left" });
      } else {
        doc.font("Helvetica-Bold").text(v, x, doc.y, { width: colW - 10 });
      }
    });
    doc.x = left;
    doc.y = y + 30;
  }
  doc.font("Helvetica");
}

function stars(rating: number | null) {
  if (!rating) return "Not rated";
  return `${rating} / 5`;
}

export function renderProgressReport(data: ReportData, logo?: Buffer | null): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      bufferPages: true,
      margins: { top: 48, bottom: 48, left: 48, right: 48 },
      info: {
        Title: `Progress Report - ${data.student.name}`,
        Author: data.school.name,
        Subject: "Student progress report",
        Creator: "Acadivo",
      },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    try {
      if (URDU_REGULAR) {
        doc.registerFont("Urdu", URDU_REGULAR);
        doc.registerFont("UrduBold", URDU_BOLD ?? URDU_REGULAR);
        (doc as any)._acadivoUrdu = true;
      }
      const left = doc.page.margins.left;
      const width = doc.page.width - left - doc.page.margins.right;

      // ── Header band (app green, school logo / name / motto / contact) ──
      const bandH = 104;
      doc.rect(0, 0, doc.page.width, bandH).fill(COLORS.brand);
      let nameX = left;
      if (logo) {
        try {
          // White tile so any logo reads on the green band.
          doc.roundedRect(left, 18, 68, 68, 8).fill("#FFFFFF");
          doc.image(logo, left + 4, 22, { fit: [60, 60], align: "center", valign: "center" });
          nameX = left + 80;
        } catch {
          nameX = left;
        }
      }
      doc.fillColor("#FFFFFF");
      const nameW = width * 0.62 - (nameX - left);
      const sideX = left + width * 0.62 + 10;
      const sideW = width - width * 0.62 - 10;
      doc.x = nameX;
      doc.y = 20;
      // Long school names shrink to one line instead of running into the motto.
      let nameSize = 19;
      doc.font(ARABIC.test(data.school.name) && hasUrduFont(doc) ? "UrduBold" : "Helvetica-Bold");
      while (nameSize > 12 && doc.fontSize(nameSize).widthOfString(data.school.name) > nameW) nameSize -= 1;
      write(doc, data.school.name, { bold: true, size: nameSize, width: nameW, align: "left", lineBreak: false, ellipsis: true } as any);
      let lineY = 46;
      if (data.school.motto) {
        doc.fillColor(PDF_BRAND.onBrandMuted).font("Helvetica-Oblique").fontSize(9.5).text(data.school.motto, nameX, lineY, { width: nameW, lineBreak: false, ellipsis: true });
        lineY += 15;
      }
      doc.fillColor(PDF_BRAND.onBrandMuted).font("Helvetica").fontSize(8.5);
      doc.text(contactLine(data.school) || " ", nameX, lineY, { width: nameW, height: bandH - lineY - 6, ellipsis: true });
      doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(12).text(`${titleCase(reportTypeWord(data.reportType))} Report`, sideX, 30, {
        width: sideW,
        align: "right",
      });
      doc.font("Helvetica").fontSize(9).fillColor(PDF_BRAND.onBrandMuted).text(`Period: ${data.period.from} to ${data.period.to}`, sideX, 48, {
        width: sideW,
        align: "right",
      });
      doc.fillColor(COLORS.text);
      doc.x = left;
      doc.y = bandH + 20;

      // ── Student ──
      sectionTitle(doc, "Student");
      keyValues(doc, [
        ["Name", data.student.name],
        ["Student ID", data.student.uniqueId],
        ["Class", `${data.student.className} - ${data.student.sectionName}`],
        ["Roll number", data.student.rollNumber],
        ["Academic year", data.period.academicYear ?? "-"],
        ["Term", data.period.term ? titleCase(data.period.term) : "-"],
      ]);

      // ── Attendance ──
      sectionTitle(doc, "Attendance");
      const a = data.attendance;
      table(
        doc,
        ["School days", "Present", "Late", "Absent", "Leave", "Attendance"],
        [[String(a.totalDays), String(a.present), String(a.late), String(a.absent), String(a.leave), `${a.percentage}%`]],
        [width / 6, width / 6, width / 6, width / 6, width / 6, width / 6]
      );

      // ── Academics ──
      sectionTitle(doc, "Academic performance");
      if (data.academics.subjects.length === 0) {
        doc.font("Helvetica").fontSize(10).fillColor(COLORS.muted).text("No marks have been recorded for this period yet.");
        doc.fillColor(COLORS.text);
      } else {
        const rows = data.academics.subjects.map((s) => [
          s.subject,
          `${s.obtained} / ${s.total}`,
          `${s.percentage}%`,
          s.grade,
          s.remarks ?? "",
        ]);
        if (data.academics.overall) {
          const o = data.academics.overall;
          rows.push(["Overall", `${o.obtained} / ${o.total}`, `${o.percentage}%`, o.grade, ""]);
        }
        table(doc, ["Subject", "Marks", "Percentage", "Grade", "Remarks"], rows, [
          width * 0.28,
          width * 0.17,
          width * 0.15,
          width * 0.1,
          width * 0.3,
        ]);
      }

      // ── Homework ──
      sectionTitle(doc, "Homework & assignments");
      const hw = data.homework;
      table(
        doc,
        ["Assigned", "Submitted", "Submitted late", "Completion"],
        [[String(hw.assigned), String(hw.submitted), String(hw.late), `${hw.completionRate}%`]],
        [width / 4, width / 4, width / 4, width / 4]
      );

      // ── Behaviour & comments ──
      sectionTitle(doc, "Behaviour & teacher's comments");
      keyValues(doc, [
        ["Behaviour rating", stars(data.behaviour.rating)],
        ["Conduct", data.behaviour.label ?? "-"],
      ]);
      const para = (label: string, value?: string | null) => {
        if (!value) return;
        ensureSpace(doc, 50);
        doc.fillColor(COLORS.muted).font("Helvetica").fontSize(9).text(label.toUpperCase(), left, doc.y, { width });
        doc.fillColor(COLORS.text);
        write(doc, value, { size: 11, width });
        doc.moveDown(0.6);
      };
      para("Teacher's remarks", data.comments.remarks);
      para("Strengths", data.comments.strengths);
      para("Areas to improve", data.comments.improvements);

      // ── Signature ──
      ensureSpace(doc, 70);
      doc.moveDown(1.5);
      const sy = doc.y;
      doc.moveTo(left, sy).lineTo(left + 180, sy).strokeColor(COLORS.muted).lineWidth(0.7).stroke();
      doc.fillColor(COLORS.text).font("Helvetica-Bold").fontSize(10);
      doc.x = left;
      doc.y = sy + 6;
      write(doc, data.teacher.name, { bold: true, size: 10, width: 260, align: "left" });
      doc.font("Helvetica").fontSize(9).fillColor(COLORS.muted).text(`Teacher (${data.teacher.uniqueId})`, left, doc.y);
      doc.text(`Issued: ${schoolDateKey(new Date(data.generatedAt))}`, left, sy + 4, { width, align: "right" });

      // ── Footer on every page ──
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const bottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc
          .fillColor(COLORS.muted)
          .font("Helvetica")
          .fontSize(8)
          .text(
            `Generated by Acadivo  |  ${data.student.uniqueId}  |  Page ${i - range.start + 1} of ${range.count}`,
            left,
            doc.page.height - 30,
            { width, align: "center", lineBreak: false }
          );
        doc.page.margins.bottom = bottom;
      }
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/** Report type as written in British English, the spelling used across the app ("Behaviour"). */
export function reportTypeWord(type: string): string {
  return type === "BEHAVIOR" ? "behaviour" : type.toLowerCase().replace(/_/g, " ");
}

function titleCase(s: string) {
  return s
    .toLowerCase()
    .split(/[_\s]+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
