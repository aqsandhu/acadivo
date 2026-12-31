"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Loader2, RotateCw, SearchX } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/I18nProvider";
import type { ApiError } from "@/lib/api/client";
import { areaFor, type Area } from "@/lib/areas";
import { SPOT_FOR_AREA, Spot, type SpotName } from "@/components/art/Spot";
import { Button } from "./button";
import { Skeleton } from "./skeleton";

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
  compact,
  illustration,
  area,
}: {
  title?: ReactNode;
  description?: ReactNode;
  /** Your own icon, shown on the soft shape. Leave out to get a small illustration. */
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
  /** Which small picture to show. Default: the one that suits the page's area. */
  illustration?: SpotName;
  /** Colour family. Default: the area of the current page ("/parent/fees" is marigold). */
  area?: Area;
}) {
  const { t } = useI18n();
  const pathname = usePathname();
  const a = area ?? areaFor(pathname);
  const size = compact ? 76 : 128;
  return (
    <div data-testid="empty-state" className={cn("flex flex-col items-center justify-center text-center", compact ? "gap-1.5 py-3" : "gap-3 py-12", className)}>
      {icon && !illustration ? (
        <Spot area={a} size={size}>
          {icon}
        </Spot>
      ) : (
        <Spot area={a} size={size} name={illustration ?? SPOT_FOR_AREA[a]} />
      )}
      <div className="max-w-sm">
        <p className={cn("font-semibold", !compact && "font-display text-base")}>{title ?? t("common.noData")}</p>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

/**
 * "Nothing matches" for a list that HAS things but none fit the search or filter. Never show
 * the first-time text ("No drivers yet. Add the driver first") here: that would say the list is empty.
 */
export function NoMatchState({ onClear, filterOnly, area, compact, className }: { onClear?: () => void; filterOnly?: boolean; area?: Area; compact?: boolean; className?: string }) {
  const { t } = useI18n();
  return (
    <EmptyState
      area={area}
      compact={compact}
      className={className}
      icon={<SearchX className="h-7 w-7" aria-hidden />}
      title={t("common.noMatchTitle")}
      description={t(filterOnly ? "common.noMatchFilterBody" : "common.noMatchBody")}
      action={
        onClear ? (
          <Button variant="outline" onClick={onClear}>
            {t("common.showEverything")}
          </Button>
        ) : undefined
      }
    />
  );
}

export function ErrorState({ error, onRetry, className }: { error?: ApiError | Error | null; onRetry?: () => void; className?: string }) {
  const { t } = useI18n();
  const status = (error as ApiError | undefined)?.status;
  const network = status === 0;
  const forbidden = status === 403;
  return (
    <div role="alert" className={cn("flex flex-col items-center justify-center gap-3 py-10 text-center", className)}>
      <Spot tone="destructive" size={116} name={network ? "offline" : forbidden ? "locked" : "oops"} />
      <div className="max-w-md">
        <p className="font-display text-base font-semibold">{forbidden ? t("common.forbidden") : t("common.errorTitle")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{network ? t("common.errorBody") : error?.message || t("common.errorBody")}</p>
      </div>
      {onRetry && !forbidden && (
        <Button variant="outline" onClick={onRetry}>
          <RotateCw aria-hidden /> {t("common.retry")}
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
