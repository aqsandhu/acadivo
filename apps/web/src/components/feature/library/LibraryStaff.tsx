"use client";
/** Library desk for the principal, administration and librarian teachers. */
import { useRef, useState } from "react";
import { AlertTriangle, BarChart3, Check, ChevronRight, BookOpen, BookPlus, Clock, Download, FileSpreadsheet, Library as LibraryIcon, Plus, RotateCcw, Trash2, Undo2, UserPlus } from "lucide-react";
import { api, downloadFile } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi, useMutation } from "@/lib/api/hooks";
import { asList, num } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toaster";
import { CatalogueBrowser, copyTone, HoldRow, LoanRow, refreshLibrary } from "./LibraryParts";
import { DateField } from "@/components/ui/date-field";

// ═════════ Issue & return ═════════

export function LibraryDesk({ canAdminister, onCatalogue }: { canAdminister: boolean; onCatalogue?: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  // The example IDs in the hint carry this school's own code (PRN-SKT001-0001 → SKT001).
  const schoolCode = useAuth().user?.uniqueId?.split("-")[1] || "LHR001";
  const [copyCode, setCopyCode] = useState("");
  const [borrowerCode, setBorrowerCode] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [status, setStatus] = useState<"ACTIVE" | "OVERDUE" | "RETURNED" | "LOST">("ACTIVE");
  const [fineFilter, setFineFilter] = useState(false);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [returning, setReturning] = useState<Rec | null>(null);
  const copyRef = useRef<HTMLInputElement>(null);
  const loans = useApi<Rec[]>(E.library.loans, { status: fineFilter ? undefined : status, fineStatus: fineFilter ? "UNPAID" : undefined, q: q || undefined, page, limit: 20 });

  const issue = useMutation(() => api.post<Rec>(E.library.loans, { copyCode: copyCode.trim(), borrowerCode: borrowerCode.trim().toUpperCase(), dueDate: dueDate || undefined }), {
    onSuccess: (r) => {
      toast.success(t("library.desk.issued"), `${r.data?.book?.title ?? ""} → ${r.data?.borrower?.name ?? ""} · ${t("library.desk.due")} ${f.date(r.data?.dueDate)}`);
      setCopyCode("");
      setDueDate("");
      copyRef.current?.focus();
      refreshLibrary();
    },
  });
  const act = useMutation(async (kind: "renew" | "lost" | "PAY" | "WAIVE" | "CHARGE_TO_FEE", loanId: string) => {
    if (kind === "renew") return api.post(E.library.loanRenew(loanId));
    if (kind === "lost") return api.post(E.library.loanLost(loanId), {});
    return api.post(E.library.loanFine(loanId), { action: kind });
  }, {
    onSuccess: () => {
      toast.success(t("library.desk.fineUpdated"));
      refreshLibrary();
    },
    onError: (e) => toast.error(e.message),
  });

  const rows = asList<Rec>(loans.data);
  // An empty catalogue: there is nothing to issue yet, so the desk says what comes first.
  const anyBook = useApi<Rec[]>(E.library.books, { page: 1, limit: 1 });
  const noBooks = Boolean(anyBook.data) && asList<Rec>(anyBook.data).length === 0 && num(anyBook.meta?.total) === 0;
  // Late books first: the desk says how many are late and opens them in one tap.
  const late = useApi<Rec[]>(E.library.loans, { status: "OVERDUE", page: 1, limit: 1 });
  const lateCount = num(late.meta?.total);
  const [missing, setMissing] = useState<"copy" | "reader" | null>(null);
  const [moreDue, setMoreDue] = useState(false);
  const readerRef = useRef<HTMLInputElement>(null);
  const step = (n: number, done: boolean) => (
    <span aria-hidden className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-display text-sm font-semibold ltr-nums", done ? "bg-area-clay text-area-on" : "bg-area-clay/[.14] text-area-clay")}>
      {done ? <Check className="h-4 w-4" strokeWidth={3} /> : n}
    </span>
  );
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(320px,380px)_1fr] lg:items-start">
      <Panel title={t("library.desk.issueTitle")} className="lg:sticky lg:top-24">
        {noBooks ? (
          <EmptyState compact area="clay" title={t("setup.libraryNoBooksTitle")} description={t("setup.libraryNoBooks")} action={onCatalogue ? <Button onClick={onCatalogue}>{t("setup.goCatalogue")}</Button> : undefined} />
        ) : (
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            // The button is always enabled: it points at the box that is still empty.
            if (!copyCode.trim()) {
              setMissing("copy");
              copyRef.current?.focus();
              return;
            }
            if (!borrowerCode.trim()) {
              setMissing("reader");
              readerRef.current?.focus();
              return;
            }
            setMissing(null);
            void issue.run();
          }}
        >
          <div className="flex gap-3">
            {step(1, !!copyCode.trim())}
            <div className="min-w-0 flex-1">
              <Field label={t("library.desk.copyCode")} hint={t("library.desk.copyHint")} error={missing === "copy" ? t("library.desk.needCopy") : undefined}>
                <Input ref={copyRef} value={copyCode} onChange={(e) => setCopyCode(e.target.value)} autoComplete="off" required className="h-12 text-base" dir="ltr" />
              </Field>
            </div>
          </div>
          <div className="flex gap-3">
            {step(2, !!borrowerCode.trim())}
            <div className="min-w-0 flex-1">
              <Field label={t("library.desk.borrower")} hint={t("library.desk.borrowerHint", { a: `STD-${schoolCode}-0123`, b: `TCH-${schoolCode}-0045` })} error={missing === "reader" ? t("library.desk.needReader") : undefined}>
                <Input ref={readerRef} value={borrowerCode} onChange={(e) => setBorrowerCode(e.target.value)} autoComplete="off" className="h-12 text-base uppercase" dir="ltr" required />
              </Field>
            </div>
          </div>
          {moreDue || dueDate ? (
            <Field label={t("library.desk.dueDate")} hint={t("library.desk.dueDefault")} optional>
              <DateField value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
          ) : (
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
              <Clock className="h-4 w-4" aria-hidden /> {t("library.desk.usualPeriod")}
              <button type="button" className="font-semibold text-primary underline-offset-4 hover:underline" onClick={() => setMoreDue(true)}>
                {t("library.desk.changeDue")}
              </button>
            </p>
          )}
          <FormError message={issue.error?.message} />
          <Button type="submit" size="lg" loading={issue.pending} className="w-full">
            <BookPlus /> {t("library.desk.issue")}
          </Button>
        </form>
        )}
      </Panel>

      <div className="min-w-0 space-y-4">
      {lateCount > 0 && !(status === "OVERDUE" && !fineFilter) && (
        <button
          type="button"
          onClick={() => {
            setFineFilter(false);
            setStatus("OVERDUE");
            setPage(1);
          }}
          className="flex w-full items-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/[.07] p-3.5 text-start transition hover:bg-destructive/[.11] active:scale-[0.995]"
        >
          <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-destructive/[.14] text-[hsl(var(--destructive-ink))]">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-[hsl(var(--destructive-ink))]">{t("library.desk.lateBanner", { n: f.number(lateCount) })}</span>
            <span className="block text-sm text-muted-foreground">{t("library.desk.lateBannerHint")}</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
        </button>
      )}
      <Panel
        title={t("library.desk.loans")}
        bodyClassName="p-0"
        action={
          <Tabs
            label={t("library.desk.loans")}
            value={fineFilter ? "FINES" : status}
            onChange={(v) => {
              setPage(1);
              if (v === "FINES") setFineFilter(true);
              else {
                setFineFilter(false);
                setStatus(v as typeof status);
              }
            }}
            items={[
              { value: "ACTIVE", label: t("library.loanStatus.ACTIVE") },
              { value: "OVERDUE", label: t("library.loanStatus.OVERDUE"), count: lateCount || undefined },
              { value: "FINES", label: t("library.fineStatus.UNPAID") },
              { value: "RETURNED", label: t("library.loanStatus.RETURNED") },
              { value: "LOST", label: t("library.loanStatus.LOST") },
            ]}
          />
        }
      >
        <div className="border-b p-4">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t("library.desk.searchLoans")} />
        </div>
        {loans.error && !loans.data ? (
          <ErrorState error={loans.error} onRetry={() => void loans.reload()} />
        ) : loans.initialLoading ? (
          <div className="p-4">
            <ListSkeleton rows={4} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState compact area="clay" title={status === "OVERDUE" && !fineFilter ? t("library.desk.noLate") : t("library.desk.noLoans")} />
        ) : (
          <ul className="divide-y">
            {rows.map((l) => (
              <LoanRow
                key={String(l.id)}
                loan={l}
                showReader
                actions={
                  <>
                    {l.status === "ACTIVE" && (
                      <>
                        <Button size="sm" onClick={() => setReturning(l)}>
                          <Undo2 /> {t("library.desk.return")}
                        </Button>
                        {!l.isOverdue && (
                          <Button size="sm" variant="outline" onClick={() => void act.run("renew", String(l.id))}>
                            <RotateCcw /> {t("library.desk.renew")}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            if (await confirm({ title: t("library.desk.lost"), body: t("library.desk.lostBody"), danger: true })) void act.run("lost", String(l.id));
                          }}
                        >
                          <AlertTriangle /> {t("library.desk.lost")}
                        </Button>
                      </>
                    )}
                    {l.fineStatus === "UNPAID" && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => void act.run("PAY", String(l.id))}>
                          {t("library.desk.pay")}
                        </Button>
                        {canAdminister && (
                          <Button size="sm" variant="ghost" onClick={() => void act.run("WAIVE", String(l.id))}>
                            {t("library.desk.waive")}
                          </Button>
                        )}
                        {canAdminister && l.borrower?.role === "STUDENT" && (
                          <Button size="sm" variant="ghost" onClick={() => void act.run("CHARGE_TO_FEE", String(l.id))}>
                            {t("library.desk.toFee")}
                          </Button>
                        )}
                      </>
                    )}
                  </>
                }
              />
            ))}
          </ul>
        )}
        {loans.meta && loans.meta.totalPages > 1 && (
          <div className="border-t p-3">
            <Pagination page={page} totalPages={loans.meta.totalPages} total={loans.meta.total} onPage={setPage} />
          </div>
        )}
      </Panel>
      </div>
      {returning && <ReturnModal loan={returning} onClose={() => setReturning(null)} />}
      {dialog}
    </div>
  );
}

function ReturnModal({ loan, onClose }: { loan: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [condition, setCondition] = useState<"GOOD" | "DAMAGED">("GOOD");
  const [remarks, setRemarks] = useState("");
  const m = useMutation(() => api.post<Rec>(E.library.loanReturn(String(loan.id)), { condition, remarks: remarks || undefined }), {
    onSuccess: (r) => {
      const fine = num(r.data?.fineAmount);
      toast.success(t("library.desk.returned"), fine > 0 ? t("library.desk.returnedFine", { days: f.number(num(r.data?.lateDays)), amount: f.money(fine) }) : undefined);
      refreshLibrary();
      onClose();
    },
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("library.desk.returnTitle")}
      description={`${loan.book?.title ?? ""} · ${loan.borrower?.name ?? ""}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void m.run()} loading={m.pending}>
            {t("library.desk.return")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {loan.isOverdue && (
          <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            {t("library.desk.daysLate", { n: f.number(num(loan.overdueDays)) })} · {t("library.stats.accruing")}: {f.money(num(loan.accruingFine))}
          </p>
        )}
        <Field label={t("library.desk.condition")}>
          <div role="radiogroup" className="grid grid-cols-2 gap-2">
            {(["GOOD", "DAMAGED"] as const).map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={condition === c}
                onClick={() => setCondition(c)}
                className={cn(
                  "flex min-h-12 items-center justify-center gap-2 rounded-2xl border px-3 text-sm font-semibold transition active:scale-[0.98]",
                  condition === c ? (c === "GOOD" ? "border-success/50 bg-success/10 text-[hsl(var(--success-ink))]" : "border-warning/60 bg-warning/15 text-[hsl(var(--warning-ink))]") : "bg-card hover:bg-muted"
                )}
              >
                {condition === c && <Check className="h-4 w-4" aria-hidden />}
                {c === "GOOD" ? t("library.desk.good") : t("library.desk.damagedOpt")}
              </button>
            ))}
          </div>
        </Field>
        <Field label={t("common.remarks")} optional>
          <Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={500} rows={2} />
        </Field>
        <FormError message={m.error?.message} />
      </div>
    </Modal>
  );
}

// ═════════ Catalogue (manage) ═════════

export function LibraryCatalogueManager() {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={() => setImporting(true)}>
          <FileSpreadsheet /> {t("library.book.import")}
        </Button>
        <Button onClick={() => setAdding(true)}>
          <Plus /> {t("library.book.add")}
        </Button>
      </div>
      <CatalogueBrowser manage onOpenBook={(b) => setOpenId(String(b.id))} />
      {adding && <BookForm onClose={() => setAdding(false)} />}
      {importing && <ImportModal onClose={() => setImporting(false)} />}
      {openId && <BookDetail id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function BookForm({ book, onClose }: { book?: Rec; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [v, setV] = useState<Record<string, string>>({
    title: book?.title ?? "",
    author: book?.author ?? "",
    isbn: book?.isbn ?? "",
    category: book?.category ?? "",
    language: book?.language ?? "English",
    publisher: book?.publisher ?? "",
    publishYear: book?.publishYear ? String(book.publishYear) : "",
    shelfLocation: book?.shelfLocation ?? "",
    coverImageUrl: book?.coverImageUrl ?? "",
    description: book?.description ?? "",
    copies: "1",
    copyPrice: "",
  });
  const set = (k: string) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value }));
  const body = () => {
    const out: Rec = {
      title: v.title.trim(),
      author: v.author.trim() || null,
      isbn: v.isbn.trim() || null,
      category: v.category.trim() || null,
      language: v.language.trim() || "English",
      publisher: v.publisher.trim() || null,
      publishYear: v.publishYear ? Number(v.publishYear) : null,
      shelfLocation: v.shelfLocation.trim() || null,
      coverImageUrl: v.coverImageUrl.trim() || null,
      description: v.description.trim() || null,
    };
    if (!book) {
      out.copies = Number(v.copies) || 0;
      if (v.copyPrice) out.copyPrice = Number(v.copyPrice);
    }
    return out;
  };
  const m = useMutation(() => (book ? api.put(E.library.book(String(book.id)), body()) : api.post(E.library.books, body())), {
    onSuccess: () => {
      toast.success(t("common.savedOk"));
      refreshLibrary();
      onClose();
    },
  });
  const fe = m.fieldErrors;
  return (
    <Modal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={book ? t("library.book.edit") : t("library.book.add")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void m.run()} loading={m.pending} disabled={!v.title.trim()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t("library.book.title")} error={fe.title}>
          <Input value={v.title} onChange={set("title")} dir="auto" maxLength={300} />
        </Field>
        <FormGrid>
          <Field label={t("library.book.author")} optional error={fe.author}>
            <Input value={v.author} onChange={set("author")} dir="auto" />
          </Field>
          <Field label={t("library.book.isbn")} optional error={fe.isbn}>
            <Input value={v.isbn} onChange={set("isbn")} dir="ltr" inputMode="numeric" />
          </Field>
          <Field label={t("library.book.category")} optional>
            <Input value={v.category} onChange={set("category")} dir="auto" />
          </Field>
          <Field label={t("library.book.language")}>
            <Select value={v.language} onChange={set("language")} options={["English", "Urdu", "Arabic", "Punjabi", "Sindhi", "Pashto", "Other"].map((x) => ({ value: x, label: x }))} />
          </Field>
          <Field label={t("library.book.publisher")} optional>
            <Input value={v.publisher} onChange={set("publisher")} dir="auto" />
          </Field>
          <Field label={t("library.book.year")} optional error={fe.publishYear}>
            <Input type="number" value={v.publishYear} onChange={set("publishYear")} min={1000} max={2100} />
          </Field>
          <Field label={t("library.book.shelf")} optional>
            <Input value={v.shelfLocation} onChange={set("shelfLocation")} />
          </Field>
          <Field label={t("library.book.cover")} optional error={fe.coverImageUrl}>
            <Input type="url" value={v.coverImageUrl} onChange={set("coverImageUrl")} dir="ltr" placeholder="https://" />
          </Field>
          {!book && (
            <>
              <Field label={t("library.book.copyCount")}>
                <Input type="number" min={0} max={500} value={v.copies} onChange={set("copies")} />
              </Field>
              <Field label={t("library.book.price")} optional>
                <Input type="number" min={0} value={v.copyPrice} onChange={set("copyPrice")} />
              </Field>
            </>
          )}
        </FormGrid>
        <Field label={t("library.book.description")} optional>
          <Textarea value={v.description} onChange={set("description")} rows={3} dir="auto" />
        </Field>
        <FormError message={m.error && !Object.keys(fe).length ? m.error.message : undefined} />
      </div>
    </Modal>
  );
}

function BookDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const q = useApi<Rec>(E.library.book(id));
  const [editing, setEditing] = useState(false);
  const [count, setCount] = useState("1");
  const b = q.data;
  const add = useMutation(() => {
    const n = Number(count);
    // 0, empty or a fraction used to add one copy silently.
    if (!Number.isInteger(n) || n < 1 || n > 500) return Promise.reject(new Error(t("library.book.copyCountInvalid")));
    return api.post(E.library.bookCopies(id), { count: n });
  }, { onSuccess: () => { toast.success(t("common.savedOk")); refreshLibrary(); void q.reload(); }, onError: (e) => toast.error(e.message) });
  const copyAct = useMutation((cid: string, status: string) => (status === "WITHDRAWN" ? api.delete(E.library.copy(cid)) : api.put(E.library.copy(cid), { status })), { onSuccess: () => { refreshLibrary(); void q.reload(); }, onError: (e) => toast.error(e.message) });
  const remove = useMutation(() => api.delete(E.library.book(id)), { onSuccess: () => { toast.success(t("common.deletedOk")); refreshLibrary(); onClose(); }, onError: (e) => toast.error(e.message) });
  if (editing && b) return <BookForm book={b} onClose={() => { setEditing(false); void q.reload(); }} />;
  return (
    <Modal open size="lg" onOpenChange={(o) => !o && onClose()} title={b ? <span dir="auto">{String(b.title)}</span> : t("common.loading")} description={b ? [b.author, b.publisher, b.publishYear].filter(Boolean).join(" · ") : undefined}>
      {q.error && !b ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : !b ? (
        <ListSkeleton rows={3} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              {t("common.edit")}
            </Button>
            <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: t("library.book.remove"), danger: true })) void remove.run(); }}>
              <Trash2 /> {t("library.book.remove")}
            </Button>
          </div>
          <div className="flex items-end gap-2">
            <Field label={t("library.book.copyCount")} className="w-32">
              <Input type="number" min={1} max={500} value={count} onChange={(e) => setCount(e.target.value)} />
            </Field>
            <Button size="sm" onClick={() => void add.run()} loading={add.pending}>
              <Plus /> {t("library.book.addCopies")}
            </Button>
          </div>
          <ul className="divide-y rounded-lg border">
            {asList<Rec>(b.copies).map((c) => (
              <li key={String(c.id)} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <span className="font-mono ltr-nums">{String(c.accessionNumber)}</span>
                {c.barcode && <span className="text-xs text-muted-foreground">({String(c.barcode)})</span>}
                {c.price != null && <span className="text-xs text-muted-foreground">{f.money(c.price)}</span>}
                <Badge tone={copyTone(c.status)}>{tx(`library.copyStatus.${c.status}`)}</Badge>
                <span className="flex-1" />
                {(c.status === "DAMAGED" || c.status === "LOST") && (
                  <Button size="sm" variant="ghost" onClick={() => void copyAct.run(String(c.id), "AVAILABLE")}>
                    {t("library.copyStatus.AVAILABLE")}
                  </Button>
                )}
                {c.status === "AVAILABLE" && (
                  <Button size="sm" variant="ghost" onClick={() => void copyAct.run(String(c.id), "DAMAGED")}>
                    {t("library.copyStatus.DAMAGED")}
                  </Button>
                )}
                {c.status !== "ON_LOAN" && (
                  <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: t("library.copyStatus.WITHDRAWN"), danger: true })) void copyAct.run(String(c.id), "WITHDRAWN"); }} aria-label={t("library.copyStatus.WITHDRAWN")}>
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {dialog}
    </Modal>
  );
}

function ImportModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const m = useMutation(() => {
    const fd = new FormData();
    if (file) fd.append("file", file);
    return api.post<Rec>(E.library.import, fd, { timeoutMs: 120_000 });
  }, {
    onSuccess: (r) => {
      toast.success(t("library.book.imported", { books: f.number(num(r.data?.booksCreated)), copies: f.number(num(r.data?.copiesAdded)) }));
      refreshLibrary();
    },
  });
  const [result, setResult] = useState<Rec | null>(null);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("library.book.import")}
      description={t("library.book.importHint")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button
            loading={m.pending}
            disabled={!file}
            onClick={async () => {
              const r = await m.run();
              if (r) setResult((r.data ?? null) as Rec | null);
            }}
          >
            <FileSpreadsheet /> {t("common.upload")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Button variant="link" className="px-0" onClick={() => void downloadFile(E.library.importTemplate, "library-catalogue-template.csv")}>
          <Download /> {t("library.book.template")}
        </Button>
        <Field label={t("library.book.chooseFile")}>
          <Input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <FormError message={m.error?.message} />
        {result && (
          <div className="rounded-lg border bg-muted/30 p-3 text-sm">
            <p className="font-medium">{t("library.book.imported", { books: f.number(num(result.booksCreated)), copies: f.number(num(result.copiesAdded)) })}</p>
            {num(result.failed) > 0 && (
              <>
                <p className="mt-1 text-destructive">{t("library.book.importErrors", { n: f.number(num(result.failed)) })}</p>
                <ul className="mt-1 max-h-40 list-inside list-disc overflow-y-auto text-xs text-muted-foreground">
                  {asList<Rec>(result.errors).map((e, i) => (
                    <li key={i}>
                      {t("library.book.row", { n: f.number(num(e.row)) })}: {String(e.message)}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ═════════ Reservations (all) ═════════

export function LibraryHoldsManager() {
  const { t } = useI18n();
  const toast = useToast();
  const [status, setStatus] = useState<"WAITING" | "READY">("READY");
  const q = useApi<Rec[]>(E.library.holds, { status, limit: 100 });
  const cancel = useMutation((id: string) => api.delete(E.library.hold(id)), { onSuccess: () => { refreshLibrary(); }, onError: (e) => toast.error(e.message) });
  const rows = asList<Rec>(q.data);
  return (
    <Panel
      title={t("library.tabs.holds")}
      bodyClassName="p-0"
      action={<Tabs label={t("library.tabs.holds")} value={status} onChange={setStatus} items={[{ value: "READY", label: t("library.holdStatus.READY") }, { value: "WAITING", label: t("library.holdStatus.WAITING") }]} />}
    >
      {q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.reload()} />
      ) : q.initialLoading ? (
        <div className="p-4">
          <ListSkeleton rows={3} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState compact title={t("library.holds.none")} />
      ) : (
        <ul className="divide-y">
          {rows.map((h) => (
            <HoldRow key={String(h.id)} hold={h} showReader onCancel={() => void cancel.run(String(h.id))} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ═════════ Reports ═════════

export function LibraryReports({ canAdminister }: { canAdminister: boolean }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const sum = useApi<Rec>(E.library.reportSummary);
  const top = useApi<Rec[]>(E.library.reportMostBorrowed, { limit: 10 });
  const inv = useApi<Rec>(E.library.reportInventory);
  const ld = useApi<Rec[]>(E.library.reportLostDamaged);
  const s = sum.data ?? {};
  const remind = useMutation(() => api.post<Rec>(E.library.runReminders), {
    onSuccess: (r) => toast.success(t("library.reports.reminded", { soon: f.number(num(r.data?.dueSoon)), late: f.number(num(r.data?.overdue)) })),
    onError: (e) => toast.error(e.message),
  });
  const loading = sum.initialLoading;
  return (
    <div className="space-y-6">
      {sum.error && !sum.data && <ErrorState error={sum.error} onRetry={() => void sum.reload()} className="surface" />}
      <StatGrid cols={4}>
        <StatCard loading={loading} icon={<BookOpen />} label={t("library.stats.titles")} value={f.number(num(s.titles))} hint={`${t("library.stats.copies")}: ${f.number(num(s.copies))}`} />
        <StatCard loading={loading} tone="blue" icon={<LibraryIcon />} label={t("library.stats.onLoan")} value={f.number(num(s.onLoan))} hint={`${t("library.stats.issued30")}: ${f.number(num(s.issued30Days ?? s.issuedLast30Days))}`} />
        <StatCard loading={loading} tone="rose" icon={<Clock />} label={t("library.stats.overdue")} value={f.number(num(s.overdue))} hint={`${t("library.stats.holds")}: ${f.number(num(s.activeHolds))}`} />
        <StatCard loading={loading} tone="amber" icon={<BarChart3 />} label={t("library.stats.unpaidFines")} value={f.money(num(s.unpaidFines))} hint={`${t("library.stats.collected")}: ${f.money(num(s.finesCollected))}${num(s.finesAddedToFees) > 0 ? ` · ${t("library.stats.addedToFees")}: ${f.money(num(s.finesAddedToFees))}` : ""}`} />
      </StatGrid>
      {canAdminister && (
        <div className="flex justify-end">
          <Button variant="outline" loading={remind.pending} onClick={() => void remind.run()}>
            {t("library.reports.remind")}
          </Button>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title={t("library.reports.mostBorrowed")} bodyClassName="p-0">
          {asList<Rec>(top.data).length === 0 ? (
            <EmptyState compact />
          ) : (
            <ol className="divide-y">
              {asList<Rec>(top.data).map((r) => (
                <li key={String(r.book?.id ?? r.rank)} className="flex items-center gap-3 px-5 py-3 text-sm">
                  <span className="w-6 text-muted-foreground ltr-nums">{f.number(num(r.rank))}</span>
                  <span className="min-w-0 flex-1 truncate font-medium" dir="auto">
                    {String(r.book?.title ?? "")}
                  </span>
                  <Badge tone="primary">{t("library.reports.times", { n: f.number(num(r.loans)) })}</Badge>
                </li>
              ))}
            </ol>
          )}
        </Panel>
        <Panel title={t("library.reports.inventory")}>
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-2">
              {Object.entries((inv.data?.byStatus ?? {}) as Record<string, number>).map(([k, n]) => (
                <Badge key={k} tone={copyTone(k)}>
                  {tx(`library.copyStatus.${k}`)}: {f.number(n)}
                </Badge>
              ))}
            </div>
            {(["byCategory", "byLanguage"] as const).map((key) => (
              <div key={key}>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(key === "byCategory" ? "library.reports.byCategory" : "library.reports.byLanguage")}</p>
                <ul className="space-y-1">
                  {asList<Rec>(inv.data?.[key]).slice(0, 8).map((r) => (
                    <li key={String(r.name)} className="flex justify-between gap-2">
                      <span dir="auto">{String(r.name)}</span>
                      <span className="text-muted-foreground ltr-nums">
                        {f.number(num(r.titles))} · {f.number(num(r.available))}/{f.number(num(r.copies))}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <Panel title={t("library.reports.lostDamaged")} bodyClassName="p-0">
        {asList<Rec>(ld.data).length === 0 ? (
          <EmptyState compact />
        ) : (
          <ul className="divide-y">
            {asList<Rec>(ld.data).map((c) => (
              <li key={String(c.id)} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <span className="min-w-0 flex-1 font-medium" dir="auto">
                  {String(c.book?.title ?? "")} <span className="font-mono text-xs text-muted-foreground">{String(c.accessionNumber)}</span>
                </span>
                {c.lastLoan?.borrower && <span className="text-xs text-muted-foreground">{c.lastLoan.borrower.name}</span>}
                <Badge tone={copyTone(c.status)}>{tx(`library.copyStatus.${c.status}`)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

// ═════════ Rules + librarians (principal / administration) ═════════

const NUM_FIELDS = [
  ["loanDaysStudent", "library.settings.loanDays", "library.settings.students"],
  ["loanDaysTeacher", "library.settings.loanDays", "library.settings.teachers"],
  ["loanDaysStaff", "library.settings.loanDays", "library.settings.staff"],
  ["maxLoansStudent", "library.settings.maxLoans", "library.settings.students"],
  ["maxLoansTeacher", "library.settings.maxLoans", "library.settings.teachers"],
  ["maxLoansStaff", "library.settings.maxLoans", "library.settings.staff"],
  ["maxRenewals", "library.settings.maxRenewals", ""],
  ["finePerDay", "library.settings.finePerDay", ""],
  ["maxFinePerLoan", "library.settings.maxFine", ""],
  ["graceDays", "library.settings.graceDays", ""],
  ["lostBookCharge", "library.settings.lostCharge", ""],
  ["holdPickupDays", "library.settings.holdDays", ""],
  ["reminderDaysBefore", "library.settings.reminderDays", ""],
] as const;

export function LibrarySettingsPanel() {
  const { t, tx } = useI18n();
  const toast = useToast();
  const q = useApi<Rec>(E.library.settings);
  const [draft, setDraft] = useState<Record<string, string | boolean> | null>(null);
  const v = draft ?? Object.fromEntries([...NUM_FIELDS.map(([k]) => [k, q.data?.[k] == null ? "" : String(q.data[k])]), ["chargeFinesToFee", !!q.data?.chargeFinesToFee]]);
  const save = useMutation(() => {
    const body: Rec = { chargeFinesToFee: !!v.chargeFinesToFee };
    for (const [k] of NUM_FIELDS) body[k] = v[k] === "" ? (k === "maxFinePerLoan" ? null : undefined) : Number(v[k]);
    return api.put(E.library.settings, body);
  }, { onSuccess: () => { toast.success(t("library.settings.saved")); setDraft(null); void q.reload(); } });
  const set = (k: string, val: string | boolean) => setDraft({ ...v, [k]: val });
  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} className="surface" />;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <Panel title={t("library.tabs.settings")}>
        {q.initialLoading ? (
          <ListSkeleton rows={4} />
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
            <FormGrid cols={3}>
              {NUM_FIELDS.map(([k, label, who]) => (
                <Field key={k} label={who ? `${tx(label)} · ${tx(who)}` : tx(label)} optional={k === "maxFinePerLoan"} error={save.fieldErrors[k]}>
                  <Input type="number" min={0} value={String(v[k] ?? "")} onChange={(e) => set(k, e.target.value)} />
                </Field>
              ))}
            </FormGrid>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={!!v.chargeFinesToFee} onCheckedChange={(c) => set("chargeFinesToFee", c)} aria-label={t("library.settings.toFee")} />
              {t("library.settings.toFee")}
            </label>
            <FormError message={save.error && !Object.keys(save.fieldErrors).length ? save.error.message : undefined} />
            <Button type="submit" loading={save.pending} disabled={!draft}>
              {t("common.saveChanges")}
            </Button>
          </form>
        )}
      </Panel>
      <DutyHolders path={E.library.librarians} itemPath={E.library.librarian} title={t("library.settings.librarians")} hint={t("library.settings.librariansHint")} empty={t("library.settings.noLibrarians")} addLabel={t("library.settings.addLibrarian")} />
    </div>
  );
}

/** List / add / remove staff given a duty (librarian, canteen manager). */
export function DutyHolders({ path, itemPath, title, hint, empty, addLabel }: { path: string; itemPath: (id: string) => string; title: string; hint: string; empty: string; addLabel: string }) {
  const { t, tx } = useI18n();
  const toast = useToast();
  const q = useApi<Rec[]>(path);
  const [code, setCode] = useState("");
  const add = useMutation(() => api.post(path, { uniqueId: code.trim().toUpperCase() }), { onSuccess: () => { setCode(""); toast.success(t("common.savedOk")); void q.reload(); } });
  const remove = useMutation((uid: string) => api.delete(itemPath(uid)), { onSuccess: () => void q.reload(), onError: (e) => toast.error(e.message) });
  const rows = asList<Rec>(q.data);
  return (
    <Panel title={title} description={hint}>
      <form className="mb-4 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void add.run(); }}>
        <Field label={t("library.settings.staffId")} className="flex-1" error={add.error?.message}>
          <Input value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" className="uppercase" placeholder="TCH-…" />
        </Field>
        <Button type="submit" loading={add.pending} disabled={!code.trim()} className={add.error ? "mb-6" : undefined}>
          <UserPlus /> <span className="sr-only sm:not-sr-only">{addLabel}</span>
        </Button>
      </form>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y">
          {rows.map((r) => (
            <li key={String(r.userId)} className="flex items-center gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{String(r.name)}</span> <span className="text-xs text-muted-foreground ltr-nums">{String(r.uniqueId)}</span>
              </span>
              <Badge tone="neutral">{tx(`enums.role.${r.role}`)}</Badge>
              <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove.run(String(r.userId))}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
