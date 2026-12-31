"use client";
/** Who has not paid: filter by class, remind one family or all of them, or take the fee right away. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { BellRing, Check, ClipboardList, HandCoins, Phone } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { className as classNameOf } from "@/lib/i18n/names";
import { compact } from "@/lib/utils";
import { shortClassLabel } from "@/components/feature/ClassSectionPicker";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";

/** Classes that appear in a list of unpaid fees, in class order. */
export function classesOf(rows: Rec[]): { id: string; name: string }[] {
  const map = new Map<string, string>();
  for (const r of rows) {
    const id = pickStr(r, "class.id");
    if (id) map.set(id, pickStr(r, "class.name"));
  }
  return Array.from(map, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export function CashierDues() {
  const { t, locale } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [classId, setClassId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [sending, setSending] = useState<string | null>(null);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const term = search.trim();
  // The class chips come from one look at the whole list, so they do not vanish when a class is chosen.
  const everyone = useApi<unknown>(E.fee.defaulters, { page: 1, limit: 100 });
  const classes = useMemo(() => classesOf(asList<Rec>(everyone.data, "defaulters")), [everyone.data]);
  const q = useApi<unknown>(E.fee.defaulters, { page, limit: 25, classId: classId || undefined, search: term.length >= 2 ? term : undefined });
  const rows = asList<Rec>(q.data, "defaulters");
  const meta = (q.meta ?? {}) as unknown as Rec;
  const count = pickNum(meta, "total");
  const owed = pickNum(meta, "totalOutstanding");
  const classOptions = classes.map((c) => ({ value: c.id, label: classNameOf(c.name, locale) }));

  const remindOne = async (r: Rec) => {
    const id = String(r.studentId);
    const bill = asList<Rec>(r.fees)[0];
    if (!bill || sending) return;
    setSending(id);
    try {
      await api.post(E.fee.remind(String(bill.feeRecordId ?? bill.id)), {});
      setSent((p) => ({ ...p, [id]: true }));
      toast.success(t("school.reports.remindedOne", { name: String(r.name ?? "") }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSending(null);
    }
  };
  const remindAll = async () => {
    const cls = classes.find((c) => c.id === classId);
    const ok = await confirm({
      title: cls ? t("cash.dues.remindClassTitle", { cls: classNameOf(cls.name, locale) }) : t("cash.dues.remindAllTitle"),
      body: t("cash.dues.remindAllBody", { n: count }),
      confirmLabel: t("cash.dues.remindSend"),
    });
    if (!ok) return;
    try {
      await api.post(E.fee.sendReminders, compact({ classId: classId || undefined }));
      toast.success(t("cash.dues.remindedAll", { n: count }));
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="page-container" data-testid="cashier-dues">
      <PageHeader icon={<ClipboardList />} area="marigold" title={t("cash.dues.title")} description={t("cash.dues.sub")} />
      {count > 0 && (
        <section className="surface mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 p-4 sm:p-5" data-testid="dues-headline">
          <p className="min-w-0 flex-1 basis-64 font-display text-lg font-semibold leading-snug">{t("school.reports.owingHeadline", { n: count, amount: f.money(owed) })}</p>
          {/* A reminder to many goes by class, never by the search box: while searching, remind family by family. */}
          {term.length < 2 && (
            <Button onClick={() => void remindAll()} data-testid="remind-all">
              <BellRing /> {classId ? t("cash.dues.remindClass") : t("school.reports.remindAll")}
            </Button>
          )}
        </section>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("cash.collect.searchPlaceholder")} className="w-full sm:w-80" />
        {classOptions.length > 8 ? (
          <div className="w-full sm:w-56">
            <Select aria-label={t("common.class")} value={classId} onChange={(e) => { setClassId(e.target.value); setPage(1); }} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10" />
          </div>
        ) : classOptions.length > 1 ? (
          <ChipGroup single label={t("common.class")} value={[classId || "ALL"]} onChange={(v) => { setClassId(!v[0] || v[0] === "ALL" ? "" : v[0]); setPage(1); }} options={[{ value: "ALL", label: t("school.people.allClasses") }, ...classOptions]} />
        ) : null}
      </div>
      <DataTable
        rows={q.data ? rows : undefined}
        loading={q.loading}
        error={q.error}
        onRetry={() => void q.reload()}
        meta={q.meta}
        onPage={setPage}
        rowKey={(r) => String(r.studentId ?? r.id)}
        empty={term.length >= 2 ? <EmptyState illustration="search" title={t("school.fees.collectNoMatch", { q: term })} description={t("cash.dues.noMatchHint")} /> : <EmptyState illustration="done" title={t("school.reports.nobodyOwes")} description={t("school.reports.nobodyOwesHint")} />}
        columns={[
          {
            key: "name",
            header: t("common.student"),
            primary: true,
            cell: (r) => (
              <div className="min-w-0">
                <p className="truncate font-medium">{String(r.name ?? "")}</p>
                <p className="text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                  <bdi className="ltr-nums">{shortClassLabel(pickStr(r, "class.name"), pickStr(r, "section.name") || undefined, locale)}</bdi> · <bdi className="ltr-nums">{String(r.uniqueId ?? "")}</bdi>
                </p>
              </div>
            ),
          },
          { key: "late", header: t("cash.dues.late"), meta: true, cell: (r) => t("cash.dues.daysLate", { n: pickNum(r, "daysOverdue") }) },
          {
            key: "parent",
            header: t("cash.dues.parent"),
            mobileHidden: true,
            cell: (r) => {
              const p = asList<Rec>(r.parents)[0];
              if (!p) return "—";
              return (
                <span className="text-sm">
                  {String(p.name ?? "")}
                  {p.phone ? (
                    <a href={`tel:${String(p.phone)}`} className="ms-2 inline-flex items-center gap-1 whitespace-nowrap text-[hsl(var(--primary-ink))] hover:underline">
                      <Phone className="h-3.5 w-3.5" aria-hidden />
                      <bdi dir="ltr">{String(p.phone)}</bdi>
                    </a>
                  ) : null}
                </span>
              );
            },
          },
          { key: "amount", header: t("cash.dues.owes"), trailing: true, align: "end", cell: (r) => <span className="num-block font-semibold text-destructive">{f.money(pickNum(r, "amountDue"))}</span> },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => {
              const id = String(r.studentId);
              return (
                <span className="inline-flex flex-wrap justify-end gap-2 lg:flex-nowrap">
                  <Button size="sm" variant="outline" loading={sending === id} disabled={sent[id]} title={sent[id] ? t("cash.dues.alreadyReminded") : undefined} onClick={() => void remindOne(r)} data-testid="remind-one">
                    {sent[id] ? <Check /> : <BellRing />} {sent[id] ? t("cash.dues.reminded") : t("cash.dues.remind")}
                  </Button>
                  <Button size="sm" asChild>
                    <Link href={`/cashier/collect?q=${encodeURIComponent(String(r.uniqueId ?? ""))}`} data-testid="dues-collect">
                      <HandCoins /> {t("cash.nav.collect")}
                    </Link>
                  </Button>
                </span>
              );
            },
          },
        ]}
      />
      {dialog}
    </div>
  );
}
