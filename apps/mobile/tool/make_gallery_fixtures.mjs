// Records real API answers for the picture tests (test/design_gallery_test.dart and
// test/class_life_gallery_test.dart), from a running API with the seeded demo data:
//   node tool/make_gallery_fixtures.mjs http://localhost:5000/api/v1 /tmp/fx
//   → /tmp/fx/home/<role>.json   (ACADIVO_FIXTURES for design_gallery_test)
//   → /tmp/fx/class/<role>.json  (ACADIVO_FIXTURES for class_life_gallery_test)
import { mkdirSync, writeFileSync } from "node:fs";

const [base, out] = process.argv.slice(2);
if (!base || !out) throw new Error("usage: make_gallery_fixtures.mjs <api base> <folder>");
const password = process.env.ACADIVO_DEMO_PASSWORD ?? "Acadivo@123";

async function login(uniqueId) {
  const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ uniqueId, password }) });
  const j = await r.json();
  if (!r.ok) throw new Error(`login ${uniqueId}: ${r.status} ${JSON.stringify(j)}`);
  const token = j.data.accessToken ?? j.data.tokens?.accessToken;
  return {
    user: j.data.user,
    get: async (path) => {
      const res = await fetch(base + path, { headers: { authorization: `Bearer ${token}` } });
      const body = await res.json();
      if (!res.ok) throw new Error(`GET ${path} (${uniqueId}): ${res.status} ${JSON.stringify(body)}`);
      return body;
    },
  };
}
const save = (dir, name, value) => {
  mkdirSync(`${out}/${dir}`, { recursive: true });
  writeFileSync(`${out}/${dir}/${name}.json`, JSON.stringify(value));
};
const list = (v) => (Array.isArray(v) ? v : (Object.values(v ?? {}).find(Array.isArray) ?? []));

const ids = {
  student: ["STD-LHR001-0001", "/student/dashboard"],
  parent: ["PRT-LHR001-0001", "/parent/dashboard"],
  teacher: ["TCH-LHR001-0001", "/teacher/dashboard"],
  principal: ["PRN-LHR001-0001", "/principal/dashboard"],
  admin: ["ADM-LHR001-0001", "/school-admin/dashboard"],
  super: ["SA-0001", "/super-admin/dashboard"],
};
const s = {};
for (const [role, [id, dashboard]] of Object.entries(ids)) {
  s[role] = await login(id);
  save("home", role, await s[role].get(dashboard));
}

/** Every answer is stored under "path?sorted=query" and, with ids masked, under the plain path. */
async function record(role, paths) {
  const fx = { "#user": s[role].user };
  for (const p of paths) {
    const body = await s[role].get(p);
    fx[p] = body;
    const plain = p.split("?")[0].replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "*");
    fx[plain] ??= body;
  }
  return fx;
}

const studentHw = list((await s.student.get("/student/homework?status=all")).data);
const results = list((await s.student.get("/student/results")).data);
save("class", "student", await record("student", [
  "/student/dashboard", "/student/timetable", "/student/attendance", "/student/homework?status=all", "/student/homework",
  ...studentHw.slice(0, 1).map((h) => `/homework/${h.id}`),
  "/student/results", ...results.slice(0, 1).map((r) => `/student/results/${r.id}`),
  "/student/marks", "/student/fees", "/qa/questions", "/qa/teachers", "/report/requests",
]));

const kids = list((await s.parent.get("/parent/children")).data);
const sid = kids[0]?.id ?? kids[0]?.studentId;
save("class", "parent", await record("parent", ["/parent/dashboard", "/parent/children", "/report/requests"]));

const classes = list((await s.teacher.get("/teacher/classes")).data);
const teacherHw = list((await s.teacher.get("/homework?limit=50")).data);
const own = classes[0];
const classId = own?.classId ?? own?.class?.id;
const sectionId = own?.sectionId ?? own?.section?.id;
const teacher = await record("teacher", [
  "/teacher/dashboard", "/teacher/classes", "/teacher/timetable", "/homework", "/qa/questions", "/report/requests?status=PENDING", "/report/requests",
]);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
teacher["/attendance/class-sheet"] = await s.teacher.get(`/attendance/class-sheet?classId=${classId}&sectionId=${sectionId}&date=${today}`);
teacher["/exams"] = await s.teacher.get(`/exams?classId=${classId}&limit=50`);
// Marks entry: the students of the class and the marks sheet of its first exam.
teacher["/teacher/classes/*/students"] = await s.teacher.get(`/teacher/classes/${classId}/students?sectionId=${sectionId}&limit=100`);
const exam = list(teacher["/exams"].data)[0];
const subjectId = own?.subjects?.[0]?.id;
if (exam && subjectId) {
  try {
    teacher["/exams/*/marks-sheet"] = await s.teacher.get(`/exams/${exam.id}/marks-sheet?sectionId=${sectionId}&subjectId=${subjectId}`);
  } catch (e) {
    console.warn(`no marks sheet: ${e.message}`);
  }
}
// Filling a report: the numbers the API pre-fills for the first waiting request.
const waiting = list(teacher["/report/requests?status=PENDING"].data)[0];
if (waiting) {
  try {
    teacher["/report/requests/*/prefill"] = await s.teacher.get(`/report/requests/${waiting.id}/prefill`);
  } catch (e) {
    console.warn(`no report prefill: ${e.message}`);
  }
}
let best = null;
for (const h of teacherHw.slice(0, 10)) {
  const b = await s.teacher.get(`/homework/${h.id}/submissions`);
  if (!best || list(b.data).length > list(best.data).length) best = b;
}
if (best) teacher["/homework/*/submissions"] = teacher["/homework/*/submissions#4"] = best;
save("class", "teacher", teacher);
save("class", "ids", { own, sid, classId, sectionId });
console.log(`fixtures in ${out}: classes=${classes.length} homework=${teacherHw.length} results=${results.length}`);
