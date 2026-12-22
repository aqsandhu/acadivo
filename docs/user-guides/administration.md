# Administration guide (school / college office)

You run the school's setup and daily office work: accounts, classes, subjects, timetable, exams,
fees, notices and notifications, reports.

## Log in

- **Your ID** starts with `ADM`, for example `ADM-LHR001-0001`.
- **First time:** **"First time here? Set your password"** → ID → 6-digit SMS code → choose a password
  (8+ characters, a letter and a number). Then turn on **Profile → Two-step verification** (recommended).

## Suggested order for a new school

1. **Classes** → 2. **Subjects** and teacher assignments → 3. **Teachers** → 4. **Students** (parents are
created with them) → 5. **Timetable** → 6. **Grading** and **Exams** → 7. **Fees**.

## Classes and sections

1. **Classes** → **Add class**: name (e.g. "Class 5", "1st Year"), grade, room, capacity, sections
   (comma separated, e.g. `A, B`).
2. On a class: **Add section**, **Choose class teacher**, edit or remove.

## Subjects and teacher assignments

1. **Subjects** → **Add subject**: name, code, periods per week.
2. **Teacher assignments** → **Assign teacher**: teacher + subject + class + section. A teacher only
   sees the classes they are assigned to (or are class teacher of, or teach in the timetable).

## Teachers and staff

1. **Teachers** → **Add teacher**: name, phone (for the first-login SMS), email, subject area,
   qualifications, joining date… **The login ID (`TCH-…`) is created automatically when you save.**
2. Leave the password empty — the teacher sets it with an SMS code at first login. Tick **Send welcome
   SMS with the ID** to send them their ID.

## Students and parents

1. **Students** → **Add student**: name, class and section, roll no., B-Form no., admission no./date…
2. **Parent / guardian**:
   - **New parent**: name, relation, phone, CNIC. The parent account is created with the student; the
     parent's ID is the student's ID with `PRT` instead of `STD` (`STD-LHR001-0123` → `PRT-LHR001-0123`).
     The parent sets a password with a code sent to this phone.
   - **Already has a child here (sibling)**: type the **Parent ID or phone** → **Find** → link. Brothers and
     sisters share one parent account.
3. **Import from Excel/CSV** adds many students (or teachers/parents) at once — download the template
   first, fill it, upload, and check the result (created IDs and any rows with errors).
4. On any account: edit, **Deactivate** / **Activate**, **Reset password** (the user gets an SMS code to
   set a new one), **Unlock account** after too many wrong passwords. "Password not set yet" means the
   person has not done the first login.
5. **Export** downloads lists as CSV.

## Timetable

1. **Timetable** → choose class and section.
2. Tap an empty slot → **Add period**: day, period no., start and end time, subject, teacher, room.
3. Clashes (a teacher or room booked twice) are shown before saving. Teachers and students are
   notified when the timetable changes.

## Attendance

**Attendance** shows each class's attendance by day and month and who has not marked yet. Teachers
mark it; you can see and correct it. Parents get an automatic alert after 3 absent days in a row.

## Grading and exams

1. **Grading** → set the grading formula: grade bands (e.g. A+ 90–100, A 80–89 …), pass percentage,
   and whether a student must pass every subject. Make one scheme the default.
2. **Exams** → **Create exam**: name, type (quiz, mid-term, final…), class, subject (or all), term,
   dates, total and passing marks, weight in result.
3. Teachers enter marks; grades are calculated automatically.
4. When marks are complete: **Grading** → choose class and term → **Compile results** → **Publish results**
   (students and parents are notified and can download result cards). **Hide results** un-publishes.

## Fees

1. **Fee structure** → **New fee head**: name, type (tuition, admission, exam…), class (or all classes),
   amount, **How often** (monthly, quarterly, half-yearly, yearly, one time), due day, late fee per day.
2. **Create fee bills**: pick a fee head and period (e.g. `2026-12`) for a class or the whole school;
   discounts are applied automatically. Tick **Notify students & parents**.
3. **Discounts** → **Give discount** (amount or %) for a student, or **Sibling discount** for families.
4. **Instalments**: open a bill → **Split into** n instalments → first due date → **Create instalment plan**.
5. **Record payment** when money is received (cash, bank, cheque, JazzCash, EasyPaisa): amount, method,
   transaction/cheque no. A **Receipt** is created and the student and parent see the payment at once.
6. **Waive** a bill with a reason; **Remind** one family; **Defaulters** lists everyone overdue.
   Automatic reminders go out before the due date and while overdue.

## Notifications and noticeboard

- **Send notification**: to teachers, students, parents, a class/section, the whole school, or
  specific people; optional SMS copy; preview the number of people before **Send now**.
- Fee or other dues notice: **Fees** → **Defaulters** → select students (or a class) → **Remind**, with an
  optional message and SMS; the student and their parents are notified.
- **Noticeboard** → **Post a notice**: category, audience, importance, **Show until**, pin, archive.

## Reports

- **Analytics**: attendance, performance, engagement, students per class.
- **Teacher activity**: how active each teacher is.

## Settings

**Settings**: current academic year, school start and end time, minutes after which a student counts as
late, number of absent days before the parent alert, and how many days before the due date fee reminders start.
