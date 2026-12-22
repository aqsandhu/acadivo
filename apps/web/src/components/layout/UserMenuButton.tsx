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
    <button ref={ref} type="button" aria-label={t("shell.userMenu")} className="flex items-center gap-2 rounded-full p-0.5 hover:bg-muted sm:rounded-lg sm:p-1.5 sm:pe-3" {...props}>
      <Avatar name={name} src={user.avatar} size={34} />
      <span className="hidden min-w-0 text-start leading-tight lg:block">
        <span className="block max-w-[160px] truncate text-sm font-semibold">{name}</span>
        <span className="block text-xs text-muted-foreground">{t(`enums.role.${user.role}` as never)}</span>
      </span>
    </button>
  );
});
