import type { ReactNode } from "react";
import Link from "next/link";
import type { Area } from "@/lib/areas";
import { cn } from "@/lib/utils";
import { AreaIcon } from "./area-icon";

export interface ActionTileProps {
  icon: ReactNode;
  label: ReactNode;
  area: Area;
  href?: string;
  onClick?: () => void;
  /** Small second line, e.g. "2 to check". */
  hint?: ReactNode;
  /** Count bubble on the icon. */
  count?: number;
  testId?: string;
}

/** Big, colour-coded shortcut to a daily job. */
export function ActionTile({ icon, label, area, href, onClick, hint, count, testId }: ActionTileProps) {
  const cls =
    "surface group flex min-h-[112px] w-full flex-col items-center justify-center gap-2.5 px-2 py-4 text-center transition duration-200 hover:-translate-y-0.5 hover:shadow-lift active:translate-y-0 active:scale-[0.98] sm:min-h-[128px]";
  const body = (
    <>
      <span className="relative">
        <AreaIcon area={area} solid size={52}>
          {icon}
        </AreaIcon>
        {!!count && (
          <span className="absolute -end-2 -top-2 flex h-[22px] min-w-[22px] items-center justify-center rounded-full border-2 border-card bg-destructive px-1 text-[11px] font-bold leading-none text-destructive-foreground ltr-nums">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </span>
      <span className="min-w-0 max-w-full">
        <span className="font-display block text-balance text-[13.5px] font-medium leading-tight sm:text-sm">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </>
  );
  return href ? (
    <Link href={href} className={cls} data-testid={testId} onClick={onClick}>
      {body}
    </Link>
  ) : (
    <button type="button" className={cls} data-testid={testId} onClick={onClick}>
      {body}
    </button>
  );
}

/** 3 tiles per row on phones, more on wide screens. */
export function TileGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("stagger grid grid-cols-3 gap-2.5 sm:grid-cols-4 sm:gap-3 xl:grid-cols-6", className)}>{children}</div>;
}
