"use client";
/**
 * Alumni network console for the principal and the administration: move students to alumni,
 * post events and news, review alumni job posts, approve mentorship requests.
 */
import { useUrlTab } from "@/lib/hooks/useUrlTab";
import { useMemo, useState } from "react";
import { Check, ChevronRight, ClipboardCheck, GraduationCap, HeartHandshake, Megaphone, Pencil, Plus, Trash2, Undo2, Users, X } from "lucide-react";
import { api } from "@/lib/api/client";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi, useMutation } from "@/lib/api/hooks";
import { asList, fullName, uniqueIdOf, userIdOf } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useFormat } from "@/lib/i18n/format";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { Badge } from "@/components/ui/badge";
import { AreaIcon } from "@/components/ui/area-icon";
import { Button } from "@/components/ui/button";
import { ChipGroup } from "@/components/ui/chips";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { Field, FormError, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toaster";
import { Byline, NoteDialog, PostFeed, PostForm, RequestList, str } from "./AlumniParts";

type Tab = "members" | "posts" | "review" | "mentorship";

export function AlumniStaff() {
  const { t } = useI18n();
  const [tab, setTab] = useUrlTab<Tab>("members", ["members", "posts", "review", "mentorship"]);
  const pending = useApi<Rec[]>(E.alumni.posts, { status: "PENDING", limit: 1 });
  const waiting = useApi<Rec[]>(E.alumni.requests, { status: "PENDING_ADMIN", limit: 1 });
  const nPosts = pending.meta?.total ?? 0;
  const nRequests = waiting.meta?.total ?? 0;
  return (
    <div className="page-container">
      <PageHeader icon={<GraduationCap />} title={t("alumni.title")} description={t("alumni.subStaff")} />
      {/* What waits for the office, said plainly; each row opens its tab. */}
      {(nPosts > 0 || nRequests > 0) && (
        <ul className="surface mb-5 divide-y overflow-hidden" data-testid="alumni-needs-you">
          {[
            ...(nPosts > 0 ? [{ tab: "review" as Tab, area: "rose" as const, icon: <ClipboardCheck />, title: t("alumni.staff.postsWaiting", { n: nPosts }) }] : []),
            ...(nRequests > 0 ? [{ tab: "mentorship" as Tab, area: "coral" as const, icon: <HeartHandshake />, title: t("alumni.staff.requestsWaiting", { n: nRequests }) }] : []),
          ].map((x) => (
            <li key={x.tab}>
              <button type="button" onClick={() => setTab(x.tab)} className="flex min-h-[60px] w-full items-center gap-3 p-3.5 text-start transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <AreaIcon area={x.area} size={40}>
                  {x.icon}
                </AreaIcon>
                <span className="min-w-0 flex-1 font-medium leading-snug">{x.title}</span>
                <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-primary">
                  {t("alumni.staff.review")} <ChevronRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Tabs
        className="mb-5"
        label={t("alumni.title")}
        value={tab}
        onChange={setTab}
        items={[
          { value: "members", label: t("alumni.tabs.members"), icon: <Users /> },
          { value: "posts", label: t("alumni.tabs.posts"), icon: <Megaphone /> },
          { value: "review", label: t("alumni.tabs.review"), count: pending.meta?.total || undefined },
          { value: "mentorship", label: t("alumni.tabs.mentorship"), count: waiting.meta?.total || undefined },
        ]}
      />
      {tab === "members" && <MembersTab />}
      {tab === "posts" && <PostsTab />}
      {tab === "review" && <ReviewTab />}
      {tab === "mentorship" && <RequestList />}
    </div>
  );
}

function MembersTab() {
  const { t, tx } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [q, setQ] = useState("");
  const [batch, setBatch] = useState("");
  const [page, setPage] = useState(1);
  const [move, setMove] = useState(false);
  const batches = useApi<Rec[]>(E.alumni.batches);
  const members = useApi<Rec[]>(E.alumni.members, { q: q || undefined, batch: batch || undefined, page, limit: 25 });
  const revert = async (r: Rec) => {
    if (!(await confirm({ title: t("alumni.members.revert"), body: t("alumni.members.revertConfirm"), confirmLabel: t("common.confirm") }))) return;
    try {
      await api.post(E.alumni.revert(str(r.id)), {});
      toast.success(t("common.savedOk"));
      invalidate(E.alumni.members, E.alumni.batches, E.schoolAdmin.students);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap gap-3">
          <SearchInput
            value={q}
            onChange={(v) => {
              setQ(v);
              setPage(1);
            }}
            className="w-full sm:w-64"
          />
          <div className="w-full sm:w-48">
            <Select
              aria-label={t("alumni.batch")}
              value={batch}
              onChange={(e) => {
                setBatch(e.target.value);
                setPage(1);
              }}
              options={(batches.data ?? []).map((b) => ({ value: str(b.batchYear), label: `${str(b.batchYear)} (${str(b.count)})` }))}
              placeholder={t("alumni.allBatches")}
            />
          </div>
        </div>
        <Button onClick={() => setMove(true)}>
          <GraduationCap /> {t("alumni.members.move")}
        </Button>
      </div>
      <DataTable
        rows={members.data}
        loading={members.loading}
        error={members.error}
        onRetry={() => void members.reload()}
        meta={members.meta}
        onPage={setPage}
        rowKey={(r) => str(r.id)}
        empty={
          <EmptyState
            area="indigo"
            icon={<GraduationCap className="h-7 w-7" aria-hidden />}
            title={t("alumni.members.none")}
            description={t("alumni.members.noneHint")}
            action={
              <Button onClick={() => setMove(true)}>
                <GraduationCap /> {t("alumni.members.move")}
              </Button>
            }
          />
        }
        columns={[
          {
            key: "name",
            header: t("common.name"),
            primary: true,
            cell: (r) => (
              <div>
                <span className="font-medium">{str(r.name)}</span>
                <span className="block text-xs text-muted-foreground ltr-nums">{str(r.uniqueId)}</span>
              </div>
            ),
          },
          { key: "batch", header: t("alumni.batch"), cell: (r) => <span className="ltr-nums">{str(r.batchYear)}</span> },
          { key: "reason", header: t("alumni.members.reason"), mobileHidden: true, cell: (r) => tx(`alumni.members.${r.reason}`, str(r.reason)) },
          { key: "class", header: t("alumni.members.lastClass"), mobileHidden: true, cell: (r) => str(r.lastClassName) || "—" },
          { key: "now", header: t("alumni.profile.occupation"), mobileHidden: true, cell: (r) => [r.occupation, r.currentCity].filter(Boolean).map(str).join(" · ") || "—" },
          {
            key: "listed",
            header: t("alumni.navDirectory"),
            cell: (r) => <Badge tone={(r.privacy as Rec | undefined)?.showInDirectory ? "success" : "neutral"}>{(r.privacy as Rec | undefined)?.showInDirectory ? t("alumni.members.listed") : t("alumni.members.notListed")}</Badge>,
          },
          {
            key: "actions",
            header: "",
            align: "end",
            cell: (r) => (
              // Words, not a lone arrow: on a phone nobody can hover to learn what the icon does.
              <Button size="sm" variant="ghost" title={t("alumni.members.revert")} onClick={() => void revert(r)}>
                <Undo2 /> {t("alumni.members.revert")}
              </Button>
            ),
          },
        ]}
      />
      {move && <MoveStudents onClose={() => setMove(false)} />}
      {dialog}
    </>
  );
}

function MoveStudents({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { classOptions } = useClasses();
  const [classId, setClassId] = useState("");
  const [batchYear, setBatchYear] = useState(String(new Date().getFullYear()));
  const [reason, setReason] = useState("GRADUATED");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const students = useApi<unknown>(classId ? E.schoolAdmin.students : null, { classId, limit: 200, status: "active", sortBy: "rollNumber" });
  const rows = useMemo(() => asList<Rec>(students.data, "students").map((s) => ({ id: userIdOf(s), name: fullName(s), uniqueId: uniqueIdOf(s) })), [students.data]);
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const m = useMutation(() => api.post<Rec>(E.alumni.graduate, { studentIds: [...picked], batchYear: Number(batchYear), reason }), {
    onSuccess: (res) => {
      const data = (((res as { data?: Rec } | undefined)?.data ?? res) ?? {}) as { converted?: unknown[]; skipped?: unknown[] };
      toast.success(t("alumni.members.moved", { n: data.converted?.length ?? 0 }));
      if (data.skipped?.length) toast.error(t("alumni.members.skipped", { n: data.skipped.length }));
      invalidate(E.alumni.members, E.alumni.batches, E.schoolAdmin.students, E.transport.assignments);
      onClose();
    },
  });
  return (
    <Modal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t("alumni.members.move")}
      description={t("alumni.members.moveHint")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={m.pending} disabled={picked.size === 0 || !/^\d{4}$/.test(batchYear)} onClick={() => void m.run()}>
            {t("alumni.members.move")} ({picked.size})
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={m.error?.message} />
        <FormGrid cols={3}>
          <Field label={t("common.class")}>
            <Select
              value={classId}
              onChange={(e) => {
                setClassId(e.target.value);
                setPicked(new Set());
              }}
              options={classOptions}
              placeholder={t("common.selectClass")}
            />
          </Field>
          <Field label={t("alumni.members.batchYear")} error={m.fieldErrors.batchYear}>
            <Input type="number" inputMode="numeric" min={1950} max={2100} value={batchYear} onChange={(e) => setBatchYear(e.target.value)} />
          </Field>
          <Field label={t("alumni.members.reason")}>
            <Select value={reason} onChange={(e) => setReason(e.target.value)} options={[{ value: "GRADUATED", label: t("alumni.members.GRADUATED") }, { value: "LEFT", label: t("alumni.members.LEFT") }]} />
          </Field>
        </FormGrid>
        {classId && (
          <fieldset className="space-y-2">
            <legend className="flex w-full items-center justify-between text-sm font-semibold">
              <span>
                {t("alumni.members.pick")} · {t("alumni.members.selected", { n: picked.size })}
              </span>
              <Button type="button" size="sm" variant="ghost" disabled={rows.length === 0} onClick={() => setPicked(picked.size === rows.length ? new Set() : new Set(rows.map((r) => r.id)))}>
                {t("alumni.members.selectAll")}
              </Button>
            </legend>
            {students.initialLoading ? (
              <p className="py-4 text-sm text-muted-foreground">{t("common.loading")}</p>
            ) : rows.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">{t("common.noResults")}</p>
            ) : (
              <ul className="max-h-72 divide-y overflow-y-auto rounded-xl border">
                {rows.map((r) => (
                  <li key={r.id}>
                    <label className="flex cursor-pointer items-center gap-3 p-3 text-sm hover:bg-muted/50">
                      <Checkbox checked={picked.has(r.id)} onChange={() => toggle(r.id)} />
                      <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                      <span className="text-xs text-muted-foreground ltr-nums">{r.uniqueId}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>
        )}
      </div>
    </Modal>
  );
}

function usePostActions() {
  const { t } = useI18n();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const remove = async (post: Rec) => {
    if (!(await confirm({ title: t("alumni.post.deleteConfirm"), body: str(post.title), danger: true, confirmLabel: t("common.delete") }))) return;
    try {
      await api.delete(E.alumni.post(str(post.id)));
      toast.success(t("common.deletedOk"));
      invalidate(E.alumni.posts);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return { remove, dialog };
}

function PostsTab() {
  const { t, tx } = useI18n();
  const fmt = useFormat();
  const [kind, setKind] = useState("");
  const [edit, setEdit] = useState<Rec | null | undefined>(undefined);
  const [rsvps, setRsvps] = useState<Rec | null>(null);
  const { remove, dialog } = usePostActions();
  const attendees = useApi<{ counts: Rec; items: Rec[] }>(rsvps ? E.alumni.rsvps(str(rsvps.id)) : null);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <ChipGroup single label={t("alumni.post.kind")} value={[kind]} onChange={(v) => setKind(v[0] ?? "")} options={[{ value: "", label: t("common.all") }, ...["EVENT", "NEWS", "JOB", "INTERNSHIP"].map((k) => ({ value: k, label: tx(`alumni.post.${k}`, k) }))]} />
        <Button onClick={() => setEdit(null)}>
          <Plus /> {t("alumni.post.add")}
        </Button>
      </div>
      <PostFeed
        query={{ kind: kind || undefined, status: "APPROVED" }}
        canDiscuss
        empty={
          <EmptyState
            illustration="plane"
            area="indigo"
            title={t("alumni.post.none")}
            description={t("alumni.staff.noPostsHint")}
            action={
              <Button onClick={() => setEdit(null)}>
                <Plus /> {t("alumni.post.add")}
              </Button>
            }
          />
        }
        actionsFor={(p) => (
          <>
            {p.kind === "EVENT" && (
              <Button size="icon-sm" variant="ghost" aria-label={t("alumni.post.rsvps")} title={t("alumni.post.rsvps")} onClick={() => setRsvps(p)}>
                <Users />
              </Button>
            )}
            <Button size="icon-sm" variant="ghost" aria-label={t("common.edit")} onClick={() => setEdit(p)}>
              <Pencil />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label={t("common.delete")} onClick={() => void remove(p)}>
              <Trash2 />
            </Button>
          </>
        )}
      />
      {edit !== undefined && <PostForm post={edit} kinds={["EVENT", "NEWS", "JOB", "INTERNSHIP"]} onClose={() => setEdit(undefined)} />}
      {rsvps && (
        <Modal open onOpenChange={(o) => !o && setRsvps(null)} title={t("alumni.post.rsvps")} description={str(rsvps.title)}>
          {!attendees.data ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{attendees.error ? attendees.error.message : t("common.loading")}</p>
          ) : attendees.data.items.length === 0 ? (
            <EmptyState compact />
          ) : (
            <ul className="divide-y">
              {attendees.data.items.map((a) => (
                <li key={str(a.userId)} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{str(a.name)}</p>
                    <Byline parts={[a.batchYear ? t("alumni.batchOf", { year: str(a.batchYear) }) : null, fmt.relative(a.at)]} />
                  </div>
                  <Badge tone={a.status === "GOING" ? "success" : a.status === "MAYBE" ? "warning" : "neutral"}>{tx(`alumni.post.${a.status}`, str(a.status))}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
      {dialog}
    </>
  );
}

function ReviewTab() {
  const { t } = useI18n();
  const [decide, setDecide] = useState<{ post: Rec; decision: "APPROVED" | "REJECTED" } | null>(null);
  return (
    <>
      <PostFeed
        query={{ status: "PENDING" }}
        canDiscuss={false}
        empty={<EmptyState illustration="done" area="leaf" title={t("alumni.post.noneReview")} description={t("alumni.staff.noReviewHint")} />}
        decisionFor={(p) => (
          <>
            <Button variant="outline" className="min-h-[48px] sm:order-1" onClick={() => setDecide({ post: p, decision: "REJECTED" })}>
              <X aria-hidden /> {t("alumni.post.reject")}
            </Button>
            <Button className="min-h-[48px] sm:order-2" onClick={() => setDecide({ post: p, decision: "APPROVED" })}>
              <Check aria-hidden /> {t("alumni.post.approve")}
            </Button>
          </>
        )}
      />
      {decide && (
        <NoteDialog
          title={decide.decision === "APPROVED" ? t("alumni.post.approve") : t("alumni.post.reject")}
          label={t("alumni.post.note")}
          confirmLabel={decide.decision === "APPROVED" ? t("alumni.post.approve") : t("alumni.post.reject")}
          onClose={() => setDecide(null)}
          onSubmit={(note) => api.post(E.alumni.moderate(str(decide.post.id)), { decision: decide.decision, note: note || null })}
          refresh={[E.alumni.posts]}
        />
      )}
    </>
  );
}
