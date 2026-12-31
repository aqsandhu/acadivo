// ─────────────────────────────────────────────
// Pure-JS PDF rendering (pdfkit) for the academic modules:
// result cards and fee receipts. No headless browser needed.
// ─────────────────────────────────────────────

import PDFDocument from "pdfkit";
import { SCHOOL_TIMEZONE, schoolDateKey } from "./dates";
import { contactLine, PDF_BRAND, type SchoolInfo } from "./branding";

type Doc = InstanceType<typeof PDFDocument>;

function toBuffer(build: (doc: Doc) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40, info: { Producer: "Acadivo", Creator: "Acadivo" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      build(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/** School letterhead: logo, name, motto, contact line, then the document title in the app's green. */
function header(doc: Doc, school: SchoolInfo, title: string, logo?: Buffer | null) {
  const left = 40;
  const width = 515;
  const top = doc.y;
  let textX = left;
  let textW = width;
  const logoSize = 58;
  if (logo) {
    try {
      doc.image(logo, left, top, { fit: [logoSize, logoSize], align: "center", valign: "center" });
      textX = left + logoSize + 12;
      textW = width - logoSize - 12;
    } catch {
      /* unreadable image: letterhead without a logo */
    }
  }
  const align = logo && textX !== left ? "left" : "center";
  doc.fillColor(PDF_BRAND.brandDark).fontSize(18).font("Helvetica-Bold").text(school.name, textX, top, { width: textW, align });
  if (school.motto) doc.fontSize(9.5).font("Helvetica-Oblique").fillColor(PDF_BRAND.brand).text(school.motto, textX, doc.y + 1, { width: textW, align });
  const contact = contactLine(school);
  if (contact) doc.fontSize(9).font("Helvetica").fillColor("#475569").text(contact, textX, doc.y + 2, { width: textW, align });
  doc.x = left;
  doc.y = Math.max(doc.y, logo && textX !== left ? top + logoSize : doc.y) + 8;
  const y0 = doc.y;
  doc.moveTo(left, y0).lineTo(left + width, y0).strokeColor(PDF_BRAND.brand).lineWidth(1.5).stroke();
  doc.y = y0 + 8;
  doc.fontSize(13).font("Helvetica-Bold").fillColor(PDF_BRAND.brand).text(title, left, doc.y, { width, align: "center" });
  doc.moveDown(0.6);
  doc.fillColor("#0f172a").font("Helvetica").fontSize(10);
}

function kv(doc: Doc, pairs: Array<[string, string]>) {
  const startY = doc.y;
  const colW = 257;
  pairs.forEach(([k, v], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 40 + col * colW;
    const y = startY + row * 16;
    doc.font("Helvetica-Bold").text(`${k}: `, x, y, { continued: true }).font("Helvetica").text(v || "-");
  });
  doc.x = 40;
  doc.y = startY + Math.ceil(pairs.length / 2) * 16 + 8;
}

function table(doc: Doc, headers: string[], widths: number[], rows: string[][]) {
  const x0 = 40;
  let y = doc.y;
  const rowH = 20;
  const drawRow = (cells: string[], bold: boolean, fill?: string) => {
    if (y + rowH > 790) {
      doc.addPage();
      y = 40;
    }
    let x = x0;
    if (fill) doc.rect(x0, y, widths.reduce((a, b) => a + b, 0), rowH).fill(fill).fillColor("#0f172a");
    cells.forEach((c, i) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9.5).text(c, x + 4, y + 6, { width: widths[i] - 8, ellipsis: true, lineBreak: false });
      x += widths[i];
    });
    doc.moveTo(x0, y + rowH).lineTo(x0 + widths.reduce((a, b) => a + b, 0), y + rowH).strokeColor("#e2e8f0").lineWidth(0.5).stroke();
    y += rowH;
  };
  drawRow(headers, true, PDF_BRAND.soft);
  rows.forEach((r) => drawRow(r, false));
  doc.x = x0;
  doc.y = y + 10;
}

export interface ResultCardData {
  school: SchoolInfo;
  student: { name: string; uniqueId: string; rollNumber: string; className: string; sectionName: string };
  academicYear: string;
  term: string;
  subjects: Array<{ name: string; totalMarks: number; obtainedMarks: number; percentage: number; grade: string; remarks?: string | null }>;
  totalMarks: number;
  obtainedMarks: number;
  percentage: number;
  grade: string;
  gpa: number | null;
  status: string;
  rank: number | null;
  sectionRank: number | null;
  classSize: number;
  teacherRemarks?: string | null;
  principalRemarks?: string | null;
  gradingScheme: { name: string; passPercentage: number };
  publishedAt?: Date | null;
}

export function renderResultCardPdf(d: ResultCardData, logo?: Buffer | null): Promise<Buffer> {
  return toBuffer((doc) => {
    header(doc, d.school, `Result Card — ${d.term} Term ${d.academicYear}`, logo);
    kv(doc, [
      ["Student", d.student.name],
      ["ID", d.student.uniqueId],
      ["Class", `${d.student.className} - ${d.student.sectionName}`],
      ["Roll No", d.student.rollNumber],
    ]);
    table(
      doc,
      ["Subject", "Total", "Obtained", "%", "Grade", "Remarks"],
      [150, 60, 65, 60, 55, 125],
      d.subjects.map((s) => [s.name, String(s.totalMarks), String(s.obtainedMarks), s.percentage.toFixed(2), s.grade, s.remarks ?? ""])
    );
    kv(doc, [
      ["Total", `${d.obtainedMarks} / ${d.totalMarks}`],
      ["Percentage", `${d.percentage.toFixed(2)}%`],
      ["Grade", d.grade],
      ["GPA", d.gpa != null ? d.gpa.toFixed(2) : "-"],
      ["Result", d.status],
      ["Position in class", d.rank ? `${d.rank} of ${d.classSize}` : "-"],
    ]);
    if (d.teacherRemarks) doc.font("Helvetica-Bold").text("Class teacher's remarks: ", { continued: true }).font("Helvetica").text(d.teacherRemarks).moveDown(0.3);
    if (d.principalRemarks) doc.font("Helvetica-Bold").text("Principal's remarks: ", { continued: true }).font("Helvetica").text(d.principalRemarks).moveDown(0.3);
    doc.moveDown(1).fontSize(8).fillColor("#64748b").text(`Grading: ${d.gradingScheme.name}; pass mark ${d.gradingScheme.passPercentage}%. Generated by Acadivo${d.publishedAt ? ` · published ${schoolDateKey(d.publishedAt)}` : ""}.`, { align: "center" });
  });
}

export interface ReceiptData {
  school: SchoolInfo;
  receiptNumber: string;
  paidAt: Date;
  student: { name: string; uniqueId: string; className: string; sectionName: string };
  feeName: string;
  period?: string | null;
  method: string;
  transactionId?: string | null;
  amount: number;
  /** The fee before discount and fine; with these two the receipt shows how the payable was reached. */
  feeAmount?: number;
  discount?: number;
  fine?: number;
  feeTotal: number;
  paidToDate: number;
  balance: number;
  status: string;
  receivedBy?: string | null;
}

/** "Rs. 5,000", and with paisa always two digits: "Rs. 500.50". */
const rupees = (n: number) => `Rs. ${n.toLocaleString("en-PK", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const pkDateTime = new Intl.DateTimeFormat("en-GB", { timeZone: SCHOOL_TIMEZONE, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const CASH_SOURCE_LABEL: Record<string, string> = {
  FEE: "Fees", CANTEEN_TOPUP: "Canteen top-ups", LIBRARY_FINE: "Library fines", PLAN_PAYMENT: "Plan payments", OTHER_INCOME: "Other income",
  EXPENSE: "Expense", BANK_DEPOSIT: "Bank deposit", REFUND: "Refund", REVERSAL: "Receipt taken back",
};

export interface CashClosingData {
  school: SchoolInfo;
  session: {
    number: string; status: string; cashier: { name: string; uniqueId: string }; openedAt: Date; closedAt: Date | null;
    openingFloat: number; cashIn: number; cashOut: number; expected: number; counted: number | null; difference: number | null;
    denominations: Record<string, number> | null; closingNote: string | null; receivedAmount: number | null; confirmedAt: Date | null; confirmedBy: { name: string } | null; confirmNote: string | null;
    bySource: Array<{ source: string; direction: string; amount: number; count: number }>;
    entries: Array<{ createdAt: Date; direction: string; source: string; amount: number; description: string; partyName: string | null; voucherNumber: string | null; reference: string | null }>;
  };
}

/** Closing slip of a cashier's drawer: sums, note count, every line, two signature lines. */
export function renderCashClosingPdf({ school, session: d }: CashClosingData, logo?: Buffer | null): Promise<Buffer> {
  return toBuffer((doc) => {
    header(doc, school, d.closedAt ? "Cash Closing Slip" : "Cash Drawer (still open)", logo);
    kv(doc, [
      ["Drawer", d.number],
      ["Status", { OPEN: "Open", CLOSED: "Closed, not confirmed yet", CONFIRMED: "Confirmed by the office" }[d.status] ?? d.status],
      ["Cashier", d.cashier.name],
      ["ID", d.cashier.uniqueId],
      ["Opened", pkDateTime.format(d.openedAt)],
      ["Closed", d.closedAt ? pkDateTime.format(d.closedAt) : "-"],
    ]);
    const sums: string[][] = [["Opening float", rupees(d.openingFloat)]];
    for (const s of d.bySource) sums.push([`${s.direction === "IN" ? "+" : "-"} ${CASH_SOURCE_LABEL[s.source] ?? s.source} (${s.count})`, rupees(s.amount)]);
    sums.push(["Expected in drawer", rupees(d.expected)]);
    if (d.counted != null) {
      sums.push(["Counted", rupees(d.counted)]);
      sums.push([!d.difference ? "Difference" : d.difference < 0 ? "Short" : "Over", rupees(Math.abs(d.difference ?? 0))]);
    }
    if (d.receivedAmount != null) sums.push(["Received by the office", rupees(d.receivedAmount)]);
    table(doc, ["Summary", "Amount"], [355, 160], sums);
    const notes = Object.entries(d.denominations ?? {}).filter(([, n]) => n > 0).sort((a, b) => Number(b[0]) - Number(a[0]));
    if (notes.length) table(doc, ["Note / coin", "Pieces", "Amount"], [215, 140, 160], notes.map(([note, n]) => [`Rs. ${note}`, String(n), rupees(Number(note) * n)]));
    if (d.entries.length) {
      const time = new Intl.DateTimeFormat("en-GB", { timeZone: SCHOOL_TIMEZONE, hour: "2-digit", minute: "2-digit" });
      table(
        doc,
        ["Time", "Kind", "Receipt / voucher", "For", "In", "Out"],
        [40, 90, 130, 115, 70, 70],
        d.entries.map((e) => [time.format(e.createdAt), CASH_SOURCE_LABEL[e.source] ?? e.source, e.voucherNumber ?? (e.source === "FEE" || e.source === "PLAN_PAYMENT" || e.source === "REVERSAL" ? e.description : e.reference ?? "-"), latin(e.partyName ?? e.description), e.direction === "IN" ? rupees(e.amount) : "", e.direction === "OUT" ? rupees(e.amount) : ""])
      );
    }
    if (d.closingNote) doc.text(`Cashier's note: ${latin(d.closingNote)}`);
    if (d.confirmNote) doc.text(`Office note: ${latin(d.confirmNote)}`);
    if (doc.y > 720) doc.addPage();
    doc.moveDown(3);
    const y = doc.y;
    for (const [x, label] of [[40, `Cashier: ${d.cashier.name}`], [340, `Received by: ${d.confirmedBy?.name ?? ""}`]] as Array<[number, string]>) {
      doc.moveTo(x, y).lineTo(x + 215, y).strokeColor("#94a3b8").lineWidth(0.7).stroke();
      doc.fontSize(9).fillColor("#475569").text(label, x, y + 5, { width: 215 });
    }
  });
}

/** Standard PDF fonts draw Latin letters only: other scripts print as a pointer to the screen. */
const latin = (v: string) => (/[^\u0000-\u024f\u2010-\u2026]/.test(v) ? "(see the app)" : v);

export interface PlanReceiptData {
  receiptNumber: string;
  paidAt: Date;
  buyer: string;
  buyerId: string;
  school: string;
  item: string;
  period: string | null;
  method: string;
  reference: string | null;
  amount: number;
  receivedBy: string | null;
  reversed: boolean;
}

/** Receipt for a plan bought from Acadivo. */
export function renderPlanReceiptPdf(r: PlanReceiptData): Promise<Buffer> {
  return toBuffer((doc) => {
    header(doc, { name: "Acadivo" }, r.reversed ? "Payment Receipt (TAKEN BACK, NOT VALID)" : "Payment Receipt");
    kv(doc, [
      ["Receipt No", r.receiptNumber],
      ["Date", schoolDateKey(r.paidAt)],
      ["Received from", r.buyer],
      ["ID", r.buyerId],
      ["School", r.school],
      ["Payment method", r.method],
      ["Reference", r.reference ?? "-"],
    ]);
    table(doc, ["Description", "Amount"], [355, 160], [[[r.item, r.period].filter(Boolean).join(", "), rupees(r.amount)], ["Amount received", rupees(r.amount)]]);
    if (r.receivedBy) doc.text(`Received by: ${r.receivedBy}`);
    doc.moveDown(1).fontSize(8).fillColor("#64748b").text("This is a computer-generated receipt from Acadivo.", { align: "center" });
  });
}

const FEE_STATUS_WORD: Record<string, string> = { UNPAID: "Not paid", PARTIAL: "Partly paid", OVERDUE: "Partly paid, late", PAID: "Fully paid", WAIVED: "Waived" };

export function renderReceiptPdf(r: ReceiptData, logo?: Buffer | null): Promise<Buffer> {
  const pkr = rupees;
  return toBuffer((doc) => {
    header(doc, r.school, "Fee Receipt", logo);
    kv(doc, [
      ["Receipt No", r.receiptNumber],
      ["Date", schoolDateKey(r.paidAt)],
      ["Student", r.student.name],
      ["ID", r.student.uniqueId],
      ["Class", `${r.student.className} - ${r.student.sectionName}`],
      ["Fee", `${r.feeName}${r.period ? ` (${r.period === "ONE_TIME" ? "One time" : r.period})` : ""}`],
      ["Payment method", r.method],
      ["Transaction ID", r.transactionId ?? "-"],
    ]);
    table(doc, ["Description", "Amount"], [355, 160], [
      ["Amount received", pkr(r.amount)],
      ...((r.discount ?? 0) > 0 || (r.fine ?? 0) > 0
        ? ([
            ["Fee", pkr(r.feeAmount ?? r.feeTotal)],
            ...((r.discount ?? 0) > 0 ? [["Discount", `- ${pkr(r.discount ?? 0)}`]] : []),
            ...((r.fine ?? 0) > 0 ? [["Late fee / fine", `+ ${pkr(r.fine ?? 0)}`]] : []),
          ] as string[][])
        : []),
      ["Fee payable (after discounts/fines)", pkr(r.feeTotal)],
      ["Paid to date", pkr(r.paidToDate)],
      ["Balance", pkr(r.balance)],
      ["Status", FEE_STATUS_WORD[r.status] ?? r.status],
    ]);
    if (r.receivedBy) doc.text(`Received by: ${r.receivedBy}`);
    doc.moveDown(1).fontSize(8).fillColor("#64748b").text("This is a computer-generated receipt from Acadivo.", { align: "center" });
  });
}
