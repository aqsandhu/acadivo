"use client";

import { useState } from "react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { ChipGroup } from "@/components/ui/chips";
import { SearchInput } from "@/components/ui/search-input";

/**
 * Pick specific schools (super admin): search by name/code, tap to select.
 * Selected schools stay visible as chips even when the search changes.
 */
export function SchoolPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [known, setKnown] = useState<Record<string, string>>({});
  const q = useApi<unknown>(E.superAdmin.schools, { limit: 8, search: search || undefined });
  const found = asList<Rec>(q.data, "schools");
  const labels: Record<string, string> = { ...known };
  for (const s of found) labels[String(s.id)] = `${String(s.name)} · ${String(s.code ?? "")}`;
  const ids = Array.from(new Set([...value, ...found.map((s) => String(s.id))]));
  return (
    <div className="space-y-2">
      <SearchInput value={search} onChange={setSearch} placeholder={t("platform.broadcast.schoolsSearch")} />
      <ChipGroup
        label={t("platform.broadcast.schools")}
        value={value}
        onChange={(next) => {
          setKnown((k) => ({ ...k, ...Object.fromEntries(next.map((id) => [id, labels[id] ?? id])) }));
          onChange(next);
        }}
        options={ids.map((id) => ({ value: id, label: labels[id] ?? id }))}
      />
    </div>
  );
}
