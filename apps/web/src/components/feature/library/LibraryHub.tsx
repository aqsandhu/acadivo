"use client";
/**
 * Library page for every role:
 *  - principal / administration (and a teacher with the librarian duty): desk, catalogue, reservations, reports (+ rules for staff);
 *  - teacher / student: my books + catalogue (reserve);
 *  - parent: each child's books + catalogue (reserve for the child).
 */
import { useState } from "react";
import { Library as LibraryIcon } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { PageHeader } from "@/components/ui/page-header";
import { ListSkeleton } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { ParentChildPage } from "@/components/learner/ParentChildPage";
import { CatalogueBrowser, ReaderSummary } from "./LibraryParts";
import { LibraryCatalogueManager, LibraryDesk, LibraryHoldsManager, LibraryReports, LibrarySettingsPanel } from "./LibraryStaff";

type Tab = "desk" | "catalogue" | "holds" | "reports" | "settings" | "mine";

export function LibraryHub({ role }: { role: "PRINCIPAL" | "ADMIN" | "TEACHER" | "STUDENT" }) {
  const { t } = useI18n();
  const access = useApi<Rec>(E.library.access);
  const canManage = !!access.data?.canManage;
  const canAdminister = !!access.data?.canAdminister;
  const reader = role === "TEACHER" || role === "STUDENT";
  const [tab, setTab] = useState<Tab | null>(null);
  const items: Array<{ value: Tab; label: string }> = [
    ...(reader ? [{ value: "mine" as const, label: t("library.tabs.mine") }] : []),
    ...(canManage ? [{ value: "desk" as const, label: t("library.tabs.desk") }] : []),
    { value: "catalogue", label: t("library.tabs.catalogue") },
    ...(canManage ? [{ value: "holds" as const, label: t("library.tabs.holds") }, { value: "reports" as const, label: t("library.tabs.reports") }] : []),
    ...(canAdminister ? [{ value: "settings" as const, label: t("library.tabs.settings") }] : []),
  ];
  const current: Tab = tab && items.some((i) => i.value === tab) ? tab : items[0]!.value;
  return (
    <div className="page-container">
      <PageHeader icon={<LibraryIcon />} title={t("library.title")} description={canManage ? t("library.subStaff") : t("library.subReader")} />
      {access.initialLoading ? (
        <div className="surface p-4">
          <ListSkeleton rows={4} />
        </div>
      ) : (
        <div className="space-y-6">
          <Tabs label={t("library.title")} value={current} onChange={setTab} items={items} />
          {current === "mine" && <ReaderSummary path={E.library.me} canRenew />}
          {current === "desk" && <LibraryDesk canAdminister={canAdminister} onCatalogue={() => setTab("catalogue")} />}
          {current === "catalogue" && (canManage ? <LibraryCatalogueManager /> : <CatalogueBrowser reserveFor="self" />)}
          {current === "holds" && <LibraryHoldsManager />}
          {current === "reports" && <LibraryReports canAdminister={canAdminister} />}
          {current === "settings" && <LibrarySettingsPanel />}
        </div>
      )}
    </div>
  );
}

export function ParentLibrary() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"books" | "catalogue">("books");
  return (
    <ParentChildPage icon={<LibraryIcon />} title={t("library.title")} description={t("library.subParent")}>
      {(c) => (
        <div className="space-y-6">
          <Tabs label={t("library.title")} value={tab} onChange={setTab} items={[{ value: "books", label: t("library.tabs.childBooks", { name: String(c.firstName || c.name || "").split(" ")[0] ?? "" }) }, { value: "catalogue", label: t("library.tabs.catalogue") }]} />
          {tab === "books" ? <ReaderSummary path={E.library.student(c.id)} /> : <CatalogueBrowser reserveFor={{ studentId: c.id, name: c.firstName || c.name }} />}
        </div>
      )}
    </ParentChildPage>
  );
}
