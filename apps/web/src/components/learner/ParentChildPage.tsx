"use client";
import type { ReactNode } from "react";
import { UsersRound } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { ChildSwitcher, useChild, type Child } from "./ChildContext";

/** Parent page shell: header, child switcher, and loading/empty handling. */
export function ParentChildPage({
  icon,
  title,
  description,
  actions,
  children,
}: {
  icon: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: (child: Child) => ReactNode;
  children: (child: Child) => ReactNode;
}) {
  const { t } = useI18n();
  const ctx = useChild();
  return (
    <div className="page-container">
      <PageHeader icon={icon} title={title} description={ctx.child && ctx.children.length > 1 ? t("family.child.viewing", { name: ctx.child.name }) : description} actions={ctx.child && actions ? actions(ctx.child) : undefined} />
      <ChildSwitcher />
      {ctx.loading ? (
        <div className="surface p-4">
          <ListSkeleton rows={4} />
        </div>
      ) : ctx.error && !ctx.children.length ? (
        <div className="surface">
          <ErrorState error={ctx.error} onRetry={ctx.reload} />
        </div>
      ) : !ctx.child ? (
        <div className="surface">
          <EmptyState icon={<UsersRound className="h-7 w-7" />} title={t("family.pdash.noChildren")} />
        </div>
      ) : (
        <div key={ctx.child.id}>{children(ctx.child)}</div>
      )}
    </div>
  );
}
