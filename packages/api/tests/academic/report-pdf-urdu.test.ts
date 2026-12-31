// Urdu in the progress-report PDF: mixed Urdu/English lines must come out in reading order.
import fs from "fs";
import { renderProgressReport, visualSegments, type ReportData } from "../../src/modules/report/report.pdf";

const text = (line: string) => visualSegments(line).segments.map((s) => s.text);

describe("report PDF: Urdu and English on one line", () => {
  it("keeps a left-to-right line in order and flips only the Urdu run", () => {
    const r = visualSegments("Ali works. اردو تبصرہ: علی ہے۔");
    expect(r.rtl).toBe(false);
    // the Urdu sentence is one right-to-left run: its last word is drawn first (leftmost)
    expect(text("Ali works. اردو تبصرہ: علی ہے۔")).toEqual(["Ali", " ", "works", ". ", "ہے۔", " ", "علی", " :", "تبصرہ", " ", "اردو"]);
    // punctuation and Latin digits never go to the Urdu font (it has no such glyphs)
    expect(r.segments.filter((s) => s.arabic).every((s) => !/[ -~]/.test(s.text))).toBe(true);
  });

  it("orders a right-to-left line from the right and keeps numbers and English words readable", () => {
    const r = visualSegments("علی کے 85 نمبر (Maths) ہیں۔");
    expect(r.rtl).toBe(true);
    const drawn = r.segments.map((s) => s.text);
    expect(drawn[drawn.length - 1]).toBe("علی"); // first word is drawn last = at the right edge
    expect(drawn).toContain("85");
    expect(drawn).toContain("Maths");
    expect(drawn[0]).toBe("ہیں۔");
  });

  it("plain English is one piece, untouched", () => {
    expect(visualSegments("Works hard").rtl).toBe(false);
    expect(text("Works hard").join("")).toBe("Works hard");
  });

  it("renders a report with mixed and long Urdu remarks", async () => {
    const data: ReportData = {
      school: { name: "Dummy Model School Lahore", address: "1 Test Street", phone: "042", email: "a@b.c" } as any,
      student: { name: "Dummy Ali Khan", uniqueId: "STD-1", className: "Class 5", sectionName: "A", rollNumber: "1" },
      reportType: "PROGRESS",
      period: { from: "2026-12-01", to: "2026-12-31", academicYear: "2026-2027" },
      attendance: { totalDays: 1, present: 0, absent: 1, late: 0, leave: 0, halfDay: 0, percentage: 0 },
      academics: { source: "NONE", subjects: [], overall: null },
      homework: { assigned: 0, submitted: 0, late: 0, completionRate: 0 },
      behaviour: { rating: 3, label: "Good" },
      teacher: { name: "Dummy Ayesha Teacher", uniqueId: "TCH-1" },
      comments: {
        remarks: "Dummy remarks: Ali works hard. اردو تبصرہ: علی محنتی ہے۔",
        strengths: "علی بہت محنتی بچہ ہے اور اس نے ریاضی میں 85 نمبر لیے ہیں، (Maths) میں سب سے آگے ہے۔ اسے روزانہ گھر پر اونچی آواز میں پڑھنے کی مشق کرنی چاہیے تاکہ اردو بھی بہتر ہو جائے۔",
        improvements: "لکھائی: بہتر کریں!",
      },
      generatedAt: "2026-12-31",
    };
    const pdf = await renderProgressReport(data);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(3000);
    if (process.env.REPORT_PDF_OUT) fs.writeFileSync(process.env.REPORT_PDF_OUT, pdf);
  });
});
