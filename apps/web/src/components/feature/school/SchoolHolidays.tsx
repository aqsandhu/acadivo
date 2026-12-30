"use client";

/**
 * School settings: the school's dated holidays (Eid, 23 March, winter break).
 * The API's "is there school today?" rule reads them, so on a holiday every role sees
 * "No school today" with the holiday's name and nobody is asked to mark attendance.
 * A holiday never blocks marking: it only changes what the screens say.
 */
import { useMemo, useState } from "react";
import { CalendarHeart, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useI18n, type TKey } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { dayAtNoon } from "@/lib/school-day";
import { cn, todayISODate } from "@/lib/utils";
import { AreaIcon } from "@/components/ui/area-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { DateField } from "@/components/ui/date-field";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toaster";
import { shown } from "@/lib/i18n/names";

export interface Holiday {
  id: string;
  name: string;
  /** yyyy-mm-dd, both ends included. */
  startDate: string;
  endDate: string;
  days: number;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const NAME_MAX = 80;
/** Names offered as one-tap chips in the form (written in the screen's language). */
const QUICK: TKey[] = [
  "school.settings.holidayEidFitr",
  "school.settings.holidayEidAdha",
  "school.settings.holidayWinter",
  "school.settings.holidaySummer",
  "school.settings.holidayPakDay",
  "school.settings.holidayIndependence",
];

/** Rows of GET /school-admin/holidays; anything without a name and two real days is dropped. */
export function readHolidays(data: unknown): Holiday[] {
  return asList<Rec>(data, "holidays")
    .map((r) => {
      const startDate = String(r.startDate ?? "").slice(0, 10);
      const endDate = String(r.endDate ?? startDate).slice(0, 10);
      const days = Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000) + 1;
      return { id: String(r.id ?? ""), name: String(r.name ?? "").trim(), startDate, endDate, days };
    })
    .filter((h) => h.id && h.name && DAY_RE.test(h.startDate) && DAY_RE.test(h.endDate) && h.days >= 1)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** What the form would send, or the first thing still missing (a message key and the field it belongs to). */
export function checkHoliday(form: { name: string; startDate: string; endDate: string }): { field: "name" | "startDate" | "endDate"; key: TKey } | null {
  if (form.name.trim().length < 2) return { field: "name", key: "school.settings.holidayNameRequired" };
  if (!DAY_RE.test(form.startDate)) return { field: "startDate", key: "school.settings.holidayFromRequired" };
  if (form.endDate && form.endDate < form.startDate) return { field: "endDate", key: "school.settings.holidayToBeforeFrom" };
  return null;
}

export function HolidaysPanel() {
  const { t } = useI18n();
  const f = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const q = useApi<unknown>(E.schoolAdmin.holidays);
  const today = todayISODate();
  const all = useMemo(() => readHolidays(q.data), [q.data]);
  const upcoming = all.filter((h) => h.endDate >= today);
  const past = all.filter((h) => h.endDate < today).reverse();

  const [editing, setEditing] = useState<Holiday | "new" | null>(null);
  const [form, setForm] = useState({ name: "", startDate: "", endDate: "" });
  const [problem, setProblem] = useState<ReturnType<typeof checkHoliday>>(null);

  const when = (h: { startDate: string; endDate: string }) =>
    h.startDate === h.endDate
      ? // The weekday helps ("Friday, 5 February"); the year is said only when it is not this year.
        `${f.longDay(dayAtNoon(h.startDate))}${h.startDate.slice(0, 4) === today.slice(0, 4) ? "" : ` ${h.startDate.slice(0, 4)}`}`
      : t("school.settings.holidayRange", { from: h.startDate.slice(0, 4) === h.endDate.slice(0, 4) ? f.dayMonth(dayAtNoon(h.startDate)) : f.date(dayAtNoon(h.startDate)), to: f.date(dayAtNoon(h.endDate)) });

  /** The dashboards and registers carry today's answer: refresh them with the list. */
  const refresh = () => invalidate(E.schoolAdmin.holidays, E.schoolAdmin.dashboard, E.principal.dashboard);

  const save = useMutation(
    () => {
      const body = { name: form.name.trim(), startDate: form.startDate, endDate: form.endDate || form.startDate };
      return editing && editing !== "new" ? api.put<Rec>(E.schoolAdmin.holiday(editing.id), body) : api.post<Rec>(E.schoolAdmin.holidays, body);
    },
    {
      onSuccess: () => {
        toast.success(t("school.settings.holidaySaved", { name: form.name.trim(), when: when({ startDate: form.startDate, endDate: form.endDate || form.startDate }) }));
        setEditing(null);
        refresh();
      },
    }
  );
  const remove = useMutation((h: Holiday) => api.delete(E.schoolAdmin.holiday(h.id)).then(() => h), {
    onSuccess: (h) => {
      toast.success(t("school.settings.holidayDeleted", { name: shown.holiday(h.name) }));
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const open = (h: Holiday | "new") => {
    save.reset();
    setProblem(null);
    setForm(h === "new" ? { name: "", startDate: "", endDate: "" } : { name: h.name, startDate: h.startDate, endDate: h.endDate });
    setEditing(h);
  };

  /** Moving the first day keeps a one-day holiday one day long and never leaves the last day behind it. */
  const setStart = (startDate: string) =>
    setForm((p) => ({ ...p, startDate, endDate: !p.endDate || p.endDate === p.startDate || p.endDate < startDate ? startDate : p.endDate }));

  const submit = () => {
    const missing = checkHoliday(form);
    setProblem(missing);
    if (!missing) void save.run();
  };

  const askDelete = async (h: Holiday) => {
    const yes = await confirm({
      title: t("school.settings.holidayDeleteTitle"),
      body: t("school.settings.holidayDeleteBody", { name: shown.holiday(h.name), when: when(h) }),
      danger: true,
      confirmLabel: t("school.settings.holidayDeleteYes"),
    });
    if (yes) void remove.run(h);
  };

  const row = (h: Holiday, faded?: boolean) => {
    const start = dayAtNoon(h.startDate);
    const now = h.startDate <= today && today <= h.endDate;
    return (
      <li key={h.id} data-testid="holiday-row" className={cn("flex items-center gap-3 py-3", faded && "opacity-70")}>
        <span aria-hidden className={cn("flex min-h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl rtl:py-1.5", "bg-area-marigold/[.12] text-area-marigold", now && "bg-area-marigold/[.2] ring-2 ring-area-marigold/60")}>
          <span className="font-display text-xl font-semibold leading-none ltr-nums">{start.getUTCDate()}</span>
          <span className="mt-1 text-[11.5px] font-medium leading-none rtl:text-[12.5px]">{f.dayMonth(start).replace(/[\d\s]+/g, " ").trim()}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <bdi className="font-semibold leading-snug">{shown.holiday(h.name)}</bdi>
            {now && <Badge tone="warning">{t("school.settings.holidayNow")}</Badge>}
          </span>
          <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">
            {when(h)}
            {h.days > 1 && <> · {t("school.settings.holidayDays", { n: h.days })}</>}
          </span>
        </span>
        <span className="flex shrink-0 gap-1">
          <Button type="button" size="icon" variant="ghost" aria-label={t("school.settings.holidayEditOne", { name: shown.holiday(h.name) })} onClick={() => open(h)} data-testid="holiday-edit">
            <Pencil />
          </Button>
          <Button type="button" size="icon" variant="ghost" aria-label={t("school.settings.holidayDeleteOne", { name: shown.holiday(h.name) })} onClick={() => void askDelete(h)} data-testid="holiday-delete">
            <Trash2 />
          </Button>
        </span>
      </li>
    );
  };

  const addButton = (
    <Button type="button" onClick={() => open("new")} data-testid="holiday-add">
      <Plus /> {t("school.settings.holidayAdd")}
    </Button>
  );
  const fieldError = (field: "name" | "startDate" | "endDate") => (problem?.field === field ? t(problem.key) : save.fieldErrors[field]);

  return (
    <Panel
      title={
        <span className="flex items-center gap-3">
          <AreaIcon area="marigold" size={36}>
            <CalendarHeart />
          </AreaIcon>
          {t("school.settings.holidaysTitle")}
        </span>
      }
      description={t("school.settings.holidaysSub")}
      action={all.length > 0 ? addButton : undefined}
    >
      <div data-testid="holidays-panel">
        {q.initialLoading ? (
          <ListSkeleton rows={3} />
        ) : q.error && !q.data ? (
          <ErrorState error={q.error} onRetry={() => void q.reload()} />
        ) : all.length === 0 ? (
          <EmptyState compact area="marigold" icon={<CalendarHeart />} title={t("school.settings.holidaysEmpty")} description={t("school.settings.holidaysEmptyHint")} action={<div className="pt-2">{addButton}</div>} />
        ) : (
          <>
            {upcoming.length > 0 ? (
              <ul className="-my-1 divide-y" aria-label={t("school.settings.holidayUpcoming")}>
                {upcoming.map((h) => row(h))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t("school.settings.holidaysEmptyHint")}</p>
            )}
            {past.length > 0 && (
              <details className="group mt-3 border-t pt-2">
                <summary className="flex min-h-11 cursor-pointer list-none items-center text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
                  <span className="underline-offset-4 group-open:text-foreground hover:underline">{t("school.settings.holidayPast", { n: f.number(past.length) })}</span>
                </summary>
                <ul className="divide-y">{past.map((h) => row(h, true))}</ul>
              </details>
            )}
          </>
        )}
      </div>

      <Modal
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === "new" ? t("school.settings.holidayAdd") : t("school.settings.holidayEdit")}
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" className="order-2 sm:order-none" onClick={() => setEditing(null)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" form="holiday-form" className="order-1 sm:order-none" loading={save.pending} data-testid="holiday-save">
              {t("common.save")}
            </Button>
          </>
        }
      >
        <form
          id="holiday-form"
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            submit();
          }}
        >
          <FormError message={Object.keys(save.fieldErrors).length ? undefined : save.error?.message} />
          <Field label={t("school.settings.holidayName")} error={fieldError("name")}>
            <Input name="name" autoComplete="off" maxLength={NAME_MAX} placeholder={t("school.settings.holidayNamePlaceholder")} value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
          </Field>
          <div role="group" aria-label={t("school.settings.holidayQuick")} className="-mt-1 flex flex-wrap gap-2">
            {QUICK.map((k) => {
              const label = t(k);
              const on = form.name.trim() === label;
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setForm((p) => ({ ...p, name: label }))}
                  className={cn(
                    "min-h-9 rounded-full border px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    on ? "border-primary bg-primary/[.1] text-[hsl(var(--primary-ink))]" : "bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <FormGrid>
            <Field label={t("school.settings.holidayFrom")} error={fieldError("startDate")}>
              <DateField name="startDate" value={form.startDate} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field label={t("school.settings.holidayTo")} hint={t("school.settings.holidayToHint")} error={fieldError("endDate")}>
              <DateField name="endDate" min={form.startDate || undefined} value={form.endDate} onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))} />
            </Field>
          </FormGrid>
        </form>
      </Modal>
      {dialog}
    </Panel>
  );
}
