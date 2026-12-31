"use client";

/**
 * Super admin → "Super cashiers and cash" (permission SUBSCRIPTIONS_MANAGE): what Acadivo took for
 * plans, then the cash office of the platform: the daybook, the super cashiers' closed drawers to
 * confirm, their take-back requests, and (only with SUPER_ADMINS_MANAGE) their accounts.
 */
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Banknote, Receipt } from "lucide-react";
import { useApi } from "@/lib/api/hooks";
import { useAuth } from "@/lib/auth/AuthProvider";
import { PLATFORM_CASH_TABS, cashTabsFor, type CashOfficeTab } from "@/lib/hooks/platformCash";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs } from "@/components/ui/tabs";
import { CashierAccounts, Daybook, DrawersToConfirm, ReversalRequests } from "@/components/feature/cash/CashOffice";
import { PlanSalesSummary } from "@/components/feature/platform-cash/Takings";

const NO_ACCOUNTS: CashOfficeTab[] = PLATFORM_CASH_TABS.filter((x) => x !== "cashiers");
type Tab = CashOfficeTab;

function SuperAdminCash() {
  const { t } = useI18n();
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  // Until the permission list has loaded, the accounts tab stays out (never shown, then taken away).
  const tabs = useMemo(() => (Array.isArray(user?.permissions) ? cashTabsFor(user?.permissions) : NO_ACCOUNTS), [user?.permissions]);
  const wanted = sp?.get("tab") as Tab | null;
  const [tab, setTab] = useState<Tab>(wanted && tabs.includes(wanted) ? wanted : "sales");
  useEffect(() => {
    if (wanted && tabs.includes(wanted)) setTab(wanted);
  }, [wanted, tabs]);
  const go = (v: Tab) => {
    setTab(v);
    router.replace(`${pathname}?tab=${v}`);
  };
  // What waits for the office, as small counts on the tabs.
  const toConfirm = useApi<unknown[]>("/cash/sessions", { status: "CLOSED", page: 1, limit: 1 });
  const asked = useApi<unknown[]>("/cash/reversals", { status: "PENDING", page: 1, limit: 1 });
  const count: Partial<Record<Tab, number>> = { drawers: toConfirm.meta?.total || undefined, reversals: asked.meta?.total || undefined };
  const label: Record<Tab, string> = {
    sales: t("platformCash.office.tabSales"),
    today: t("platformCash.office.tabToday"),
    drawers: t("platformCash.office.tabDrawers"),
    reversals: t("platformCash.office.tabReversals"),
    cashiers: t("platformCash.office.tabCashiers"),
  };
  return (
    <div className="page-container" data-testid="super-admin-cash">
      <PageHeader
        icon={<Banknote />}
        area="marigold"
        title={t("platformCash.office.title")}
        description={t("platformCash.office.subtitle")}
        actions={
          <Button asChild variant="outline">
            <Link href="/super-admin/payments">
              <Receipt /> {t("platformCash.office.allPayments")}
            </Link>
          </Button>
        }
      />
      <Tabs<Tab> className="mb-5" label={t("platformCash.office.title")} value={tabs.includes(tab) ? tab : "sales"} onChange={go} items={tabs.map((v) => ({ value: v, label: label[v], count: count[v] }))} />
      {tab === "sales" && <PlanSalesSummary schoolsHref={() => "/super-admin/subscriptions?tab=subs&expiring=1"} />}
      {tab === "today" && <Daybook scope="platform" />}
      {tab === "drawers" && <DrawersToConfirm scope="platform" />}
      {tab === "reversals" && <ReversalRequests scope="platform" />}
      {tab === "cashiers" && tabs.includes("cashiers") && <CashierAccounts scope="platform" />}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <SuperAdminCash />
    </Suspense>
  );
}
