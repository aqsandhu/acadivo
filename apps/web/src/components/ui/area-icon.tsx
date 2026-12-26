import type { ReactNode } from "react";
import { AREA, type Area } from "@/lib/areas";
import { cn } from "@/lib/utils";

/** Icon tile in the colour of its area. solid: home tiles; soft: lists, menus, headers. */
export function AreaIcon({ area = "pine", solid, size = 44, children, className }: { area?: Area; solid?: boolean; size?: number; children: ReactNode; className?: string }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.29) }}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center [&_svg]:h-[48%] [&_svg]:w-[48%]",
        solid ? cn(AREA[area].solid, "text-area-on shadow-tile") : cn(AREA[area].soft, AREA[area].text),
        className
      )}
    >
      {solid && <span className="absolute inset-0 rounded-[inherit] bg-gradient-to-br from-white/25 via-white/5 to-transparent" />}
      <span className="relative contents">{children}</span>
    </span>
  );
}
