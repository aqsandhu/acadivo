type Ids = Record<string, string>;
const API = "/api/v1";

/** Which of a school's ids goes into each `:param` of a route. Every parametrised tenant route must resolve. */
export function resolve(path: string, ids: Ids): Record<string, string> | null {
  const p = path.replace(API, "");
  const one = (id: string) => ({ id });
  const table: Array<[RegExp, Record<string, string>]> = [
    [/^\/school-admin\/teachers\//, one(ids.teacher)],
    [/^\/school-admin\/staff\//, one(ids.admin)],
    [/^\/school-admin\/students\/:id\/parents\/:parentId/, { id: ids.student, parentId: ids.parent }],
    [/^\/school-admin\/students\//, one(ids.student)],
    [/^\/school-admin\/parents\/:id/, one(ids.parent)],
    [/^\/school-admin\/users\//, one(ids.student)],
    [/^\/school-admin\/classes\//, one(ids.class)],
    [/^\/school-admin\/sections\//, one(ids.section)],
    [/^\/school-admin\/subjects\//, one(ids.subject)],
    [/^\/school-admin\/assignments\//, one(ids.teacherSubject)],
    [/^\/school-admin\/announcements\//, one(ids.announcement)],
    [/^\/principal\/(notices|announcements)\//, one(ids.announcement)],
    [/^\/teacher\/classes\//, { classId: ids.class }],
    [/^\/teacher\/students\//, { studentId: ids.student }],
    [/^\/student\/results\//, one(ids.result)],
    [/^\/parent\/children\//, { studentId: ids.student, resultId: ids.result }],
    [/^\/fee\/structures\//, one(ids.feeStructure)],
    [/^\/fee\/student\//, { studentId: ids.student }],
    [/^\/fee\/discounts\//, one(ids.discount)],
    [/^\/fee\/payments\//, { paymentId: ids.payment }],
    [/^\/fee\/online\//, { paymentId: ids.pendingPayment }],
    [/^\/fee\/records\//, one(ids.feeRecord)],
    [/^\/result\/grading-schemes\//, one(ids.scheme)],
    [/^\/result\/student\//, { studentId: ids.student }],
    [/^\/result\/class\//, { classId: ids.class }],
    [/^\/result\/:id/, one(ids.result)],
    [/^\/report\/requests\/:id\/(complete|reject)/, one(ids.pendingReport)],
    [/^\/report\/requests\//, one(ids.reportRequest)],
    [/^\/report\/students\//, { studentId: ids.student }],
    [/^\/communication\/conversations\//, one(ids.conversation)],
    [/^\/communication\/messages\//, one(ids.message)],
    [/^\/communication\/announcements\//, one(ids.announcement)],
    [/^\/qa\/questions\//, one(ids.question)],
    [/^\/exams\//, one(ids.exam)],
    [/^\/homework\/student\//, { studentId: ids.student }],
    [/^\/homework\/submissions\//, { submissionId: ids.submission }],
    [/^\/homework\/:id\/submit/, one(ids.homeworkOpen)],
    [/^\/homework\/:id/, one(ids.homework)],
    [/^\/timetable\/teacher\//, { teacherId: ids.mathTeacher }],
    [/^\/timetable\/student\//, { studentId: ids.student }],
    [/^\/timetable\/:id/, one(ids.schedule)],
    [/^\/attendance\/alerts\//, one(ids.alert)],
    [/^\/attendance\/student\//, { studentId: ids.student }],
    [/^\/attendance\/:id/, one(ids.attendance)],
    [/^\/marks\/student\//, { studentId: ids.student }],
    [/^\/marks\/:id/, one(ids.mark)],
    [/^\/notifications\/:id/, one(ids.notification)],
  ];
  for (const [re, params] of table) if (re.test(p)) return params;
  return null;
}

