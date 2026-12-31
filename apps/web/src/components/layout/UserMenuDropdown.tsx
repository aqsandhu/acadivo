"use client";
/** The account menu (Radix dropdown). Loaded lazily by AppShell's UserMenu — see lib/lazy.ts. */
import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { LogOut, ShieldCheck, UserRound } from "lucide-react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Avatar } from "@/components/ui/avatar";
import { UserMenuButton } from "./UserMenuButton";

export function UserMenuDropdown({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  if (!user) return null;
  const name = `${user.firstName} ${user.lastName}`.trim();
  return (
    <DropdownMenu.Root defaultOpen={defaultOpen}>
      <DropdownMenu.Trigger asChild>
        <UserMenuButton />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} className="z-50 min-w-[240px] rounded-2xl border bg-popover p-1.5 text-popover-foreground shadow-lift outline-none animate-in fade-in zoom-in-95 focus-visible:ring-0 focus-visible:ring-offset-0">
          <div className="flex items-center gap-3 px-2.5 py-2.5">
            <Avatar name={name} src={user.avatar} size={40} />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-semibold">{name}</p>
              <p className="truncate text-xs text-muted-foreground ltr-nums">{user.uniqueId}</p>
            </div>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item asChild>
            <Link href="/profile" className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium outline-none data-[highlighted]:bg-muted">
              <UserRound className="h-4 w-4" /> {t("nav.profile")}
            </Link>
          </DropdownMenu.Item>
          {user.role === "SUPER_ADMIN" && (
            <DropdownMenu.Item asChild>
              <Link href="/profile#two-step" className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium outline-none data-[highlighted]:bg-muted">
                <ShieldCheck className="h-4 w-4" /> {t("comms.profile.security")}
              </Link>
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item
            onSelect={() => void logout()}
            className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-2.5 text-sm font-medium text-destructive outline-none data-[highlighted]:bg-destructive/10"
          >
            <LogOut className="h-4 w-4 rtl:-scale-x-100" /> {t("nav.logout")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
