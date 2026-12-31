"use client";
/** Library building blocks shared by the staff desk, the reader view and the parent view. */
import { useState } from "react";
import { BookOpen, BookmarkPlus, Check, Clock, RotateCcw, X } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, num } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { shown } from "@/lib/i18n/names";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { AREA, type Area } from "@/lib/areas";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { ScrollRow } from "@/components/ui/scroll-row";

export const copyTone = (s?: string): Tone => (s === "AVAILABLE" ? "success" : s === "ON_LOAN" ? "info" : s === "ON_HOLD" ? "warning" : s === "LOST" || s === "DAMAGED" ? "danger" : "neutral");
export const fineTone = (s?: string): Tone => (s === "UNPAID" ? "danger" : s === "PAID" || s === "CHARGED_TO_FEE" ? "success" : "neutral");

/** Refresh every library list after a write. */
export const refreshLibrary = () => invalidate("/library");

const COVER_AREAS: Area[] = ["clay", "pine", "indigo", "teal", "violet", "rose", "sky", "coral", "leaf", "slate"];
const hashOf = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};

/**
 * Book cover. With no picture the cover is drawn from the title: a cloth-bound book in one of the
 * area colours (the same book always gets the same colour), with a spine, two gilt rules and the
 * title, or its first letter on small covers. Only http(s) images are shown.
 */
/**
 * The drawn cover is about 66px wide inside: a word of ten letters or more ("Encyclopedia") does not
 * fit at the usual size and used to be cut in the middle ("Encycloped / ia"). Long words get smaller
 * letters instead, so the word stays whole.
 */
export function coverTitleSize(title: string): string {
  const longest = Math.max(0, ...title.split(/[\s\-–—/]+/).map((w) => Array.from(w).length));
  if (longest >= 13) return "text-[7.5px] tracking-tight";
  if (longest >= 10) return "text-[9px] tracking-tight";
  return "text-[11px]";
}

export function Cover({ url, title, className, size = "md" }: { url?: string | null; title?: string; className?: string; size?: "sm" | "md" | "lg" }) {
  const safe = typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
  const name = String(title ?? "").trim();
  const h = hashOf(name || "book");
  const area = COVER_AREAS[h % COVER_AREAS.length]!;
  const dims = size === "lg" ? "h-[132px] w-[92px] rounded-[10px]" : size === "sm" ? "h-14 w-10 rounded-md" : "h-20 w-14 rounded-lg";
  if (safe) {
    return (
      <div className={cn("shrink-0 overflow-hidden bg-muted shadow-soft ring-1 ring-border/60 dark:shadow-none", dims, className)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={safe} alt={title ?? ""} loading="lazy" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
      </div>
    );
  }
  const first = Array.from(name)[0] ?? "";
  return (
    <div
      aria-hidden
      data-testid="book-cover"
      className={cn("relative flex shrink-0 select-none flex-col overflow-hidden text-area-on shadow-soft dark:shadow-none", AREA[area].solid, dims, className)}
    >
      {/* light from the top corner, a darker spine on the binding side */}
      <span className="absolute inset-0 bg-gradient-to-br from-white/25 via-transparent to-black/20" />
      <span className="absolute inset-y-0 start-0 w-[11%] bg-black/20" />
      <span className="absolute inset-y-0 start-[11%] w-px bg-white/25" />
      {size === "lg" ? (
        <span className="relative flex h-full flex-col justify-between py-2.5 pe-2 ps-[calc(11%+8px)]">
          <span className="h-px w-full bg-white/55" />
          {/* Drawn with CSS so the title is on the page once (reading aloud, find-in-page). */}
          <span dir="auto" data-title={name} className={cn("line-clamp-4 hyphens-auto text-center font-display [overflow-wrap:anywhere] font-semibold leading-[1.35] before:content-[attr(data-title)] rtl:leading-[1.9]", coverTitleSize(name))} />
          <span className="flex flex-col items-center gap-1">
            <span className={cn("h-1.5 w-1.5 rotate-45 bg-white/70", h % 2 && "rounded-full")} />
            <span className="h-px w-full bg-white/55" />
          </span>
        </span>
      ) : (
        <span className="relative flex h-full flex-col items-center justify-center gap-1 ps-[11%]">
          <span className="h-px w-1/2 bg-white/55" />
          <span className={cn("font-display font-semibold leading-none", size === "sm" ? "text-base" : "text-xl")}>{first}</span>
          <span className="h-px w-1/2 bg-white/55" />
        </span>
      )}
    </div>
  );
}

/** Whole days from today to a date (negative when it has passed). */
export function daysUntil(v: unknown): number | null {
  const d = v ? new Date(String(v)) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  return Math.round((day(d) - day(new Date())) / 86400000);
}

/** One loan row: book, reader, due date in words, overdue / fine state; actions come from the caller. */
export function LoanRow({ loan, showReader, actions }: { loan: Rec; showReader?: boolean; actions?: React.ReactNode }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const overdue = !!loan.isOverdue;
  const status = overdue ? "OVERDUE" : String(loan.status);
  const left = loan.status === "ACTIVE" ? daysUntil(loan.dueDate) : null;
  const soon = !overdue && left !== null && left <= 2;
  const dueWords =
    left === null
      ? ""
      : overdue
        ? t("library.desk.daysLate", { n: f.number(num(loan.overdueDays) || Math.abs(left)) })
        : left <= 0
          ? t("library.mine.dueToday")
          : left === 1
            ? t("library.mine.dueTomorrow")
            : t("library.mine.dueIn", { n: f.number(left) });
  return (
    <li className={cn("flex flex-wrap items-start gap-3.5 p-4", overdue && "bg-destructive/[.04]")}>
      <Cover url={loan.book?.coverImageUrl} title={loan.book?.title} />
      {/* basis-48: on a phone the buttons wrap under the text instead of squeezing it to a few pixels */}
      <div className="min-w-0 flex-1 basis-48">
        <p className=" font-display text-[15px] font-semibold leading-snug" dir="auto">
          {String(loan.book?.title ?? "")}
        </p>
        {showReader && loan.borrower && (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm">
            <bdi className="font-medium">{String(loan.borrower.name ?? "")}</bdi>
            {loan.borrower.className ? <bdi className="text-muted-foreground">{shown.any(loan.borrower.className)}</bdi> : null}
            <span className="ltr-nums text-xs text-muted-foreground">{String(loan.borrower.uniqueId ?? "")}</span>
          </p>
        )}
        {loan.status === "ACTIVE" ? (
          <p className={cn("mt-1.5 inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm", overdue ? "font-semibold text-[hsl(var(--destructive-ink))]" : soon ? "font-semibold text-[hsl(var(--warning-ink))]" : "text-foreground/80")}>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-4 w-4" aria-hidden />
              {dueWords}
            </span>
            <span className="text-xs font-normal text-muted-foreground">
              {t("library.desk.due")}: {f.date(loan.dueDate)}
            </span>
          </p>
        ) : (
          loan.returnedAt && <p className="mt-1 text-sm text-muted-foreground">{t(loan.status === "LOST" ? "library.mine.lostOn" : "library.mine.returnedOn", { date: f.date(loan.returnedAt) })}</p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {loan.copy?.accessionNumber ? (
            <span>
              {t("library.book.accession")}: <span className="ltr-nums">{String(loan.copy.accessionNumber)}</span>
            </span>
          ) : null}
          {num(loan.renewCount) > 0 && <span>{t("library.desk.renewals", { n: f.number(num(loan.renewCount)) })}</span>}
          {num(loan.accruingFine) > 0 && (
            <span className="text-[hsl(var(--destructive-ink))]">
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
      <div className="flex max-w-full flex-col items-end gap-2 max-sm:w-full max-sm:items-stretch">
        <div className="flex flex-wrap justify-end gap-1.5 max-sm:justify-start">
          {(overdue || loan.status !== "ACTIVE") && <Badge tone={overdue ? "danger" : loan.status === "LOST" ? "danger" : "success"}>{tx(`library.loanStatus.${status}`)}</Badge>}
          {loan.fineStatus && loan.fineStatus !== "NONE" && <Badge tone={fineTone(loan.fineStatus)}>{tx(`library.fineStatus.${loan.fineStatus}`)}</Badge>}
        </div>
        {actions && <div className="flex flex-wrap justify-end gap-2 max-sm:justify-start">{actions}</div>}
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
      <Cover url={hold.book?.coverImageUrl} title={hold.book?.title} size="sm" />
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
  // The server refuses a renewal when another reader has reserved the book. Once it has said so,
  // the row says it too, instead of offering the same button again.
  const [renewingId, setRenewingId] = useState<string | null>(null);
  const [reservedLoans, setReservedLoans] = useState<Set<string>>(new Set());
  const renew = useMutation(
    (id: string) => {
      setRenewingId(id);
      return api.post(E.library.loanRenew(id));
    },
    {
      onSuccess: () => {
        toast.success(t("library.desk.renewed"));
        refreshLibrary();
      },
      onError: (e) => {
        if (e.code === "BOOK_RESERVED" && renewingId) {
          setReservedLoans((p) => new Set(p).add(renewingId));
          toast.error(t("library.mine.renewReserved"));
        } else toast.error(e.message);
      },
    }
  );
  const cancel = useMutation((id: string) => api.delete(E.library.hold(id)), { onSuccess: refreshLibrary, onError: (e) => toast.error(e.message) });

  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.reload()} className="surface" />;
  const loading = q.initialLoading;
  return (
    <div className="space-y-6">
      <section className="surface relative overflow-hidden p-4 sm:p-5" aria-label={t("library.stats.onLoan")}>
        <span aria-hidden className="absolute inset-y-0 start-0 w-1.5 bg-area-clay" />
        {loading ? (
          <ListSkeleton rows={1} />
        ) : (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 ps-2">
            <div className="flex items-center gap-3.5">
              <AreaIcon area="clay" solid size={48}>
                <BookOpen />
              </AreaIcon>
              <div>
                <p className="font-display text-lg font-semibold leading-snug">{t("library.mine.haveWords", { n: f.number(num(totals.onLoan)), limit: f.number(num(totals.limit)) })}</p>
                <p className="text-sm text-muted-foreground">
                  {num(totals.overdue) > 0 ? t("library.mine.lateWords", { n: f.number(num(totals.overdue)) }) : num(totals.onLoan) > 0 ? t("library.mine.allOnTime") : t("library.mine.canBorrow", { n: f.number(Math.max(0, num(totals.limit) - num(totals.onLoan))) })}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 sm:ms-auto">
              {num(totals.overdue) > 0 && (
                <Badge tone="danger" className="px-3 py-1 text-[13px]">
                  <Clock className="h-3.5 w-3.5" aria-hidden /> {t("library.stats.overdue")}: <b className="ltr-nums">{f.number(num(totals.overdue))}</b>
                </Badge>
              )}
              {num(totals.accruingFines) > 0 && (
                <Badge tone="warning" className="px-3 py-1 text-[13px]">
                  {t("library.stats.accruing")}: <b className="ltr-nums">{f.money(num(totals.accruingFines))}</b>
                </Badge>
              )}
              {num(totals.unpaidFines) > 0 && (
                <Badge tone="danger" className="px-3 py-1 text-[13px]">
                  {t("library.stats.unpaidFines")}: <b className="ltr-nums">{f.money(num(totals.unpaidFines))}</b>
                </Badge>
              )}
            </div>
          </div>
        )}
      </section>
      <Panel title={t("library.mine.current")} bodyClassName="p-0">
        {loading ? (
          <div className="p-4">
            <ListSkeleton rows={3} />
          </div>
        ) : active.length === 0 ? (
          <EmptyState compact area="clay" title={t("library.mine.noCurrent")} description={t("library.mine.noCurrentBody")} />
        ) : (
          <ul className="divide-y">
            {active.map((l) => (
              <LoanRow
                key={String(l.id)}
                loan={l}
                actions={
                  canRenew && !l.isOverdue ? (
                    reservedLoans.has(String(l.id)) ? (
                      // Another reader is waiting for this book: say so instead of a button that can only refuse.
                      <span className="max-w-[11rem] text-end text-[13px] font-medium text-[hsl(var(--warning-ink))]" data-testid="renew-reserved">
                        {t("library.mine.renewReserved")}
                      </span>
                    ) : (
                      <Button size="sm" variant="outline" loading={renew.pending && renewingId === String(l.id)} disabled={renew.pending} onClick={() => void renew.run(String(l.id))}>
                        <RotateCcw /> {t("library.desk.renew")}
                      </Button>
                    )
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
      {history.length > 0 && (
        <Panel title={t("library.mine.history")} bodyClassName="p-0">
          <ul className="divide-y">
            {history.map((l) => (
              <LoanRow key={String(l.id)} loan={l} />
            ))}
          </ul>
        </Panel>
      )}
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
  const opt = (rows: Rec[]) => rows.map((r) => ({ value: String(r.name), label: `${r.name} (${f.number(num(r.count))})` }));
  const categories = asList<Rec>(cats.data?.categories);
  const languages = asList<Rec>(cats.data?.languages);
  const chip = (on: boolean) =>
    cn(
      "inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm font-medium transition active:scale-[0.97]",
      on ? "border-transparent bg-area-clay text-area-on" : "bg-card hover:bg-muted"
    );
  const filtered = Boolean(qText || category || language || availableOnly);
  const clear = () => {
    setQ("");
    setCategory("");
    setLanguage("");
    setAvailableOnly(false);
    setPage(1);
  };
  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <SearchInput value={qText} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t("library.book.search")} className="sm:max-w-none [&_input]:h-12 [&_input]:text-base" />
        <ScrollRow className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          <button type="button" className={chip(availableOnly)} onClick={() => { setAvailableOnly((v) => !v); setPage(1); }} aria-pressed={availableOnly}>
            {availableOnly ? <Check className="h-4 w-4" aria-hidden /> : <BookOpen className="h-4 w-4 text-area-clay" aria-hidden />} {t("library.book.availableOnly")}
          </button>
          {categories.length > 0 && categories.length <= 8 ? (
            categories.map((c) => {
              const on = category === String(c.name);
              return (
                <button key={String(c.name)} type="button" aria-pressed={on} className={chip(on)} onClick={() => { setCategory(on ? "" : String(c.name)); setPage(1); }}>
                  <bdi>{String(c.name)}</bdi> <span className={cn("ltr-nums text-xs", on ? "opacity-80" : "text-muted-foreground")}>{f.number(num(c.count))}</span>
                </button>
              );
            })
          ) : categories.length > 8 ? (
            <div className="w-44 shrink-0">
              <Select aria-label={t("library.book.category")} value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} options={opt(categories)} placeholder={t("library.book.category")} className="h-10 rounded-full" />
            </div>
          ) : null}
          {languages.length > 1 && (
            <div className="w-40 shrink-0">
              <Select aria-label={t("library.book.language")} value={language} onChange={(e) => { setLanguage(e.target.value); setPage(1); }} options={opt(languages)} placeholder={t("library.book.language")} className="h-10 rounded-full" />
            </div>
          )}
        </ScrollRow>
      </div>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={() => void list.reload()} className="surface" />
      ) : list.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={5} />
        </div>
      ) : books.length === 0 ? (
        <div className="surface">
          <EmptyState
            area="clay"
            title={t("library.book.empty")}
            description={manage && !filtered ? t("library.book.emptyHint") : filtered ? t("library.book.emptyFiltered") : undefined}
            action={
              filtered ? (
                <Button variant="outline" onClick={clear}>
                  {t("library.book.showAll")}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {books.map((b) => {
            const available = num(b.available);
            const mineNow = reserveFor && onLoanIds.has(String(b.id));
            const held = reserveFor && heldIds.has(String(b.id));
            return (
              <li key={String(b.id)} className="surface flex gap-4 p-4">
                <Cover url={b.coverImageUrl} title={b.title} size="lg" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <button type="button" className=" font-display text-[15px] font-semibold leading-snug hover:underline disabled:no-underline" onClick={() => onOpenBook?.(b)} disabled={!onOpenBook} dir="auto">
                    {String(b.title)}
                  </button>
                  <p className="truncate text-sm text-muted-foreground" dir="auto">
                    {[b.author, b.publishYear].filter(Boolean).join(" · ")}
                  </p>
                  <p className="mt-1 truncate text-xs text-muted-foreground">
                    {[b.category, b.language].filter(Boolean).map(String).join(" · ")}
                    {b.shelfLocation ? ` · ${t("library.book.shelf")}: ${String(b.shelfLocation)}` : ""}
                  </p>
                  <p className={cn("mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium", available > 0 ? "text-[hsl(var(--success-ink))]" : "text-[hsl(var(--warning-ink))]")}>
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden className={cn("h-2 w-2 rounded-full", available > 0 ? "bg-success" : "bg-warning")} />
                      {available > 0 ? t("library.book.available", { n: f.number(available), total: f.number(num(b.total)) }) : t("library.book.none")}
                    </span>
                    {num(b.waitingHolds) > 0 && <span className="font-normal text-muted-foreground">{t("library.book.waiting", { n: f.number(num(b.waitingHolds)) })}</span>}
                  </p>
                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-2.5">
                    {reserveFor && num(b.total) > 0 &&
                      (mineNow ? (
                        <Badge tone="success" className="px-3 py-1">
                          <Check className="h-3.5 w-3.5" aria-hidden /> {reserveFor !== "self" && reserveFor.name ? t("library.book.childHasIt", { name: String(reserveFor.name).split(" ")[0] ?? "" }) : t("library.book.haveIt")}
                        </Badge>
                      ) : held ? (
                        <Badge tone="info" className="px-3 py-1">
                          <Check className="h-3.5 w-3.5" aria-hidden /> {t("library.book.alreadyReserved")}
                        </Badge>
                      ) : (
                        <Button size="sm" variant={available > 0 ? "default" : "outline"} loading={reservingId === String(b.id)} disabled={reserve.pending && reservingId !== String(b.id)} onClick={() => void reserve.run(String(b.id))} title={reserveFor !== "self" && reserveFor.name ? t("library.holds.forChild", { name: reserveFor.name }) : undefined}>
                          <BookmarkPlus /> {t("library.book.reserve")}
                        </Button>
                      ))}
                    {manage && onOpenBook && (
                      <Button size="sm" variant="outline" onClick={() => onOpenBook(b)}>
                        {tx("common.details")}
                      </Button>
                    )}
                  </div>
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
