"use client";
/**
 * The principal's directory of teachers, students and parents, with search and class filter.
 * The principal runs the school together with the office (same API), so new people can be added and
 * edited here too: a school whose first login is the principal must not be stuck with empty lists.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { GraduationCap, MessageCircle, Phone, Plus, UserCog, UsersRound } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { invalidate, useApi } from "@/lib/api/hooks";
import { asList, classLabel, fullName, pickNum, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { PendingPasswords, PeopleEmpty, PersonSheet, usePendingFilter, usePeopleEditor } from "@/components/feature/admin/People";
import { PeopleExport, PeopleImport } from "@/components/feature/admin/PeopleImportExport";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { shown } from "@/lib/i18n/names";

type Role = "TEACHER" | "STUDENT" | "PARENT";

export function PeopleDirectory({ role }: { role: Role }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [search, setSearch] = useState("");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [page, setPage] = useState(1);
  const [view, setView] = useState<Rec | null>(null);
  useEffect(() => {
    // ?q=… starts with a search (deep links from the quick search and other pages).
    const q0 = new URLSearchParams(window.location.search).get("q");
    if (q0) setSearch(q0);
  }, []);
  const { classOptions, sectionsOf } = useClasses();
  const [pending, showAll] = usePendingFilter();
  const path = role === "TEACHER" ? E.principal.teachers : role === "STUDENT" ? E.principal.students : E.principal.parents;
  const q = useApi<unknown>(path, { page, limit: 25, search: search || undefined, classId: classId || undefined, sectionId: sectionId || undefined });
  const rows = asList<Rec>(q.data, "teachers", "students", "parents");
  // The forms save through the office's API; this list (and the home screen's numbers) reload afterwards.
  const editor = usePeopleEditor(role, () => invalidate(path, E.principal.dashboard, E.schoolAdmin.dashboard));
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("add") === "1") editor.open(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const addLabel = role === "TEACHER" ? t("school.people.addTeacher") : role === "STUDENT" ? t("school.people.addStudent") : t("school.people.addParent");
  const entity = role === "TEACHER" ? "teachers" : role === "STUDENT" ? "students" : "parents";
  const meta = {
    TEACHER: { title: t("school.people.teachersTitle"), sub: t("school.people.teachersSub"), icon: <UserCog /> },
    STUDENT: { title: t("school.people.studentsTitle"), sub: t("school.people.studentsSub"), icon: <GraduationCap /> },
    PARENT: { title: t("school.people.parentsTitle"), sub: t("school.people.parentsSub"), icon: <UsersRound /> },
  }[role];

  const columns: Column<Rec>[] = [
    {
      key: "name",
      header: t("common.name"),
      primary: true,
      cell: (r) => (
        <div className="flex items-center gap-3">
          {/* On phones the avatar stands before the whole row (DataTable `lead`). */}
          <Avatar name={fullName(r)} src={r.avatar as string | undefined} size={40} className="hidden md:inline-flex" />
          <div className="min-w-0">
            <p className="truncate">{fullName(r)}</p>
            <p className="text-[13px] font-normal tabular-nums text-muted-foreground ltr-nums">{String(r.uniqueId ?? "")}</p>
          </div>
        </div>
      ),
    },
  ];
  if (role === "STUDENT") {
    columns.push(
      { key: "class", header: t("common.class"), mobileHidden: true, cell: (r) => classLabel(r.student as Rec) || "—" },
      { key: "roll", header: t("school.people.rollNo"), mobileHidden: true, cell: (r) => <span className="ltr-nums">{pickStr(r, "student.rollNumber") || "—"}</span> },
      // Phone row: "Class 8 – B · Roll no. 118" in one quiet line.
      { key: "classRoll", header: "", className: "hidden", meta: true, cell: (r) => [classLabel(r.student as Rec), pickStr(r, "student.rollNumber") ? `${t("school.people.rollNo")} ${pickStr(r, "student.rollNumber")}` : ""].filter(Boolean).join(" · ") }
    );
  }
  if (role === "TEACHER") {
    columns.push(
      { key: "spec", header: t("school.people.specialization"), meta: true, cell: (r) => shown.subject(pickStr(r, "teacher.specialization")) || "—" },
      { key: "ct", header: t("school.people.classTeacherOf"), cell: (r) => shown.clsSec(pickStr(r, "teacher.assignedClass.name"), pickStr(r, "teacher.assignedSection.name")) || "—" }
    );
  }
  if (role === "PARENT") {
    columns.push({
      key: "children",
      header: t("school.people.children"),
      meta: true,
      cell: (r) => (
        <div className="flex flex-wrap gap-1">
          {asList<Rec>(r.parent?.children).map((c, i) => (
            <Badge key={i} tone="neutral">
              {fullName(c.student?.user as Rec)} {c.student?.class?.name ? `· ${shown.cls(c.student.class.name)}` : ""}
            </Badge>
          ))}
        </div>
      ),
    });
  }
  columns.push(
    { key: "phone", header: t("common.phone"), cell: (r) => <span className="ltr-nums">{String(r.phone ?? "—")}</span>, mobileHidden: true },
    { key: "seen", header: t("school.people.lastSeen"), cell: (r) => (r.lastLoginAt ? f.relative(r.lastLoginAt) : t("platform.users.never")), mobileHidden: true },
    {
      key: "status",
      header: t("common.status"),
      trailing: true,
      // Only the exception is written out; "Active" on every row says nothing.
      cell: (r) => (r.isActive === false ? <Badge tone="danger">{t("common.inactive")}</Badge> : null),
    },
    {
      key: "actions",
      header: "",
      align: "end",
      // On phones the row opens the person's sheet, where "Message" is one of the big buttons.
      mobileHidden: true,
      cell: (r) => (
        <Button asChild size="sm" variant="ghost">
          <Link href={`/messages?with=${encodeURIComponent(String(r.id))}`}>
            <MessageCircle /> {t("school.people.message")}
          </Link>
        </Button>
      ),
    }
  );

  return (
    <div className="page-container">
      <PageHeader
        icon={meta.icon}
        title={meta.title}
        description={meta.sub}
        facts={pending || !q.meta ? undefined : [t(`school.people.fact${role}`, { n: q.meta.total }), role === "STUDENT" && !search && !classId && classOptions.length > 0 && t("school.people.factClasses", { n: classOptions.length })]}
        actions={
          <div className="flex flex-wrap gap-2">
            <PeopleImport entity={entity} />
            <PeopleExport entity={entity} classId={role !== "TEACHER" ? classId || undefined : undefined} />
            <Button onClick={() => editor.open(null)} data-testid="add-person">
              <Plus /> {addLabel}
            </Button>
          </div>
        }
      />
      {pending ? (
        <PendingPasswords onShowAll={showAll} />
      ) : (
      <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        <div className="grid grid-cols-2 gap-2 sm:w-96">
          <Select aria-label={t("common.class")} value={classId} onChange={(e) => { setClassId(e.target.value); setSectionId(""); setPage(1); }} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10" />
          {classId && role !== "TEACHER" && (
            <Select aria-label={t("common.section")} value={sectionId} onChange={(e) => { setSectionId(e.target.value); setPage(1); }} options={sectionsOf(classId)} placeholder={t("comms.compose.allSections")} className="h-10" />
          )}
        </div>
      </div>
      <DataTable rows={q.data ? rows : undefined} loading={q.loading} error={q.error} onRetry={() => void q.reload()} meta={q.meta} onPage={setPage} onRowClick={setView} rowKey={(r) => String(r.id)} columns={columns}
        caption={tx(`enums.role.${role}`)}
        empty={<PeopleEmpty kind={role} filtered={Boolean(search || classId || sectionId)} hasClasses={classOptions.length > 0} base="/principal" onAdd={() => editor.open(null)} />}
        lead={(r) => <Avatar name={fullName(r)} src={r.avatar as string | undefined} size={44} />}
        quick={(r) => {
          // Like a contacts list: one tap to call (a child's parent first) or to write. The principal reads, never edits.
          const phone = (role === "STUDENT" ? asList<Rec>(r.parents).find((p) => p.phone)?.phone : undefined) ?? r.phone;
          const round = "flex h-11 w-11 items-center justify-center rounded-full bg-primary/[.08] text-[hsl(var(--primary-ink))] transition active:scale-95 active:bg-primary/[.16] dark:bg-primary/[.14] [&_svg]:h-5 [&_svg]:w-5";
          return (
            <>
              {phone ? (
                <a href={`tel:${String(phone).replace(/[^\d+]/g, "")}`} className={round} aria-label={`${t("data.people.call")} ${fullName(r)}`} data-testid="row-call">
                  <Phone aria-hidden />
                </a>
              ) : null}
              <Link href={`/messages?with=${encodeURIComponent(String(r.id))}`} className={round} aria-label={`${t("school.people.message")} · ${fullName(r)}`} data-testid="row-message">
                <MessageCircle aria-hidden />
              </Link>
            </>
          );
        }}
      />
      </>
      )}
      {view && role === "STUDENT" && <StudentSheet student={view} onClose={() => setView(null)} onEdit={(r) => { setView(null); editor.open(r); }} />}
      {view && role !== "STUDENT" && (
        <PersonSheet
          kind={role}
          person={view}
          onClose={() => setView(null)}
          onEdit={(r) => { setView(null); editor.open(r); }}
          feesHref="/principal/fees"
          extraFacts={[
            ...(role === "TEACHER" && pickStr(view, "teacher.assignedClass.name") ? [[t("school.people.classTeacherOf"), shown.clsSec(pickStr(view, "teacher.assignedClass.name"), pickStr(view, "teacher.assignedSection.name"))] as [string, string]] : []),
            [t("school.people.lastSeen"), view.lastLoginAt ? f.relative(view.lastLoginAt) : t("platform.users.never")] as [string, string],
          ]}
        />
      )}
      {editor.node}
    </div>
  );
}

/**
 * A student, as the principal needs to see one: whom to ring (the parent), who the class teacher is,
 * this month's attendance and what is still to pay. The list row opens at once; the rest fills in.
 */
function StudentSheet({ student, onClose, onEdit }: { student: Rec; onClose: () => void; onEdit?: (r: Rec) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const id = String(student.id);
  const detail = useApi<Rec>(E.schoolAdmin.student(id));
  const attendance = useApi<Rec>(E.attendance.student(id));
  const fees = useApi<Rec>(E.fee.student(id));
  const classes = useApi<unknown>(E.schoolAdmin.classes, { limit: 100 });
  const sectionId = pickStr(student, "student.section.id", "student.sectionId");
  const section = asList<Rec>(classes.data, "classes").flatMap((c) => asList<Rec>(c.sections)).find((x) => String(x.id) === sectionId);
  const facts: Array<[string, React.ReactNode]> = [];
  if (pickStr(section, "classTeacher.fullName")) facts.push([t("data.people.classTeacher"), pickStr(section, "classTeacher.fullName")]);
  const days = pickNum(attendance.data, "summary.total");
  if (attendance.data && days > 0)
    facts.push([
      t("data.people.attendanceMonth"),
      <span key="att" className="ltr-nums">
        {t("data.people.attendanceDays", { pct: f.percent(pickNum(attendance.data, "summary.percentage")), n: pickNum(attendance.data, "summary.absent") })}
      </span>,
    ]);
  if (fees.data) {
    const due = pickNum(fees.data, "totals.balance");
    facts.push([
      t("data.people.feeBalance"),
      due > 0 ? (
        <span key="fee" className="font-semibold text-[hsl(var(--warning-ink))] ltr-nums">
          {f.money(due)}
        </span>
      ) : (
        t("data.people.feeClear")
      ),
    ]);
  }
  return <PersonSheet kind="STUDENT" person={{ ...student, ...(detail.data ?? {}), parents: asList<Rec>(detail.data?.parents) }} onClose={onClose} onEdit={onEdit} feesHref="/principal/fees" extraFacts={facts} />;
}
