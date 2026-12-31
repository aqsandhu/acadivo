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

When the basics run, add what your school uses (all free): **Library**, **Canteen**, **Transport**
(school vans), **Parent meetings**, **Alumni**. **Online classes** and AI help need a paid plan —
see **Plan & billing** at the end of this guide.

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

## Cash office and cashiers

- **Cash office** → **Cashiers** → **Add a cashier**: name, mobile number and a temporary password. Give the cashier the ID
  (`CSH-…`) and the password; at the first sign-in they choose their own.
- **Drawers to confirm:** the cashier counts and closes the drawer in the evening and brings you the cash. Count it,
  type what you received and confirm. A difference needs a note.
- **Take-back requests:** a cashier cannot delete a receipt, only ask. Approve and the fee is owed again; reject with a
  reason. On the **Fees** page you can also take a receipt back yourself.
- **Today:** what came in, by method and by person.
- The cashier can take money but cannot change what a student owes, give discounts or waive.

## Notifications and noticeboard

- **Send notification**: to teachers, students, parents, a class/section, the whole school, or
  specific people; optional SMS copy; preview the number of people before **Send now**.
  The SMS copy needs a paid plan ("SMS needs a paid plan"). On the Free plan everyone still gets the
  notification in the app and on the website. Login, password and first-login codes are always sent by SMS.
- Fee or other dues notice: **Fees** → **Defaulters** → select students (or a class) → **Remind**, with an
  optional message and SMS; the student and their parents are notified.
- **Noticeboard** → **Post a notice**: category, audience, importance, **Show until**, pin, archive.

## Reports

- **Analytics**: attendance, performance, engagement, students per class.
- **Teacher activity**: how active each teacher is.

## Settings

**Settings**: current academic year, school start and end time, minutes after which a student counts as
late, number of absent days before the parent alert, and how many days before the due date fee reminders start.

## Online classes (live video)

Online classes are a **premium** feature: they need a paid plan (see **Plan & billing**). Teachers
schedule them; you follow them.

1. **Online classes** shows what is **Live now**, what is **Upcoming**, classes held in the last 30 days,
   the **Average attendance** and a table **By teacher** (scheduled, held, cancelled).
2. Tap **Observe** on a running class to look in (camera and microphone stay yours to switch on).
3. On a class you can also **Cancel class** (students and parents are told), **End class**, and see or
   correct its **Attendance**.

Attendance is taken automatically: a student who joins counts as **Present** (or **Late** when they join
more than 10 minutes after the start).

## Parent-teacher meetings (PTM day)

Parents book a time with their child's teachers — at school or online — instead of waiting in a queue.

1. **Parent meetings** → **PTM days** → **Create PTM day**.
2. Fill in: **Title** (e.g. "First term PTM"), **Note for parents**, **Date**, **From** / **To**,
   **Minutes per meeting** (e.g. 10), **Break between meetings**, **Place** (e.g. "Each class room"),
   **Parents can cancel until (hours before)**, **Where** (at school or online video) and the
   **Teachers** (all, or tick some).
3. Save. Acadivo creates the time slots for every chosen teacher and tells parents and teachers.
4. Parents book from their **Parent meetings** page — each child can have one meeting per teacher
   per PTM day, and two parents can never get the same slot.
5. **Bookings report** shows how many slots are booked per teacher. Reminders go out a day before and an
   hour before. **Cancel PTM day** cancels all bookings and tells the parents.

Teachers can also publish their own free times for meetings outside a PTM day.

## Library

The principal and administration always run the library. You can give the library desk to a teacher.

1. **Library** → **Rules**: **Loan period (days)**, **Books at a time** (for students, teachers and other
   staff), **Renewals allowed**, **Fine per late day (Rs)**, **Maximum fine per book**, **Grace days**,
   **Lost book charge**, **Days to collect a reservation**, **Remind days before due**, and
   **Add students' fines to their fee record automatically** → save.
2. **Librarians** (on the same tab) → **Add librarian** → the teacher's or staff member's ID.
3. **Catalogue** → **Add book** (title, author, ISBN, category, language, shelf, number of copies, price
   per copy), or **Import CSV / Excel** (**Download template** first; the same ISBN adds copies to the
   existing book). Every copy gets an accession number / barcode.
4. **Issue & return** → **Issue a book**: scan or type the **Barcode or accession no.**, the reader's ID
   (e.g. `STD-LHR001-0123` or `TCH-LHR001-0004`), due date (empty = usual period) → **Issue**.
5. To take a book back: find it in **Loans** → **Return** → condition **Good** or **Damaged**. A late
   return shows the days and the fine. Other buttons: **Renew**, **Mark lost** (charges the replacement
   cost), **Fine paid (cash)**, **Waive fine**, **Add to fees**. Waiving and adding to fees stay with
   the principal and administration.
6. **Reservations**: when every copy is out, readers can reserve the book. When a copy comes back the
   first person in line gets a notification and the copy is kept aside for them.
7. **Reports**: most borrowed, overdue books, inventory by category and language, lost and damaged.
   **Send reminders now** reminds everyone whose book is due soon or overdue (this also runs every
   morning by itself).

## Canteen and wallet

Parents (and, if you allow it, students) order lunch in advance and pay from the child's **canteen
wallet**. No cash changes hands at the counter.

1. **Canteen** → **Rules**: **Canteen is taking orders**, **Same-day order cutoff** (e.g. `09:30`),
   **Order up to (days ahead)**, **Students may order for themselves**, **Low balance alert below (Rs)**,
   **Open on** (days) → save. **Canteen managers** → **Add manager** gives the counter to a teacher or
   staff member.
2. **Menu** → **Add item**: name in English and Urdu, **Price (Rs)**, category (meal, snack, drink …),
   **Served on** (days), **Daily stock** (empty = no limit), dietary tags, **On the menu**.
   For a special day: pick the date → **Set this day's menu** (or **Use the weekly menu** to go back).
3. **Wallets**: find the student → **Record a top-up** when the family pays cash or by bank: amount,
   method, receipt no. The parent sees the new balance at once. **Low balance only** lists wallets that
   need money. Parents can also set a **Daily spend limit** for their child.
4. **Orders** (each morning): **To prepare** lists how many of each item; **By class** lists every order.
   Mark **Start preparing** → **Ready** (the parent is told) → **Collected**, or use **Mark all ready** /
   **Mark all collected**. A cancelled order refunds the wallet automatically.
5. **Reports**: sales and revenue by date, top items, total balance held in wallets.

Online top-up by parents works once the school's online payment (JazzCash / EasyPaisa) is connected;
until then families pay at the office and you record the top-up.

## Transport (school vans with live location)

Parents see where the van is during the trip and get an alert when it is close to their stop. Drivers
use the Acadivo app on their phone — see the [Van driver guide](./driver.md).

1. **Transport** → **Drivers** → **Add driver**: first and last name, **phone** (the driver gets the ID
   and the first-login code on it), CNIC, **Licence number**, **Licence valid until**, notes → save.
   The driver's ID (`DRV-LHR001-0001`) is shown. "Password not set yet" means the driver has not logged in
   for the first time. **Switch off** stops a driver's access.
2. **Vehicles** → **Add vehicle**: **Number plate**, **Vehicle name** (e.g. "Van 1"), **Seats**, **Driver**,
   **Helper name** and **Helper phone**.
3. **Routes** → **Add route**: **Route name**, **Vehicle**, optional **Transport fee** (a fee structure of
   type Transport). Under **Stops**: **Add stop** → name → **Place on map** → tap the map at the stop →
   **Pickup time** and **Drop time**. Put the stops in the order of the morning pickup (**Move up** /
   **Move down**) → save.
4. **Students** → **Assign student**: find the student by name or ID → **Route** → **Stop** → save. Each
   student has one route and stop. Parents of assigned students see the van on their **School van** page.
5. **Live map**: every van on a trip right now, with how many children are on board, waiting, dropped or
   absent. Location is shown **only while a trip is running**. **End trip** closes a trip the driver forgot.
6. **Trips** keeps each trip with its route travelled (kept for 30 days); **Van attendance** shows who rode
   the van, who was absent and who was not marked, for any dates.

## Alumni network

When a class graduates (or a student leaves), move them to the alumni network instead of deleting them.

1. **Alumni** → **Members** → **Move students to alumni** → **Choose students** (or **Select all** of a
   class) → **Batch year** → **Reason** (**Graduated** / **Left the institution**) → confirm.
2. Their ID changes from `STD-…` to `ALM-…` with the same number (the old ID still signs in) and they keep
   their password. Access to classes, homework and fees ends at once. Send them the
   [Alumni guide](./alumni.md).
3. **Posts** → **New post**: an **Event** (date, time, place — alumni answer Going / Maybe / Can't go;
   **Who is coming** lists them) or **News**. All alumni are notified.
4. **To review**: jobs and internships shared by alumni wait here → **Approve** or **Reject** (with a
   **Note to the author**).
5. **Mentorship**: a student's request to an alumnus comes to you first → **Approve** (it then goes to the
   mentor) or **Reject**. Parents are told when a mentorship starts.
6. Moved someone by mistake? On the member → **Make a student again** (the ID becomes `STD-…` again).

## Plan & billing (AI and premium features)

**Normal use of Acadivo is free** for every school, college and university, with no limit on students
or teachers: attendance, homework, results, fees, messages, notices, library, canteen, transport,
parent meetings and alumni. You pay only for AI and premium features.

| Plan | Price a month | What it adds |
|---|---|---|
| Free | Rs 0 | All daily school work |
| Basic | Rs 2,999 | AI help for teachers' answers (basic AI model), SMS alerts, online classes |
| Standard | Rs 6,999 | A better AI model, more SMS and storage |
| Premium | Rs 14,999 | The best (most expensive) AI model, the most SMS and storage, priority support |

(Prices, AI limits and the exact list are set by Acadivo and always shown on the page.)

1. **Plan & billing** shows your **Current plan**, when it renews, and **AI use this month**
   ("120 of 1,000 requests").
2. **Compare plans** → **Choose Standard** (for example) → **Go to payment** → pay on the payment page. The
   plan starts as soon as the payment is done. **Payments** lists every payment.
3. **Cancel plan** moves you back to Free at the end of the paid period; AI stays on until then.
4. Only the principal and administration can change the plan.

Students can buy their own small **AI study helper** plan (or a parent buys it for them) — that is
separate from the school's plan and costs the school nothing.
