"use client";

import type { ReactNode } from "react";
import { AlertTriangle, Inbox, Loader2, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/I18nProvider";
import type { ApiError } from "@/lib/api/client";
import { Button } from "./button";
import { Skeleton } from "./skeleton";

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
  compact,
}: {
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className={cn("flex flex-col items-center justify-center text-center", compact ? "gap-2 py-8" : "gap-3 py-14", className)}>
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">{icon ?? <Inbox className="h-7 w-7" aria-hidden />}</div>
      <div className="max-w-sm">
        <p className="font-semibold">{title ?? t("common.noData")}</p>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry, className }: { error?: ApiError | Error | null; onRetry?: () => void; className?: string }) {
  const { t } = useI18n();
  const status = (error as ApiError | undefined)?.status;
  const network = status === 0;
  const forbidden = status === 403;
  return (
    <div role="alert" className={cn("flex flex-col items-center justify-center gap-3 py-12 text-center", className)}>
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
        {network ? <WifiOff className="h-7 w-7" aria-hidden /> : <AlertTriangle className="h-7 w-7" aria-hidden />}
      </div>
      <div className="max-w-md">
        <p className="font-semibold">{forbidden ? t("common.forbidden") : t("common.errorTitle")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{network ? t("common.errorBody") : error?.message || t("common.errorBody")}</p>
      </div>
      {onRetry && !forbidden && (
        <Button variant="outline" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      )}
    </div>
  );
}

export function Spinner({ className, label }: { className?: string; label?: string }) {
  const { t } = useI18n();
  return (
    <div role="status" className={cn("flex items-center justify-center gap-2 py-10 text-muted-foreground", className)}>
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
      <span className="text-sm">{label ?? t("common.loading")}</span>
    </div>
  );
}

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-10 w-10 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Render loading / error / empty / content for a useApi result. */
export function AsyncBlock<T>({
  state,
  isEmpty,
  empty,
  skeleton,
  children,
}: {
  state: { data: T | undefined; error?: ApiError; initialLoading: boolean; reload: () => void };
  isEmpty?: (d: T) => boolean;
  empty?: ReactNode;
  skeleton?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  if (state.initialLoading) return <>{skeleton ?? <ListSkeleton />}</>;
  if (state.error && state.data === undefined) return <ErrorState error={state.error} onRetry={() => void state.reload()} />;
  if (state.data === undefined) return <>{empty ?? <EmptyState />}</>;
  if (isEmpty?.(state.data)) return <>{empty ?? <EmptyState />}</>;
  return <>{children(state.data)}</>;
}
