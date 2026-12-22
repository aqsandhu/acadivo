"use client";

import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { inputClass } from "./input";

/** Search box that reports its value after the user stops typing. */
export function SearchInput({
  value,
  onChange,
  placeholder,
  className,
  delay = 350,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  delay?: number;
}) {
  const { t } = useI18n();
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  useEffect(() => {
    if (local === value) return;
    const h = setTimeout(() => onChange(local), delay);
    return () => clearTimeout(h);
  }, [local]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={cn("relative w-full sm:max-w-xs", className)}>
      <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        aria-label={placeholder ?? t("common.search")}
        value={local}
        onChange={(e) => setLocal(e.target.value)}
        placeholder={placeholder ?? t("common.searchPlaceholder")}
        className={cn(inputClass, "h-10 pe-9 ps-9")}
      />
      {local && (
        <button
          type="button"
          aria-label={t("common.close")}
          onClick={() => {
            setLocal("");
            onChange("");
          }}
          className="absolute end-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
