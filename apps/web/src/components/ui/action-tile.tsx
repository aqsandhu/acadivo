import { Children, Fragment, isValidElement, type ReactNode } from "react";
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

/** A very long single word ("Advertisements") gets slightly smaller letters instead of crossing the tile's edge. */
const longestWord = (label: ReactNode) => (typeof label === "string" ? Math.max(0, ...label.split(/[\s/-]+/).map((w) => w.length)) : 0);

/** Big, colour-coded shortcut to a daily job. */
export function ActionTile({ icon, label, area, href, onClick, hint, count, testId }: ActionTileProps) {
  // The icon sits at the same height in every tile; the label has room for two lines below it,
  // so tiles with a one-line and a two-line label still line up.
  const cls =
    "surface group flex h-full min-h-[112px] w-full flex-col items-center gap-2 px-1.5 pb-3 pt-4 text-center transition duration-200 hover:-translate-y-0.5 hover:shadow-lift active:translate-y-0 active:scale-[0.98] sm:min-h-[128px] sm:gap-2.5 sm:px-2 sm:pt-5";
  const long = longestWord(label);
  const body = (
    <>
      <span className="relative shrink-0">
        <AreaIcon area={area} solid size={52}>
          {icon}
        </AreaIcon>
        {!!count && (
          <span className="absolute -end-2 -top-2 flex h-[22px] min-w-[22px] items-center justify-center rounded-full border-2 border-card bg-destructive px-1 text-[11px] font-bold leading-none text-destructive-foreground ltr-nums">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </span>
      <span className="flex min-w-0 max-w-full flex-1 flex-col justify-center">
        <span
          className={cn(
            "font-display block text-balance break-words font-medium leading-tight [hyphens:none]",
            // The smaller sizes must hold on wide screens too: with 8 tiles in a row on a 1366px laptop a tile
            // has about 100px for its label, and "announcement" at 14px was cut as "announcemen/t".
            long >= 14 ? "text-[11.5px] sm:text-xs" : long >= 11 ? "text-[12.5px] sm:text-[12.5px]" : "text-[13.5px] sm:text-sm"
          )}
        >
          {label}
        </span>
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

const flat = (children: ReactNode): ReactNode[] =>
  Children.toArray(children).flatMap((c) => (isValidElement<{ children?: ReactNode }>(c) && c.type === Fragment ? flat(c.props.children) : [c]));

/**
 * How many of the last tiles sit two-in-a-row on a phone so that no tile is left alone:
 * 3 per row; a remainder of 2 becomes one row of two wide tiles, a remainder of 1 becomes two such rows.
 */
export function wideTail(n: number, perRow = 3): number {
  if (perRow !== 3 || n < 2) return 0;
  const r = n % 3;
  return r === 2 ? 2 : r === 1 ? Math.min(4, n) : 0;
}

/**
 * 3 tiles per row on phones (balanced: never a lonely last tile), more on wide screens.
 * `phone={2}` gives two big tiles per row for short lists.
 */
export function TileGrid({ children, className, phone = 3 }: { children: ReactNode; className?: string; phone?: 2 | 3 }) {
  const items = flat(children);
  const tail = wideTail(items.length, phone);
  return (
    <div className={cn("stagger grid grid-cols-3 gap-2.5 sm:grid-cols-4 sm:gap-3 xl:grid-cols-6", className, "max-sm:grid-cols-6")}>
      {items.map((c, i) => (
        <div key={isValidElement(c) && c.key != null ? c.key : i} className={cn("min-w-0 empty:hidden sm:col-span-1", phone === 2 || i >= items.length - tail ? "max-sm:col-span-3" : "max-sm:col-span-2")}>
          {c}
        </div>
      ))}
    </div>
  );
}
