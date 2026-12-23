"use client";
/** Read-only directory for the principal: teachers, students or parents, with search and class filter. */
import { useState } from "react";
import Link from "next/link";
import { GraduationCap, MessageCircle, UserCog, UsersRound } from "lucide-react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, classLabel, fullName, pickStr } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useClasses } from "@/lib/hooks/school";
import { useI18n } from "@/lib/i18n/I18nProvider";
import { useFormat } from "@/lib/i18n/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { PeopleExport } from "@/components/feature/admin/PeopleImportExport";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";

type Role = "TEACHER" | "STUDENT" | "PARENT";

export function PeopleDirectory({ role }: { role: Role }) {
  const { t, tx } = useI18n();
  const f = useFormat();
  const [search, setSearch] = useState("");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [page, setPage] = useState(1);
  const { classOptions, sectionsOf } = useClasses();
  const path = role === "TEACHER" ? E.principal.teachers : role === "STUDENT" ? E.principal.students : E.principal.parents;
  const q = useApi<unknown>(path, { page, limit: 25, search: search || undefined, classId: classId || undefined, sectionId: sectionId || undefined });
  const rows = asList<Rec>(q.data, "teachers", "students", "parents");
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
          <Avatar name={fullName(r)} src={r.avatar as string | undefined} size={36} />
          <div className="min-w-0">
            <p className="truncate font-medium">{fullName(r)}</p>
            <p className="font-mono text-xs text-muted-foreground ltr-nums">{String(r.uniqueId ?? "")}</p>
          </div>
        </div>
      ),
    },
  ];
  if (role === "STUDENT") {
    columns.push(
      { key: "class", header: t("common.class"), cell: (r) => classLabel(r.student as Rec) || "—" },
      { key: "roll", header: t("school.people.rollNo"), cell: (r) => <span className="ltr-nums">{pickStr(r, "student.rollNumber") || "—"}</span> }
    );
  }
  if (role === "TEACHER") {
    columns.push(
      { key: "spec", header: t("school.people.specialization"), cell: (r) => pickStr(r, "teacher.specialization") || "—" },
      { key: "ct", header: t("school.people.classTeacherOf"), cell: (r) => [pickStr(r, "teacher.assignedClass.name"), pickStr(r, "teacher.assignedSection.name")].filter(Boolean).join(" – ") || "—" }
    );
  }
  if (role === "PARENT") {
    columns.push({
      key: "children",
      header: t("school.people.children"),
      cell: (r) => (
        <div className="flex flex-wrap gap-1">
          {asList<Rec>(r.parent?.children).map((c, i) => (
            <Badge key={i} tone="neutral">
              {fullName(c.student?.user as Rec)} {c.student?.class?.name ? `· ${c.student.class.name}` : ""}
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
      cell: (r) => <Badge tone={r.isActive === false ? "danger" : "success"}>{r.isActive === false ? t("common.inactive") : t("common.active")}</Badge>,
    },
    {
      key: "actions",
      header: "",
      align: "end",
      cell: (r) => (
        <Button asChild size="sm" variant="outline">
          <Link href={`/messages?with=${encodeURIComponent(String(r.id))}`}>
            <MessageCircle /> {t("school.people.message")}
          </Link>
        </Button>
      ),
    }
  );

  return (
    <div className="page-container">
      <PageHeader icon={meta.icon} title={meta.title} description={meta.sub} actions={<PeopleExport entity={role === "TEACHER" ? "teachers" : role === "STUDENT" ? "students" : "parents"} classId={role !== "TEACHER" ? classId || undefined : undefined} />} />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
        <div className="grid grid-cols-2 gap-2 sm:w-96">
          <Select aria-label={t("common.class")} value={classId} onChange={(e) => { setClassId(e.target.value); setSectionId(""); setPage(1); }} options={classOptions} placeholder={t("school.people.allClasses")} className="h-10" />
          {classId && role !== "TEACHER" && (
            <Select aria-label={t("common.section")} value={sectionId} onChange={(e) => { setSectionId(e.target.value); setPage(1); }} options={sectionsOf(classId)} placeholder={t("comms.compose.allSections")} className="h-10" />
          )}
        </div>
      </div>
      <DataTable rows={q.data ? rows : undefined} loading={q.loading} error={q.error} onRetry={() => void q.reload()} meta={q.meta} onPage={setPage} rowKey={(r) => String(r.id)} columns={columns} caption={tx(`enums.role.${role}`)} />
    </div>
  );
}
