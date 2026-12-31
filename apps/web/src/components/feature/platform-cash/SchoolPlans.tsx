"use client";

/**
 * Every school's plan, for the super cashier: which plan, how many days are left, the last
 * payment, and one button, "Receive payment". Nothing else of a school is shown here: no students,
 * no fees of the school itself.
 */
import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Building2, HandCoins, Info } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { PC, planState, type PlanSummary, type SchoolFilter, type SchoolPlanRow } from "@/lib/hooks/platformCash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { PlanPill, SchoolMark } from "@/app/(app)/super-admin/_parts";
import { usePlanName } from "./PlanParts";
import { daysLine } from "./ReceivePayment";

const FILTERS: SchoolFilter[] = ["all", "expiring", "expired", "paid", "free"];

export const receiveHref = (s: Pick<SchoolPlanRow, "schoolId" | "code">) => `/super-cashier/receive?school=${encodeURIComponent(s.schoolId)}&code=${encodeURIComponent(s.code ?? "")}`;

export function SchoolPlans() {
  const { t } = useI18n();
  const f = useFormat();
  const planName = usePlanName();
  const params = useSearchParams();
  const urlFilter = (params?.get("filter") ?? "") as SchoolFilter;
  const [filter, setFilter] = useState<SchoolFilter>(FILTERS.includes(urlFilter) ? urlFilter : "all");
  const [qText, setQ] = useState("");
  const [page, setPage] = useState(1);
  const q = useApi<SchoolPlanRow[]>(PC.schools, { q: qText || undefined, filter, page, limit: 20 });
  const sum = useApi<PlanSummary>(PC.summary);
  const rows = q.data ?? [];
  const label: Record<SchoolFilter, string> = {
    all: t("platformCash.schools.all"),
    expiring: t("platformCash.schools.expiring"),
    expired: t("platformCash.schools.expired"),
    paid: t("platformCash.schools.paid"),
    free: t("platformCash.schools.free"),
  };
  const count: Partial<Record<SchoolFilter, number>> = { expiring: sum.data?.expiring?.in30 || undefined, expired: sum.data?.expired || undefined };

  return (
    <div className="page-container" data-testid="school-plans">
      <PageHeader icon={<Building2 />} area="marigold" title={t("platformCash.schools.title")} description={t("platformCash.schools.subtitle")} />
      <Tabs<SchoolFilter>
        label={t("platformCash.schools.title")}
        value={filter}
        onChange={(v) => {
          setFilter(v);
          setPage(1);
        }}
        className="mb-4"
        items={FILTERS.map((x) => ({ value: x, label: label[x], count: count[x] }))}
      />
      <SearchInput
        value={qText}
        onChange={(v) => {
          setQ(v);
          setPage(1);
        }}
        placeholder={t("platformCash.schools.search")}
        className="mb-4 w-full sm:max-w-md"
      />

      {q.initialLoading ? (
        <div className="surface p-2">
          <ListSkeleton rows={6} />
        </div>
      ) : q.error && !q.data ? (
        <div className="surface">
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        </div>
      ) : rows.length === 0 ? (
        <div className="surface">
          <EmptyState
            area="marigold"
            illustration={qText ? "search" : filter === "expiring" || filter === "expired" ? "done" : undefined}
            title={qText ? t("platformCash.schools.noneFound", { q: qText }) : t(`platformCash.schools.none.${filter}`)}
            action={
              qText || filter !== "all" ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setQ("");
                    setFilter("all");
                    setPage(1);
                  }}
                >
                  {t("platformCash.schools.showAll")}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <>
          <ul className="surface divide-y overflow-hidden" data-testid="school-plan-rows">
            {rows.map((s) => {
              const d = daysLine(s, t, f);
              const state = planState(s);
              return (
                <li key={s.schoolId} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:px-5" data-state={state}>
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <SchoolMark name={s.name} code={s.code} size={44} />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium leading-snug">
                        <span className="[overflow-wrap:anywhere]">{s.name}</span>
                        <PlanPill tier={s.plan?.tier ?? "FREE"}>{planName(s.plan?.name, s.plan?.tier ?? "FREE")}</PlanPill>
                      </p>
                      <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
                        <bdi className="ltr-nums">{s.code}</bdi>
                        {s.city ? ` · ${s.city}` : ""}
                      </p>
                      <p className={cn("mt-0.5 text-[13px] leading-snug", d.cls)} data-testid="days-left">
                        {d.text}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-4 sm:justify-end">
                    <p className="text-[13px] leading-snug text-muted-foreground sm:text-end">
                      <span className="block">{t("platformCash.schools.lastPayment")}</span>
                      {s.lastPayment ? (
                        <span className="block text-foreground">
                          <b className="num-block inline font-display font-semibold">{f.money(s.lastPayment.amount)}</b> · {f.date(s.lastPayment.paidAt)}
                        </span>
                      ) : (
                        <span className="block">{t("platformCash.schools.neverPaid")}</span>
                      )}
                    </p>
                    <Button asChild variant={state === "ended" || state === "endingSoon" ? "default" : "outline"} className="shrink-0">
                      <Link href={receiveHref(s)} aria-label={`${t("platformCash.schools.receive")} — ${s.name}`}>
                        <HandCoins /> {t("platformCash.schools.receive")}
                      </Link>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {q.meta && q.meta.totalPages > 1 && (
            <div className="mt-4">
              <Pagination page={q.meta.page} totalPages={q.meta.totalPages} total={q.meta.total} onPage={setPage} />
            </div>
          )}
        </>
      )}
      <p className="mt-5 flex items-start gap-2 px-1 text-[13px] leading-snug text-muted-foreground" data-testid="only-plans-note">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        {t("platformCash.onlyPlans")}
      </p>
    </div>
  );
}
