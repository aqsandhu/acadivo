"use client";
/**
 * The cash drawer of one cashier (school cashier or the platform's super cashier): open it with the
 * float, watch what should be inside, write cash in / out, close it with a note-by-note count, see
 * the difference plainly, past days, and the closing slip as PDF.
 *
 * Use:  <DrawerPage scope="school" />      (/cashier/drawer)
 *       <DrawerPage scope="platform" />    (/super-cashier/drawer)
 */
import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Banknote, Clock, HandCoins, Hourglass, Lock, ShieldCheck } from "lucide-react";
import { api, ApiError } from "@/lib/api/client";
import { useApi, useMutation } from "@/lib/api/hooks";
import { CASH, cleanNotes, countTotal, differenceKind, parseAmount, refreshCash, useDrawer } from "@/lib/hooks/cash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { DrawnTick } from "@/components/ui/drawn-tick";
import { Field, FormError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { AsyncBlock, EmptyState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { OpenDrawerForm } from "./DrawerGate";
import { DifferenceNote, EntryRow, Line, SessionBadge, SessionFigures, SessionSheet, SlipButton, useDifferenceWords } from "./parts";
import { NOTES, type CashEntry, type CashScope, type CashSession, type ManualSource } from "./types";

export interface DrawerPageProps {
  /** "school": fees, canteen, library go in. "platform": plan payments go in. Only the words differ; the API decides by the signed-in account. */
  scope: CashScope;
  /** Where "take money" leads from the open drawer (default: /cashier/collect for school, /super-cashier/receive for platform). */
  collectHref?: string;
  /** Leave the page heading out when the page embeds the drawer under its own heading. */
  bare?: boolean;
}

export function DrawerPage({ scope, collectHref, bare }: DrawerPageProps) {
  const { t } = useI18n();
  const q = useDrawer();
  const [closed, setClosed] = useState<CashSession | null>(null);
  const href = collectHref ?? (scope === "platform" ? "/super-cashier/receive" : "/cashier/collect");
  return (
    <div className="page-container" data-testid="drawer-page">
      {!bare && <PageHeader icon={<Banknote />} area="marigold" title={t("cash.drawer.title")} description={scope === "platform" ? t("cash.drawer.subPlatform") : t("cash.drawer.sub")} />}
      <AsyncBlock state={q}>
        {(d) => (
          <div className="space-y-6">
            {d.session ? (
              <OpenDrawer session={d.session} entries={d.entries ?? []} scope={scope} collectHref={href} onClosed={setClosed} />
            ) : (
              <>
                {d.lastClosed && <LastClosed s={d.lastClosed} />}
                <section className="surface p-5 sm:p-6" data-testid="drawer-is-closed">
                  <div className="mb-4 flex items-center gap-3.5">
                    <AreaIcon area="marigold" size={52}>
                      <Lock />
                    </AreaIcon>
                    <div className="min-w-0">
                      <h2 className="font-display text-xl font-semibold leading-snug">{t("cash.drawer.closedTitle")}</h2>
                      <p className="text-sm text-muted-foreground">{t("cash.drawer.closedBody")}</p>
                    </div>
                  </div>
                  <div className="max-w-md">
                    <OpenDrawerForm />
                  </div>
                </section>
              </>
            )}
            <History />
          </div>
        )}
      </AsyncBlock>
      {closed && <ClosedResult s={closed} onClose={() => setClosed(null)} />}
    </div>
  );
}

/** Yesterday's (or the last) drawer: is the office done with it? */
function LastClosed({ s }: { s: CashSession }) {
  const { t } = useI18n();
  const f = useFormat();
  const waiting = s.status === "CLOSED";
  return (
    <section className={cn("surface flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:p-5", waiting ? "border-warning/40" : "border-success/30")} data-testid="last-closed">
      <span aria-hidden className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-full", waiting ? "bg-warning/15 text-[hsl(var(--warning-ink))]" : "bg-success/10 text-[hsl(var(--success-ink))]")}>
        {waiting ? <Hourglass className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
      </span>
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-semibold leading-snug">{waiting ? t("cash.drawer.lastWaiting", { amount: f.money(s.counted ?? 0) }) : t("cash.drawer.lastConfirmed", { amount: f.money(s.receivedAmount ?? s.counted ?? 0) })}</p>
        <p className="text-[13px] text-muted-foreground">
          <bdi dir="ltr">{s.number}</bdi> · {f.dateTime(s.closedAt)}
        </p>
        {differenceKind(s.difference) !== "exact" && <DifferenceNote difference={s.difference} className="text-[13px]" />}
      </div>
      <SlipButton session={s} size="sm" />
    </section>
  );
}

function OpenDrawer({ session: s, entries, scope, collectHref, onClosed }: { session: CashSession; entries: CashEntry[]; scope: CashScope; collectHref: string; onClosed: (s: CashSession) => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [entry, setEntry] = useState<"IN" | "OUT" | null>(null);
  const [closing, setClosing] = useState(false);
  const sources = (s.bySource ?? []).filter((x) => x.amount > 0);
  return (
    <>
      <section className="surface overflow-hidden" data-testid="drawer-open">
        <div className="relative bg-[hsl(var(--area-marigold)/0.1)] p-5 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full rounded-full bg-success opacity-60 motion-safe:animate-ping" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-success" />
                </span>
                {t("cash.drawer.openSince", { time: f.time(s.openedAt) })}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">{t("cash.drawer.expectedNow")}</p>
              <p className="num-block font-display text-[40px] font-semibold leading-tight sm:text-5xl" data-testid="drawer-expected">
                {f.money(s.expected)}
              </p>
            </div>
            <p className="text-[13px] text-muted-foreground">
              <bdi dir="ltr">{s.number}</bdi>
            </p>
          </div>
        </div>
        <div className="grid gap-x-8 gap-y-1 p-5 sm:grid-cols-2 sm:p-6">
          <div>
            <Line label={t("cash.drawer.float")} value={f.money(s.openingFloat)} />
            <Line label={t("cash.drawer.cashIn")} value={f.money(s.cashIn)} sign="+" />
            <Line label={t("cash.drawer.cashOut")} value={f.money(s.cashOut)} sign="−" />
          </div>
          {sources.length > 0 && (
            <div className="sm:border-s sm:ps-8">
              {sources.map((x) => (
                <Line key={`${x.direction}-${x.source}`} label={`${tx(`cash.source.${x.source}`, x.source)} (${x.count})`} value={f.money(x.amount)} sign={x.direction === "IN" ? "+" : "−"} />
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2.5 border-t p-4 sm:p-5">
          <Button asChild size="lg" className="max-sm:w-full">
            <Link href={collectHref}>
              <HandCoins /> {scope === "platform" ? t("cash.drawer.takePlan") : t("cash.drawer.takeFee")}
            </Link>
          </Button>
          <Button variant="outline" size="lg" className="max-sm:flex-1" onClick={() => setEntry("IN")} data-testid="cash-in">
            <ArrowDownLeft /> {t("cash.entry.in")}
          </Button>
          <Button variant="outline" size="lg" className="max-sm:flex-1" onClick={() => setEntry("OUT")} data-testid="cash-out">
            <ArrowUpRight /> {t("cash.entry.out")}
          </Button>
          <Button variant="outline" size="lg" className="max-sm:w-full sm:ms-auto" onClick={() => setClosing(true)} data-testid="close-drawer">
            <Lock /> {t("cash.close.button")}
          </Button>
        </div>
      </section>

      <section>
        <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{t("cash.drawer.latest")}</h2>
        {entries.length === 0 ? (
          <div className="surface">
            <EmptyState compact area="marigold" icon={<Clock className="h-6 w-6" aria-hidden />} title={t("cash.drawer.noEntries")} description={t("cash.drawer.noEntriesHint")} />
          </div>
        ) : (
          <ul className="surface divide-y overflow-hidden">
            {entries.map((e) => (
              <EntryRow key={e.id} e={e} />
            ))}
          </ul>
        )}
      </section>

      {entry && <EntryModal direction={entry} inDrawer={s.expected} onClose={() => setEntry(null)} />}
      {closing && (
        <CloseDrawerModal
          session={s}
          onClose={() => setClosing(false)}
          onClosed={(done) => {
            setClosing(false);
            onClosed(done);
          }}
        />
      )}
    </>
  );
}

const OUT_KINDS: ManualSource[] = ["EXPENSE", "BANK_DEPOSIT", "REFUND"];

/** Cash in (other income) or cash out (expense, bank deposit, refund), with a voucher number after saving. */
export function EntryModal({ direction, inDrawer, onClose }: { direction: "IN" | "OUT"; inDrawer: number; onClose: () => void }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [source, setSource] = useState<ManualSource>(direction === "IN" ? "OTHER_INCOME" : "EXPENSE");
  const [form, setForm] = useState({ amount: "", description: "", partyName: "", reference: "" });
  const [touched, setTouched] = useState(false);
  const [saved, setSaved] = useState<CashEntry | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const amount = parseAmount(form.amount);
  const deposit = source === "BANK_DEPOSIT";
  const errors = {
    amount: amount <= 0 ? t("cash.entry.needAmount") : direction === "OUT" && amount > inDrawer ? t("cash.entry.notEnough", { amount: f.money(inDrawer) }) : undefined,
    description: form.description.trim().length < 2 ? t("cash.entry.needWhat") : undefined,
    reference: deposit && !form.reference.trim() ? t("cash.entry.needSlip") : undefined,
  };
  const invalid = Object.values(errors).some(Boolean);
  const m = useMutation(
    () =>
      api.post<CashEntry>(CASH.entries, {
        source,
        amount,
        description: form.description.trim(),
        ...(form.partyName.trim() ? { partyName: form.partyName.trim() } : {}),
        ...(form.reference.trim() ? { reference: form.reference.trim() } : {}),
      }),
    {
      onSuccess: ({ data }) => {
        refreshCash();
        setSaved(data ?? ({ amount, source, direction } as CashEntry));
      },
      onError: (e) => {
        if (e.code === "CASH_DRAWER_CLOSED" || e.code === "NOT_ENOUGH_CASH") refreshCash();
      },
    }
  );
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (!invalid && !m.pending) void m.run();
  };
  const show = (k: keyof typeof errors) => (touched ? errors[k] : undefined) ?? m.fieldErrors[k];

  if (saved)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={t("cash.entry.savedTitle")} footer={<Button onClick={onClose}>{t("school.fees.done")}</Button>}>
        <div role="status" className="flex flex-col items-center text-center" data-testid="entry-saved">
          <DrawnTick size={64} />
          <p className="mt-3 font-display text-xl font-semibold leading-snug">{direction === "IN" ? t("cash.entry.savedIn", { amount: f.money(saved.amount) }) : t("cash.entry.savedOut", { amount: f.money(saved.amount) })}</p>
          <p className="mt-1 text-sm text-muted-foreground">{tx(`cash.source.${saved.source}`, saved.source)}</p>
          {saved.voucherNumber && (
            <p className="mt-4 rounded-2xl bg-muted/60 px-4 py-2.5 text-sm">
              <span className="text-muted-foreground">{t("cash.entry.voucher")}</span>
              <bdi dir="ltr" className="ms-2 whitespace-nowrap font-mono font-semibold">
                {saved.voucherNumber}
              </bdi>
            </p>
          )}
        </div>
      </Modal>
    );

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={direction === "IN" ? t("cash.entry.inTitle") : t("cash.entry.outTitle")}
      description={direction === "IN" ? t("cash.entry.inHint") : t("cash.entry.outHint", { amount: f.money(inDrawer) })}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} onClick={() => submit()} data-testid="entry-save">
            {direction === "IN" ? t("cash.entry.saveIn") : t("cash.entry.saveOut")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" data-testid="entry-form">
        <FormError message={m.error?.message} />
        {direction === "OUT" && (
          <div>
            <p className="mb-1.5 text-sm font-medium">{t("cash.entry.kind")}</p>
            <ChipGroup single label={t("cash.entry.kind")} value={[source]} onChange={(v) => setSource((v[0] as ManualSource) ?? "EXPENSE")} options={OUT_KINDS.map((k) => ({ value: k, label: tx(`cash.source.${k}`, k) }))} />
          </div>
        )}
        <Field label={t("common.amount")} error={show("amount")}>
          <Input autoFocus inputMode="decimal" value={form.amount} onChange={set("amount")} className="h-14 font-display text-2xl font-semibold ltr-nums" />
        </Field>
        <Field label={deposit ? t("cash.entry.whichBank") : direction === "IN" ? t("cash.entry.whatFrom") : t("cash.entry.whatFor")} error={show("description")}>
          <Input value={form.description} onChange={set("description")} maxLength={300} />
        </Field>
        {deposit ? (
          <Field label={t("cash.entry.slipNo")} error={show("reference")}>
            <Input value={form.reference} onChange={set("reference")} className="ltr-nums" maxLength={100} />
          </Field>
        ) : (
          <Field label={direction === "IN" ? t("cash.entry.fromWho") : t("cash.entry.toWho")} optional>
            <Input value={form.partyName} onChange={set("partyName")} maxLength={120} />
          </Field>
        )}
        {!deposit && (
          <Field label={t("cash.entry.billNo")} optional>
            <Input value={form.reference} onChange={set("reference")} className="ltr-nums" maxLength={100} />
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/**
 * Closing: count note by note (or type the total); the difference from what should be there is
 * shown as you count. A difference needs a few words of explanation before the drawer closes.
 */
export function CloseDrawerModal({ session: s, onClose, onClosed }: { session: CashSession; onClose: () => void; onClosed: (s: CashSession) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const words = useDifferenceWords();
  const [mode, setMode] = useState<"notes" | "total">("notes");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [total, setTotal] = useState("");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  /** The server's sums win (a payment may have come in while counting). */
  const [server, setServer] = useState<{ expected: number; counted: number; difference: number } | null>(null);
  const started = mode === "notes" ? Object.values(notes).some((v) => v !== "") : total.trim() !== "";
  const counted = mode === "notes" ? countTotal(notes) : parseAmount(total);
  const expected = server?.expected ?? s.expected;
  const difference = Math.round((counted - expected) * 100) / 100;
  const needNote = differenceKind(difference) !== "exact";
  const noteMissing = needNote && note.trim().length < 3;
  const m = useMutation(() => api.post<CashSession>(CASH.close, { ...(mode === "notes" ? { denominations: cleanNotes(notes) } : { countedAmount: counted }), ...(note.trim() ? { note: note.trim() } : {}) }), {
    onSuccess: ({ data }) => {
      refreshCash();
      if (data) onClosed(data);
      else onClose();
    },
    onError: (e: ApiError) => {
      if (e.code === "DIFFERENCE_NOTE_REQUIRED") {
        const d = (e.details ?? {}) as { expected?: number; counted?: number; difference?: number };
        if (typeof d.expected === "number") setServer({ expected: d.expected, counted: d.counted ?? counted, difference: d.difference ?? counted - d.expected });
        setTouched(true);
      }
      if (e.code === "CASH_DRAWER_CLOSED") refreshCash();
    },
  });
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (!started || noteMissing || m.pending) return;
    void m.run();
  };
  const w = words(difference);
  return (
    <Modal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t("cash.close.title")}
      description={t("cash.close.hint")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("cash.close.notYet")}
          </Button>
          <Button loading={m.pending} onClick={() => submit()} data-testid="close-submit">
            <Lock /> {t("cash.close.button")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-5" data-testid="close-form">
        {m.error && m.error.code !== "DIFFERENCE_NOTE_REQUIRED" && <FormError message={m.error.message} />}
        <ChipGroup
          single
          label={t("cash.close.how")}
          value={[mode]}
          onChange={(v) => setMode((v[0] as "notes" | "total") ?? "notes")}
          options={[
            { value: "notes", label: t("cash.close.byNotes") },
            { value: "total", label: t("cash.close.byTotal") },
          ]}
        />
        {mode === "notes" ? (
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2" data-testid="note-counter">
            {NOTES.map((n, i) => {
              const c = Math.max(0, Math.floor(Number(notes[String(n)]) || 0));
              return (
                <label key={n} className="flex items-center gap-2.5">
                  <span className="num-block w-[108px] shrink-0 whitespace-nowrap rounded-xl bg-[hsl(var(--area-marigold)/0.12)] px-2.5 py-2 text-center text-sm font-semibold">{f.money(n)}</span>
                  <span aria-hidden className="text-muted-foreground">
                    ×
                  </span>
                  <Input
                    autoFocus={i === 0}
                    inputMode="numeric"
                    aria-label={t("cash.close.countOf", { note: f.money(n) })}
                    data-note={n}
                    value={notes[String(n)] ?? ""}
                    onChange={(e) => setNotes((p) => ({ ...p, [String(n)]: e.target.value.replace(/\D/g, "").slice(0, 5) }))}
                    placeholder="0"
                    className="h-11 w-20 text-center font-semibold ltr-nums"
                  />
                  <span className="num-block min-w-0 flex-1 text-end text-sm text-muted-foreground">{c > 0 ? f.money(c * n) : ""}</span>
                </label>
              );
            })}
          </div>
        ) : (
          <Field label={t("cash.close.totalLabel")}>
            <Input autoFocus inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} className="h-14 font-display text-2xl font-semibold ltr-nums" data-testid="close-total" />
          </Field>
        )}
        {touched && !started && <FormError message={t("cash.close.needCount")} />}
        <div className="rounded-2xl border p-4">
          <Line label={t("cash.drawer.expected")} value={f.money(expected)} className="py-1" />
          <Line label={t("cash.drawer.counted")} value={<span data-testid="counted-total">{f.money(counted)}</span>} className="py-1" />
          {started && (
            <p data-testid="close-difference" data-kind={w.kind} className={cn("mt-2 rounded-xl border px-3.5 py-2.5 text-[15px] font-semibold", w.cls, w.box)}>
              {w.text}
            </p>
          )}
        </div>
        {started && needNote && (
          <Field label={t("cash.close.whyDifference")} hint={t("cash.close.whyHint")} error={touched && noteMissing ? t("cash.close.needNote") : undefined}>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} data-testid="close-note" />
          </Field>
        )}
        {started && !needNote && (
          <Field label={t("cash.close.note")} optional>
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** After closing: the count, the difference, what happens next, and the slip. */
function ClosedResult({ s, onClose }: { s: CashSession; onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  useEffect(() => {
    document.getElementById("drawer-closed-result")?.focus();
  }, []);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("cash.close.doneTitle")}
      footer={
        <>
          <SlipButton session={s} />
          <Button onClick={onClose}>{t("school.fees.done")}</Button>
        </>
      }
    >
      <div id="drawer-closed-result" tabIndex={-1} role="status" className="flex flex-col items-center text-center outline-none" data-testid="drawer-closed-result">
        <DrawnTick size={64} />
        <p className="mt-3 font-display text-xl font-semibold leading-snug">{t("cash.close.doneLine", { amount: f.money(s.counted ?? 0) })}</p>
        <DifferenceNote difference={s.difference} className="mt-1 text-sm" />
        <p className="mt-4 rounded-2xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">{t("cash.close.next")}</p>
      </div>
    </Modal>
  );
}

/** Past drawer days of the signed-in cashier. */
function History() {
  const { t } = useI18n();
  const f = useFormat();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const q = useApi<CashSession[]>(CASH.sessions, { page, limit: 10 });
  const rows = useMemo(() => (Array.isArray(q.data) ? q.data.filter((s) => s.status !== "OPEN") : undefined), [q.data]);
  if (rows && rows.length === 0 && page === 1) return null;
  return (
    <section data-testid="drawer-history">
      <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{t("cash.drawer.history")}</h2>
      <DataTable
        rows={rows}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={(q.meta?.totalPages ?? 1) > 1 ? q.meta : undefined}
        onPage={setPage}
        rowKey={(r) => r.id}
        onRowClick={(r) => setOpen(r.id)}
        columns={[
          { key: "date", header: t("common.date"), primary: true, cell: (r) => <span className="font-medium">{f.date(r.openedAt)}</span> },
          { key: "number", header: t("cash.drawer.number"), mobileHidden: true, cell: (r) => <bdi dir="ltr" className="whitespace-nowrap font-mono text-[13px]">{r.number}</bdi> },
          { key: "counted", header: t("cash.drawer.counted"), meta: true, align: "end", nowrap: true, cell: (r) => <span className="num-block font-semibold">{f.money(r.counted ?? 0)}</span> },
          { key: "difference", header: t("cash.drawer.difference"), meta: true, cell: (r) => <DifferenceNote difference={r.difference} className="text-[13px] font-medium" /> },
          { key: "status", header: t("common.status"), trailing: true, cell: (r) => <SessionBadge status={r.status} /> },
        ]}
      />
      {open && <SessionSheet id={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

export { SessionFigures };
