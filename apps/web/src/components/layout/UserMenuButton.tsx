"use client";
import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { useAuth } from "@/lib/auth/AuthProvider";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Avatar } from "@/components/ui/avatar";

/** Avatar + name button that opens the account menu (also the dropdown's trigger). */
export const UserMenuButton = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<"button">>(function UserMenuButton(props, ref) {
  const { user } = useAuth();
  const { t } = useI18n();
  if (!user) return null;
  const name = `${user.firstName} ${user.lastName}`.trim();
  return (
    <button ref={ref} type="button" aria-label={t("shell.userMenu")} className="flex min-h-11 min-w-11 items-center justify-center gap-2.5 rounded-full transition-colors hover:bg-muted lg:rounded-2xl lg:py-1 lg:pe-3 lg:ps-1.5" {...props}>
      <Avatar name={name} src={user.avatar} size={36} />
      <span className="hidden min-w-0 text-start leading-tight lg:block">
        <span className="block max-w-[160px] truncate text-sm font-semibold">{name}</span>
        <span className="block text-xs text-muted-foreground">{t(`enums.role.${user.role}` as never)}</span>
      </span>
    </button>
  );
});
