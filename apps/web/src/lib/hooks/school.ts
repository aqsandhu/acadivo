"use client";
/** Shared lookups (classes, sections, subjects, teachers, children) used by many forms. */
import { useMemo } from "react";
import { E } from "@/lib/api/endpoints";
import { useApi } from "@/lib/api/hooks";
import { asList, fullName, userIdOf } from "@/lib/api/normalize";
import type { Rec } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import type { Option } from "@/components/ui/select";
import { className, displayLocale, shown } from "@/lib/i18n/names";

export interface SectionOpt {
  id: string;
  name: string;
  /** Students on roll, when the list says so (undefined = unknown, never treated as empty). */
  students?: number;
}
export interface ClassOpt {
  id: string;
  name: string;
  grade?: string;
  sections: SectionOpt[];
  /** Teacher view: subjects this teacher teaches in this class. */
  subjects?: { id: string; name: string; sectionId?: string }[];
}

/** Build a class list from either Class records or TeacherSubject assignment rows. */
export function normalizeClasses(data: unknown): ClassOpt[] {
  const map = new Map<string, ClassOpt>();
  const rows = asList<Rec>(data, "classes", "assignments", "subjects");
  for (const r of rows) {
    // Teacher /teacher/classes rows: { classId, className, sectionId, sectionName, subjects[] }
    if (r.classId && r.className !== undefined && !r.class) {
      const id = String(r.classId);
      const entry = map.get(id) ?? { id, name: String(r.className), grade: r.grade as string | undefined, sections: [], subjects: [] };
      const sid = r.sectionId ? String(r.sectionId) : "";
      if (sid && !entry.sections.some((x) => x.id === sid)) entry.sections.push({ id: sid, name: String(r.sectionName ?? sid) });
      for (const sub of asList<Rec>(r.subjects)) {
        entry.subjects!.push({ id: String(sub.id), name: String(sub.name ?? ""), sectionId: sid || undefined });
      }
      map.set(id, entry);
      continue;
    }
    const isAssignment = !!r.class && typeof r.class === "object";
    const cls = (isAssignment ? r.class : r) as Rec;
    const id = String(cls.id ?? r.classId ?? "");
    if (!id) continue;
    const entry = map.get(id) ?? { id, name: String(cls.name ?? cls.grade ?? id), grade: cls.grade as string | undefined, sections: [], subjects: [] };
    const sections = isAssignment ? (r.section ? [r.section as Rec] : []) : asList<Rec>(cls.sections);
    for (const s of sections) {
      const sid = String(s.id ?? "");
      const count = s.studentCount ?? (s._count as Rec | undefined)?.students;
      if (sid && !entry.sections.some((x) => x.id === sid)) entry.sections.push({ id: sid, name: String(s.name ?? sid), ...(typeof count === "number" ? { students: count } : {}) });
    }
    if (isAssignment && r.subject) {
      const sub = r.subject as Rec;
      entry.subjects!.push({ id: String(sub.id ?? r.subjectId), name: String(sub.name ?? ""), sectionId: (r.section as Rec | undefined)?.id as string | undefined });
    }
    map.set(id, entry);
  }
  // Teacher dashboards may also expose the class they are class-teacher of
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export function useClasses() {
  const { user } = useAuth();
  const path = !user ? null : user.role === "TEACHER" ? E.teacher.classes : user.role === "ADMIN" ? E.schoolAdmin.classes : user.role === "PRINCIPAL" ? E.principal.classes : null;
  const q = useApi<unknown>(path, { limit: 100 });
  const classes = useMemo(() => normalizeClasses(q.data), [q.data]);
  const locale = displayLocale();
  const classOptions: Option[] = useMemo(() => classes.map((c) => ({ value: c.id, label: className(c.name, locale) })), [classes, locale]);
  const sectionsOf = (classId: string): Option[] => (classes.find((c) => c.id === classId)?.sections ?? []).map((s) => ({ value: s.id, label: shown.section(s.name) }));
  return { ...q, classes, classOptions, sectionsOf };
}

export function useSubjects() {
  const { user } = useAuth();
  const q = useApi<unknown>(user && (user.role === "ADMIN" || user.role === "PRINCIPAL") ? E.schoolAdmin.subjects : null, { limit: 100 });
  const subjects = asList<Rec>(q.data, "subjects");
  return { ...q, subjects, subjectOptions: subjects.map((s) => ({ value: String(s.id), label: `${shown.subject(s.name)}${s.code ? ` (${s.code})` : ""}` })) as Option[] };
}

export function useTeachersList() {
  const { user } = useAuth();
  const path = !user ? null : user.role === "PRINCIPAL" ? E.principal.teachers : user.role === "ADMIN" ? E.schoolAdmin.teachers : null;
  const q = useApi<unknown>(path, { limit: 100 });
  const teachers = asList<Rec>(q.data, "teachers");
  return {
    ...q,
    teachers,
    teacherOptions: teachers.map((tr) => ({ value: userIdOf(tr), label: `${fullName(tr)}${tr.user?.uniqueId || tr.uniqueId ? ` · ${tr.user?.uniqueId ?? tr.uniqueId}` : ""}` })) as Option[],
  };
}

/** A parent's children (for the child switcher). */
export function useChildren() {
  const { user } = useAuth();
  const q = useApi<unknown>(user?.role === "PARENT" ? E.parent.children : null);
  const children = asList<Rec>(q.data, "children").map((c) => {
    const s = (c.student as Rec) ?? c;
    return { ...s, id: userIdOf(s), name: fullName(s), relation: c.relation } as Rec & { id: string; name: string };
  });
  return { ...q, children };
}
