"use client";

import type { ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal } from "lucide-react";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/** "More" on a row: every choice has words, the risky one is last and red. */
export function RowMenu({ label, children, words }: { label: string; children: ReactNode; /** Always show the word "More" (default: only on wide screens). */ words?: boolean }) {
  const { t } = useI18n();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button size="sm" variant="ghost" aria-label={label}>
          <MoreHorizontal /> <span className={cn(!words && "hidden xl:inline")}>{t("common.more")}</span>
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="z-50 min-w-[220px] rounded-xl border bg-popover p-1.5 shadow-lift">
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function MenuItem({ children, icon, onSelect, danger }: { children: ReactNode; icon: ReactNode; onSelect: () => void; danger?: boolean }) {
  return (
    <DropdownMenu.Item onSelect={onSelect} className={cn("flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none [&_svg]:h-4 [&_svg]:w-4", danger ? "text-destructive data-[highlighted]:bg-destructive/10" : "data-[highlighted]:bg-muted")}>
      {icon} {children}
    </DropdownMenu.Item>
  );
}

/** A thin line before the dangerous choice, so it sits apart. */
export function MenuSeparator() {
  return <DropdownMenu.Separator className="my-1 h-px bg-border" />;
}
