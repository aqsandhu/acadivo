"use client";
/** Library building blocks shared by the staff desk, the reader view and the parent view. */
import { useState } from "react";
import { BookOpen, BookmarkPlus, Clock, Library as LibraryIcon, RotateCcw, Search, X } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, num } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

export const copyTone = (s?: string): Tone => (s === "AVAILABLE" ? "success" : s === "ON_LOAN" ? "info" : s === "ON_HOLD" ? "warning" : s === "LOST" || s === "DAMAGED" ? "danger" : "neutral");
export const fineTone = (s?: string): Tone => (s === "UNPAID" ? "danger" : s === "PAID" || s === "CHARGED_TO_FEE" ? "success" : "neutral");

/** Refresh every library list after a write. */
export const refreshLibrary = () => invalidate("/library");

/** Book cover (or a calm placeholder). Only http(s) images are shown. */
export function Cover({ url, title, className }: { url?: string | null; title?: string; className?: string }) {
  const safe = typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
  return (
    <div className={cn("flex h-20 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary/10 text-primary", className)}>
      {safe ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={safe} alt={title ?? ""} loading="lazy" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        <BookOpen className="h-6 w-6" aria-hidden />
      )}
    </div>
  );
}

/** One loan row: book, reader, due date, overdue / fine state; actions come from the caller. */
export function LoanRow({ loan, showReader, actions }: { loan: Rec; showReader?: boolean; actions?: React.ReactNode }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const overdue = !!loan.isOverdue;
  const status = overdue ? "OVERDUE" : String(loan.status);
  return (
    <li className="flex flex-wrap items-start gap-3 p-4">
      <Cover url={loan.book?.coverImageUrl} title={loan.book?.title} className="h-16 w-12" />
      {/* basis-48: on a phone the buttons wrap under the text instead of squeezing it to a few pixels */}
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-semibold leading-snug" dir="auto">
          {String(loan.book?.title ?? "")}
        </p>
        <p className="text-xs text-muted-foreground">
          {loan.copy?.accessionNumber ? `${t("library.book.accession")}: ${loan.copy.accessionNumber}` : ""}
          {showReader && loan.borrower ? ` · ${loan.borrower.name} (${loan.borrower.uniqueId ?? ""})${loan.borrower.className ? ` · ${loan.borrower.className}` : ""}` : ""}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className={cn("inline-flex items-center gap-1", overdue ? "font-semibold text-destructive" : "text-muted-foreground")}>
            <Clock className="h-3.5 w-3.5" aria-hidden />
            {loan.status === "ACTIVE" ? `${t("library.desk.due")}: ${f.date(loan.dueDate)}` : loan.returnedAt ? t("library.mine.returnedOn", { date: f.date(loan.returnedAt) }) : ""}
            {overdue ? ` · ${t("library.desk.daysLate", { n: f.number(num(loan.overdueDays)) })}` : ""}
          </span>
          {num(loan.renewCount) > 0 && <span className="text-muted-foreground">{t("library.desk.renewals", { n: f.number(num(loan.renewCount)) })}</span>}
          {num(loan.accruingFine) > 0 && (
            <span className="text-destructive">
              {t("library.stats.accruing")}: <b className="ltr-nums">{f.money(num(loan.accruingFine))}</b>
            </span>
          )}
          {num(loan.fineAmount) > 0 && (
            <span>
              {t("library.desk.fine")}: <b className="ltr-nums">{f.money(num(loan.fineAmount))}</b>
            </span>
          )}
        </div>
      </div>
      <div className="flex max-w-full flex-col items-end gap-2">
        <div className="flex flex-wrap justify-end gap-1.5">
          <Badge tone={overdue ? "danger" : loan.status === "ACTIVE" ? "info" : loan.status === "LOST" ? "danger" : "success"}>{tx(`library.loanStatus.${status}`)}</Badge>
          {loan.fineStatus && loan.fineStatus !== "NONE" && <Badge tone={fineTone(loan.fineStatus)}>{tx(`library.fineStatus.${loan.fineStatus}`)}</Badge>}
        </div>
        {actions && <div className="flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
    </li>
  );
}

/** Reservation row with cancel. */
export function HoldRow({ hold, showReader, onCancel }: { hold: Rec; showReader?: boolean; onCancel?: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <Cover url={hold.book?.coverImageUrl} title={hold.book?.title} className="h-14 w-10" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold" dir="auto">
          {String(hold.book?.title ?? "")}
        </p>
        <p className="text-xs text-muted-foreground">
          {showReader && hold.reader ? `${hold.reader.name} (${hold.reader.uniqueId ?? ""}) · ` : ""}
          {hold.status === "READY" && hold.expiresAt ? t("library.holds.readyBy", { date: f.date(hold.expiresAt) }) : hold.status === "WAITING" && num(hold.position) > 0 ? t("library.holds.position", { n: f.number(num(hold.position)) }) : ""}
          {hold.copy?.accessionNumber ? ` · ${hold.copy.accessionNumber}` : ""}
        </p>
      </div>
      <Badge tone={hold.status === "READY" ? "success" : "warning"}>{tx(`library.holdStatus.${hold.status}`)}</Badge>
      {onCancel && (hold.status === "WAITING" || hold.status === "READY") && (
        <Button size="sm" variant="ghost" onClick={onCancel} aria-label={t("library.holds.cancel")}>
          <X /> <span className="hidden sm:inline">{t("library.holds.cancel")}</span>
        </Button>
      )}
    </li>
  );
}

/** A reader's (or a child's) library: totals, current books, reservations and history. */
export function ReaderSummary({ path, canRenew }: { path: string; canRenew?: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const q = useApi<Rec>(path);
  const d = q.data ?? {};
  const totals = (d.totals ?? {}) as Rec;
  const active = asList<Rec>(d.active);
  const history = asList<Rec>(d.history);
  const holds = asList<Rec>(d.holds);
  const renew = useMutation((id: string) => api.post(E.library.loanRenew(id)), {
    onSuccess: () => {
      toast.success(t("library.desk.renewed"));
      refreshLibrary();
    },
    onError: (e) => toast.error(e.message),
  });
  const cancel = useMutation((id: string) => api.delete(E.library.hold(id)), { onSuccess: refreshLibrary, onError: (e) => toast.error(e.message) });

  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} className="surface" />;
  const loading = q.initialLoading;
  return (
    <div className="space-y-6">
      <StatGrid cols={4}>
        <StatCard loading={loading} icon={<BookOpen />} label={t("library.stats.onLoan")} value={`${f.number(num(totals.onLoan))} / ${f.number(num(totals.limit))}`} hint={t("library.stats.limit")} />
        <StatCard loading={loading} tone="rose" icon={<Clock />} label={t("library.stats.overdue")} value={f.number(num(totals.overdue))} />
        <StatCard loading={loading} tone="amber" icon={<LibraryIcon />} label={t("library.stats.accruing")} value={f.money(num(totals.accruingFines))} />
        <StatCard loading={loading} tone="violet" icon={<LibraryIcon />} label={t("library.stats.unpaidFines")} value={f.money(num(totals.unpaidFines))} />
      </StatGrid>
      <Panel title={t("library.mine.current")} bodyClassName="p-0">
        {loading ? (
          <div className="p-4">
            <ListSkeleton rows={3} />
          </div>
        ) : active.length === 0 ? (
          <EmptyState compact icon={<BookOpen className="h-7 w-7" />} title={t("library.mine.noCurrent")} />
        ) : (
          <ul className="divide-y">
            {active.map((l) => (
              <LoanRow
                key={String(l.id)}
                loan={l}
                actions={
                  canRenew && !l.isOverdue ? (
                    <Button size="sm" variant="outline" loading={renew.pending} onClick={() => void renew.run(String(l.id))}>
                      <RotateCcw /> {t("library.desk.renew")}
                    </Button>
                  ) : undefined
                }
              />
            ))}
          </ul>
        )}
      </Panel>
      {holds.length > 0 && (
        <Panel title={t("library.tabs.holds")} bodyClassName="p-0">
          <ul className="divide-y">
            {holds.map((h) => (
              <HoldRow key={String(h.id)} hold={h} onCancel={() => void cancel.run(String(h.id))} />
            ))}
          </ul>
        </Panel>
      )}
      <Panel title={t("library.mine.history")} bodyClassName="p-0">
        {history.length === 0 ? (
          <EmptyState compact title={t("library.mine.noHistory")} />
        ) : (
          <ul className="divide-y">
            {history.map((l) => (
              <LoanRow key={String(l.id)} loan={l} />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

/** Search the catalogue. Readers can reserve; the librarian gets `manage` actions per book. */
export function CatalogueBrowser({ reserveFor, manage, onOpenBook }: { reserveFor?: { studentId?: string; name?: string } | "self"; manage?: boolean; onOpenBook?: (book: Rec) => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const [qText, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [language, setLanguage] = useState("");
  const [availableOnly, setAvailableOnly] = useState(false);
  const [page, setPage] = useState(1);
  const cats = useApi<Rec>(E.library.categories);
  const query = { q: qText || undefined, category: category || undefined, language: language || undefined, available: availableOnly ? "true" : undefined, page, limit: 20 };
  const list = useApi<Rec[]>(E.library.books, query);
  const books = asList<Rec>(list.data);
  // The reader's own loans and holds: no "Reserve" on a book they already have or have reserved.
  const readerPath = reserveFor ? (reserveFor === "self" ? E.library.me : reserveFor.studentId ? E.library.student(reserveFor.studentId) : null) : null;
  const reader = useApi<Rec>(readerPath);
  const onLoanIds = new Set(asList<Rec>(reader.data?.active).map((l) => String((l.book as Rec | undefined)?.id ?? "")));
  const heldIds = new Set(asList<Rec>(reader.data?.holds).filter((h) => h.status === "WAITING" || h.status === "READY").map((h) => String(h.bookId)));
  const [reservingId, setReservingId] = useState<string | null>(null);
  const reserve = useMutation(
    (bookId: string) => {
      setReservingId(bookId);
      return api.post<Rec>(E.library.holds, { bookId, ...(reserveFor && reserveFor !== "self" && reserveFor.studentId ? { studentId: reserveFor.studentId } : {}) }).finally(() => setReservingId(null));
    },
    {
      onSuccess: () => {
        toast.success(t("library.book.reserved"));
        refreshLibrary();
      },
      onError: (e) => toast.error(e.message),
    }
  );
  const opt = (rows: unknown) => asList<Rec>(rows).map((r) => ({ value: String(r.name), label: `${r.name} (${f.number(num(r.count))})` }));
  return (
    <div className="space-y-4">
      <div className="surface flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <SearchInput value={qText} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t("library.book.search")} className="flex-1" />
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Select aria-label={t("library.book.category")} value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} options={opt(cats.data?.categories)} placeholder={t("library.book.category")} />
          <Select aria-label={t("library.book.language")} value={language} onChange={(e) => { setLanguage(e.target.value); setPage(1); }} options={opt(cats.data?.languages)} placeholder={t("library.book.language")} />
        </div>
        <Button variant={availableOnly ? "default" : "outline"} size="sm" onClick={() => { setAvailableOnly((v) => !v); setPage(1); }} aria-pressed={availableOnly}>
          <Search /> {t("library.book.availableOnly")}
        </Button>
      </div>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={() => void list.reload()} className="surface" />
      ) : list.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={5} />
        </div>
      ) : books.length === 0 ? (
        <div className="surface">
          <EmptyState icon={<BookOpen className="h-7 w-7" />} title={t("library.book.empty")} description={manage ? t("library.book.emptyHint") : undefined} />
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {books.map((b) => {
            const available = num(b.available);
            return (
              <li key={String(b.id)} className="surface flex gap-3 p-4">
                <Cover url={b.coverImageUrl} title={b.title} />
                <div className="min-w-0 flex-1">
                  <button type="button" className="text-start font-semibold leading-snug hover:underline disabled:no-underline" onClick={() => onOpenBook?.(b)} disabled={!onOpenBook} dir="auto">
                    {String(b.title)}
                  </button>
                  <p className="truncate text-sm text-muted-foreground" dir="auto">
                    {[b.author, b.publishYear].filter(Boolean).join(" · ")}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {b.category && <Badge tone="outline">{String(b.category)}</Badge>}
                    <Badge tone="neutral">{String(b.language ?? "")}</Badge>
                    <Badge tone={available > 0 ? "success" : "warning"}>{available > 0 ? t("library.book.available", { n: f.number(available), total: f.number(num(b.total)) }) : t("library.book.none")}</Badge>
                    {num(b.waitingHolds) > 0 && <Badge tone="warning">{t("library.book.waiting", { n: f.number(num(b.waitingHolds)) })}</Badge>}
                  </div>
                  {b.shelfLocation && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t("library.book.shelf")}: {String(b.shelfLocation)}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end justify-between gap-2">
                  {reserveFor && num(b.total) > 0 &&
                    (onLoanIds.has(String(b.id)) ? (
                      <Badge tone="success">{reserveFor !== "self" && reserveFor.name ? t("library.book.childHasIt", { name: String(reserveFor.name).split(" ")[0] ?? "" }) : t("library.book.haveIt")}</Badge>
                    ) : heldIds.has(String(b.id)) ? (
                      <Badge tone="info">{t("library.book.alreadyReserved")}</Badge>
                    ) : (
                      <Button size="sm" variant="outline" loading={reservingId === String(b.id)} disabled={reserve.pending && reservingId !== String(b.id)} onClick={() => void reserve.run(String(b.id))} title={reserveFor !== "self" && reserveFor.name ? t("library.holds.forChild", { name: reserveFor.name }) : undefined}>
                        <BookmarkPlus /> {t("library.book.reserve")}
                      </Button>
                    ))}
                  {manage && onOpenBook && (
                    <Button size="sm" variant="ghost" onClick={() => onOpenBook(b)}>
                      {tx("common.details")}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {list.meta && list.meta.totalPages > 1 && <Pagination page={page} totalPages={list.meta.totalPages} total={list.meta.total} onPage={setPage} />}
    </div>
  );
}
