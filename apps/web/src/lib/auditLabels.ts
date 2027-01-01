/**
 * One plain line for each row of the platform audit log. The API stores either a named event
 * ("TEACHER_CREATED"), a model name with a verb ("Tenant" + SUSPEND) or the address of the request
 * that made the change ("ptm/events/cancel"). A super admin sees none of those words, only a
 * sentence such as "Sana Malik called off a parent meeting day".
 */
import type { Locale } from "@/lib/i18n/core";

type Pair = readonly [en: string, ur: string];

/** Things, written the way they stand in the sentence: "added {a class}", Urdu in the form before کو / میں. Keys: model names and request addresses. */
const THINGS: Record<string, Pair> = {
  // Model names stored by the services
  Advertisement: ["an advertisement", "اشتہار"],
  AiSettings: ["the AI settings", "اے آئی کی ترتیبات"],
  Announcement: ["a notice", "نوٹس"],
  CashEntry: ["a cash entry", "نقد کے اندراج"],
  CashSession: ["a cash drawer", "کیش دراز"],
  Cashier: ["a cashier account", "کیشیئر کے اکاؤنٹ"],
  Class: ["a class", "کلاس"],
  Driver: ["a van driver", "وین ڈرائیور"],
  FeeRecord: ["a fee bill", "فیس کے بل"],
  LibraryLoan: ["a library loan", "لائبریری سے جاری کتاب"],
  Notification: ["a notification", "اطلاع"],
  Parent: ["a parent's record", "والدین کے ریکارڈ"],
  PaymentReversal: ["a receipt correction", "رسید کی درستی"],
  PlatformAnnouncement: ["a message to all schools", "تمام اداروں کے لیے پیغام"],
  PlatformPlan: ["a plan", "پلان"],
  SchoolAccounts: ["a school's accounts", "ادارے کے اکاؤنٹس"],
  SchoolAdmin: ["an office account", "دفتری اکاؤنٹ"],
  SchoolHoliday: ["a holiday", "چھٹی"],
  SchoolSubscription: ["a school's plan", "ادارے کے پلان"],
  Section: ["a section", "سیکشن"],
  Setting: ["the school's settings", "ادارے کی ترتیبات"],
  Student: ["a student", "طالب علم"],
  StudentAiSubscription: ["a student's AI plan", "طالب علم کے اے آئی پلان"],
  StudentParent: ["a parent's link to a child", "بچے سے والدین کے تعلق"],
  SuperAdmin: ["a super admin", "سپر ایڈمن"],
  Teacher: ["a teacher", "استاد"],
  TeacherSubject: ["a teacher's subject", "استاد کے مضمون"],
  Tenant: ["a school", "ادارے"],
  User: ["a user account", "صارف کے اکاؤنٹ"],
  UserData: ["a person's school record", "کسی شخص کے تعلیمی ریکارڈ"],
  UserSearch: ["the people search", "افراد کی تلاش"],
  students: ["the list of students", "طلبہ کی فہرست"],
  teachers: ["the list of teachers", "اساتذہ کی فہرست"],
  parents: ["the list of parents", "والدین کی فہرست"],
  attendance: ["the attendance list", "حاضری کی فہرست"],
  fees: ["the fee list", "فیس کی فہرست"],
  // Request addresses where something is simply added, changed or removed
  "advertisement/admin": ["an advertisement", "اشتہار"],
  "alumni/comments": ["an alumni comment", "سابق طلبہ کے تبصرے"],
  "alumni/me": ["their alumni profile", "اپنے سابق طالب علم پروفائل"],
  "alumni/posts": ["an alumni post", "سابق طلبہ کی پوسٹ"],
  "alumni/posts/comments": ["an alumni comment", "سابق طلبہ کے تبصرے"],
  "canteen/items": ["a canteen item", "کینٹین کی چیز"],
  "canteen/managers": ["a canteen manager", "کینٹین کے ذمہ دار"],
  "canteen/menu": ["the canteen menu", "کینٹین کے مینو"],
  "canteen/orders": ["a canteen order", "کینٹین کے آرڈر"],
  "canteen/settings": ["the canteen settings", "کینٹین کی ترتیبات"],
  "canteen/wallets/limit": ["a lunch wallet's daily limit", "لنچ والٹ کی روزانہ حد"],
  "cash/cashiers": ["a cashier account", "کیشیئر کے اکاؤنٹ"],
  "cash/entries": ["a cash entry", "نقد کے اندراج"],
  "communication/announcements": ["a notice", "نوٹس"],
  exams: ["an exam", "امتحان"],
  "exams/status": ["an exam's status", "امتحان کی حالت"],
  "fee/discounts": ["a fee discount", "فیس کی رعایت"],
  "fee/discounts/sibling": ["the brother-sister discount", "بہن بھائی کی رعایت"],
  "fee/records": ["a fee bill", "فیس کے بل"],
  "fee/structures": ["a class's fee", "کلاس کی فیس"],
  homework: ["homework", "ہوم ورک"],
  "library/books": ["a library book", "لائبریری کی کتاب"],
  "library/books/copies": ["copies of a library book", "لائبریری کی کتاب کی کاپیاں"],
  "library/copies": ["a copy of a library book", "لائبریری کی کتاب کی کاپی"],
  "library/holds": ["a book reservation", "کتاب کی بکنگ"],
  "library/librarians": ["a librarian", "لائبریرین"],
  "library/settings": ["the library settings", "لائبریری کی ترتیبات"],
  "live-classes": ["an online class", "آن لائن کلاس"],
  "live-classes/attendance": ["the attendance of an online class", "آن لائن کلاس کی حاضری"],
  marks: ["marks", "نمبر"],
  "principal/announcements": ["a notice", "نوٹس"],
  "principal/notices": ["a notice", "نوٹس"],
  "ptm/bookings": ["a parent meeting booking", "والدین سے ملاقات کی بکنگ"],
  "ptm/events": ["a parent meeting day", "والدین سے ملاقات کے دن"],
  "ptm/slots": ["parent meeting times", "والدین سے ملاقات کے اوقات"],
  "qa/questions": ["a question", "سوال"],
  "report/progress": ["a progress report", "پیش رفت رپورٹ"],
  "report/requests": ["a report request", "رپورٹ کی درخواست"],
  result: ["a result", "نتیجے"],
  "result/grading-schemes": ["a grading formula", "گریڈنگ کے فارمولا"],
  "result/remarks": ["the remarks on a result", "نتیجے کے ریمارکس"],
  "school-admin/announcements": ["a notice", "نوٹس"],
  "school-admin/assignments": ["a teacher's subject", "استاد کے مضمون"],
  "school-admin/assign-subject": ["a teacher's subject", "استاد کے مضمون"],
  "school-admin/classes": ["a class", "کلاس"],
  "school-admin/classes/sections": ["a section", "سیکشن"],
  "school-admin/holidays": ["a holiday", "چھٹی"],
  "school-admin/parents": ["a parent", "والدین"],
  "school-admin/profile": ["the school's details", "ادارے کی تفصیلات"],
  "school-admin/sections": ["a section", "سیکشن"],
  "school-admin/sections/class-teacher": ["a class teacher", "کلاس ٹیچر"],
  "school-admin/settings": ["the school's settings", "ادارے کی ترتیبات"],
  "school-admin/staff": ["an office account", "دفتری اکاؤنٹ"],
  "school-admin/students": ["a student", "طالب علم"],
  "school-admin/students/parents": ["a parent's link to a child", "بچے سے والدین کے تعلق"],
  "school-admin/subjects": ["a subject", "مضمون"],
  "school-admin/teachers": ["a teacher", "استاد"],
  "student/profile": ["their own profile", "اپنے پروفائل"],
  "super-admin/admins": ["a super admin", "سپر ایڈمن"],
  "super-admin/admins/permissions": ["a super admin's permissions", "سپر ایڈمن کے اختیارات"],
  "super-admin/admins/status": ["a super admin's account", "سپر ایڈمن کے اکاؤنٹ"],
  "super-admin/advertisements": ["an advertisement", "اشتہار"],
  "super-admin/ai/settings": ["the AI settings", "اے آئی کی ترتیبات"],
  "super-admin/announcements": ["a message to all schools", "تمام اداروں کے لیے پیغام"],
  "super-admin/plans": ["a plan", "پلان"],
  "super-admin/schools": ["a school", "ادارے"],
  "super-admin/schools/accounts": ["a school login", "ادارے کی لاگ اِن"],
  "super-admin/schools/status": ["a school's status", "ادارے کی حالت"],
  "super-admin/schools/subscription": ["a school's plan", "ادارے کے پلان"],
  "super-admin/settings": ["the platform settings", "پلیٹ فارم کی ترتیبات"],
  "super-admin/subscriptions": ["a school's plan", "ادارے کے پلان"],
  timetable: ["a timetable period", "ٹائم ٹیبل کے پیریڈ"],
  "timetable/bulk": ["a class timetable", "کلاس کے ٹائم ٹیبل"],
  "timetable/timetable": ["a timetable period", "ٹائم ٹیبل کے پیریڈ"],
  "timetable/timetable/bulk": ["a class timetable", "کلاس کے ٹائم ٹیبل"],
  "transport/assignments": ["a child's van seat", "بچے کی وین کی نشست"],
  "transport/drivers": ["a van driver", "وین ڈرائیور"],
  "transport/routes": ["a van route", "وین کے روٹ"],
  "transport/vehicles": ["a van", "وین"],
  "user/preferences": ["their own settings", "اپنی ترتیبات"],
  "users/me": ["their own profile", "اپنے پروفائل"],
};

/** Whole sentences: named events, and requests whose address ends in a deed. {who} is the person. */
const SENTENCES: Record<string, Pair> = {
  // Named events
  "2FA_ENABLED": ["{who} turned on two-step verification", "{who} نے دو مرحلہ تصدیق آن کی"],
  "2FA_DISABLED": ["{who} turned off two-step verification", "{who} نے دو مرحلہ تصدیق بند کی"],
  "2FA_BACKUP_CODES_REGENERATED": ["{who} made new recovery codes", "{who} نے نئے ریکوری کوڈ بنائے"],
  ACCOUNT_UNLOCKED: ["{who} unlocked an account", "{who} نے ایک اکاؤنٹ کھول دیا"],
  ADMIN_CREATED: ["{who} added an office account", "{who} نے دفتری اکاؤنٹ بنایا"],
  ALUMNI_TO_STUDENT: ["{who} moved a former student back to the students", "{who} نے ایک سابق طالب علم کو دوبارہ طلبہ میں شامل کیا"],
  STUDENT_TO_ALUMNI: ["{who} moved students to the alumni network", "{who} نے طلبہ کو سابق طلبہ میں منتقل کیا"],
  ANNOUNCEMENT_POSTED: ["{who} posted a notice", "{who} نے نوٹس لگایا"],
  CASHIER_CREATED: ["{who} added a cashier", "{who} نے کیشیئر شامل کیا"],
  CASHIER_UPDATED: ["{who} changed a cashier's account", "{who} نے کیشیئر کا اکاؤنٹ بدلا"],
  CASH_DRAWER_OPENED: ["{who} opened the cash drawer", "{who} نے کیش دراز کھولی"],
  CASH_DRAWER_CLOSED: ["{who} counted and closed the cash drawer", "{who} نے کیش دراز گن کر بند کی"],
  CASH_DRAWER_CONFIRMED: ["{who} confirmed a closed cash drawer", "{who} نے بند کیش دراز کی تصدیق کی"],
  CASH_ENTRY_ADDED: ["{who} wrote down cash paid in or out", "{who} نے نقد کی آمد یا خرچ لکھا"],
  CLASS_TEACHER_SET: ["{who} set a class teacher", "{who} نے کلاس ٹیچر مقرر کیا"],
  DRIVER_REMOVED: ["{who} removed a van driver", "{who} نے وین ڈرائیور ہٹایا"],
  FEE_BILL_CORRECTED: ["{who} corrected a fee bill", "{who} نے فیس کا بل درست کیا"],
  FEE_NOTICE_SENT: ["{who} sent a fee notice", "{who} نے فیس کا نوٹس بھیجا"],
  LIBRARY_FINE_PAID: ["{who} took a library fine", "{who} نے لائبریری کا جرمانہ وصول کیا"],
  LOGIN_THROTTLED: ["{who} has to wait after too many wrong passwords", "{who} کو بہت بار غلط پاس ورڈ کے بعد انتظار کرنا ہے"],
  LOGOUT_ALL: ["{who} logged out on every device", "{who} نے ہر ڈیوائس سے لاگ آؤٹ کیا"],
  LOGIN_FAILED: ["{who} tried to log in with a wrong password", "{who} نے غلط پاس ورڈ سے لاگ اِن کی کوشش کی"],
  LOGIN_FAILURES: ["{who} failed to log in several times", "{who} کئی بار لاگ اِن میں ناکام رہے"],
  LOGIN_FAILURES_REPEATED: ["{who} failed to log in many times — the account was locked for a while", "{who} بہت بار لاگ اِن میں ناکام رہے — اکاؤنٹ کچھ دیر کے لیے بند کر دیا گیا"],
  NOTIFICATION_SENT: ["{who} sent a notification", "{who} نے اطلاع بھیجی"],
  PARENT_LINKED: ["{who} linked a parent to a student", "{who} نے والدین کو طالب علم سے جوڑا"],
  PARENT_UNLINKED: ["{who} removed a parent's link to a student", "{who} نے طالب علم سے والدین کا تعلق ہٹایا"],
  PASSWORD_RESET_BY_ADMIN: ["{who} reset someone's password", "{who} نے کسی کا پاس ورڈ دوبارہ بنایا"],
  PASSWORD_CHANGED: ["{who} changed their password", "{who} نے اپنا پاس ورڈ بدلا"],
  PASSWORD_RESET: ["{who} made a new password", "{who} نے نیا پاس ورڈ بنایا"],
  PASSWORD_SET_FIRST_LOGIN: ["{who} made their first password", "{who} نے اپنا پہلا پاس ورڈ بنایا"],
  PASSWORD_RESET_EMAIL: ["{who} made a new password", "{who} نے نیا پاس ورڈ بنایا"],
  PASSWORD_SETUP_OTP_SENT: ["{who} asked for a code to make a password", "{who} نے پاس ورڈ بنانے کے لیے کوڈ منگوایا"],
  PASSWORD_RESET_OTP_SENT: ["{who} forgot the password and asked for a code", "{who} پاس ورڈ بھول گئے اور کوڈ منگوایا"],
  PASSWORD_RESET_EMAIL_SENT: ["{who} forgot the password and asked for an email", "{who} پاس ورڈ بھول گئے اور ای میل منگوائی"],
  PROFILE_UPDATED: ["{who} changed their own profile", "{who} نے اپنا پروفائل بدلا"],
  REAUTH_FAILED: ["{who} typed a wrong password or code to confirm a step", "{who} نے کسی کام کی تصدیق کے لیے غلط پاس ورڈ یا کوڈ لکھا"],
  REAUTH_PAUSED: ["{who} typed too many wrong passwords or codes and has to wait", "{who} نے بہت بار غلط پاس ورڈ یا کوڈ لکھا، اب انتظار کرنا ہوگا"],
  RECEIPT_REVERSAL_ASKED: ["{who} asked to cancel a receipt", "{who} نے رسید منسوخ کرنے کی درخواست کی"],
  RECEIPT_REVERSAL_REFUSED: ["{who} refused to cancel a receipt", "{who} نے رسید منسوخ کرنے سے انکار کیا"],
  RECEIPT_REVERSED: ["{who} cancelled a receipt", "{who} نے رسید منسوخ کی"],
  SCHOOL_ACCOUNTS_VIEWED: ["{who} opened a school's list of accounts", "{who} نے ادارے کے اکاؤنٹس کی فہرست کھولی"],
  SCHOOL_PROFILE_UPDATED: ["{who} changed the school's details", "{who} نے ادارے کی تفصیلات بدلیں"],
  SESSION_REVOKED: ["{who} logged a device out", "{who} نے ایک ڈیوائس کو لاگ آؤٹ کیا"],
  SETTINGS_UPDATED: ["{who} changed the school's settings", "{who} نے ادارے کی ترتیبات بدلیں"],
  SUBJECT_TEACHER_ASSIGNED: ["{who} gave a teacher a subject", "{who} نے استاد کو مضمون دیا"],
  TEMP_PASSWORD_ACCEPTED: ["{who} logged in with the temporary password", "{who} نے عارضی پاس ورڈ سے لاگ اِن کیا"],
  TENANT_GUARD_VIOLATION: ["{who} tried to open another school's data and was stopped", "{who} نے دوسرے ادارے کا ڈیٹا کھولنے کی کوشش کی، روک دیا گیا"],
  USER_ACTIVATED: ["{who} switched an account back on", "{who} نے ایک اکاؤنٹ دوبارہ فعال کیا"],
  USER_DEACTIVATED: ["{who} switched an account off", "{who} نے ایک اکاؤنٹ بند کیا"],
  USER_DATA_VIEWED: ["{who} opened a person's school record", "{who} نے کسی شخص کا تعلیمی ریکارڈ کھولا"],
  USER_SEARCH: ["{who} searched for people", "{who} نے لوگوں کو تلاش کیا"],
  // Requests that end in a deed
  "advertisement/admin/publish": ["{who} published an advertisement", "{who} نے اشتہار شائع کیا"],
  "advertisement/admin/status": ["{who} switched an advertisement on or off", "{who} نے اشتہار آن یا بند کیا"],
  "ai/student/questions": ["{who} asked AI to check an answer", "{who} نے اے آئی سے جواب کی جانچ کروائی"],
  "ai/teacher/questions": ["{who} used AI to write an answer", "{who} نے جواب لکھنے میں اے آئی کی مدد لی"],
  "alumni/graduate": ["{who} moved students to the alumni network", "{who} نے طلبہ کو سابق طلبہ میں منتقل کیا"],
  "alumni/members/revert": ["{who} moved a former student back to the students", "{who} نے ایک سابق طالب علم کو دوبارہ طلبہ میں شامل کیا"],
  "alumni/mentorship/requests": ["{who} asked a former student for guidance", "{who} نے ایک سابق طالب علم سے رہنمائی مانگی"],
  "alumni/posts/moderate": ["{who} approved or refused an alumni post", "{who} نے سابق طلبہ کی پوسٹ منظور یا رد کی"],
  "alumni/posts/rsvp": ["{who} answered an alumni event", "{who} نے سابق طلبہ کی تقریب کا جواب دیا"],
  attendance: ["{who} corrected attendance", "{who} نے حاضری درست کی"],
  "attendance/mark": ["{who} marked attendance", "{who} نے حاضری لگائی"],
  "attendance/bulk": ["{who} marked attendance", "{who} نے حاضری لگائی"],
  "attendance/single": ["{who} marked a student's attendance", "{who} نے ایک طالب علم کی حاضری لگائی"],
  "attendance/alerts/resolve": ["{who} closed an attendance warning", "{who} نے حاضری کی تنبیہ بند کی"],
  "attendance/alerts/run-check": ["{who} checked for low attendance", "{who} نے کم حاضری کی جانچ کی"],
  "attendance/monthly-summary/generate": ["{who} made the monthly attendance summary", "{who} نے حاضری کا ماہانہ خلاصہ بنایا"],
  "billing/payments/confirm": ["{who} confirmed a plan payment", "{who} نے پلان کی ادائیگی کی تصدیق کی"],
  "billing/student-ai/checkout": ["{who} started buying the student AI plan", "{who} نے طالب علم کا اے آئی پلان خریدنا شروع کیا"],
  "billing/subscription/checkout": ["{who} started buying a plan", "{who} نے پلان خریدنا شروع کیا"],
  "billing/subscription/cancel": ["{who} cancelled the plan", "{who} نے پلان منسوخ کیا"],
  "canteen/orders/cancel": ["{who} cancelled a canteen order", "{who} نے کینٹین کا آرڈر منسوخ کیا"],
  "canteen/orders/status": ["{who} moved a canteen order on", "{who} نے کینٹین کے آرڈر کی حالت بدلی"],
  "canteen/topups/confirm": ["{who} confirmed money for a lunch wallet", "{who} نے لنچ والٹ کی رقم کی تصدیق کی"],
  "canteen/wallets/topup": ["{who} added money to a lunch wallet", "{who} نے لنچ والٹ میں رقم ڈالی"],
  "canteen/wallets/topup-online": ["{who} started an online payment for a lunch wallet", "{who} نے لنچ والٹ کے لیے آن لائن ادائیگی شروع کی"],
  "cash/wallets/topup": ["{who} added money to a lunch wallet", "{who} نے لنچ والٹ میں رقم ڈالی"],
  "cash/fines/pay": ["{who} took a library fine", "{who} نے لائبریری کا جرمانہ وصول کیا"],
  "cash/plans/school-payments": ["{who} took a school's plan payment", "{who} نے ادارے کے پلان کی ادائیگی وصول کی"],
  "cash/plans/student-payments": ["{who} took a student's plan payment", "{who} نے طالب علم کے پلان کی ادائیگی وصول کی"],
  "cash/reversals": ["{who} asked to cancel a receipt", "{who} نے رسید منسوخ کرنے کی درخواست کی"],
  "cash/reversals/approve": ["{who} cancelled a receipt", "{who} نے رسید منسوخ کی"],
  "cash/reversals/reject": ["{who} refused to cancel a receipt", "{who} نے رسید منسوخ کرنے سے انکار کیا"],
  "cash/session/open": ["{who} opened the cash drawer", "{who} نے کیش دراز کھولی"],
  "cash/session/close": ["{who} counted and closed the cash drawer", "{who} نے کیش دراز گن کر بند کی"],
  "cash/sessions/confirm": ["{who} confirmed a closed cash drawer", "{who} نے بند کیش دراز کی تصدیق کی"],
  "communication/announcements/pin": ["{who} pinned or unpinned a notice", "{who} نے نوٹس پن کیا یا ہٹایا"],
  "communication/conversations": ["{who} started a chat", "{who} نے گفتگو شروع کی"],
  "communication/conversations/messages": ["{who} sent a chat message", "{who} نے پیغام بھیجا"],
  "communication/conversations/read": ["{who} read a chat", "{who} نے گفتگو پڑھی"],
  "communication/notify": ["{who} sent a notification", "{who} نے اطلاع بھیجی"],
  "fee/online/confirm": ["{who} confirmed an online fee payment", "{who} نے آن لائن فیس کی تصدیق کی"],
  "fee/records/generate": ["{who} made fee bills", "{who} نے فیس کے بل بنائے"],
  "fee/records/installments": ["{who} split a fee bill into instalments", "{who} نے فیس کے بل کی قسطیں بنائیں"],
  "fee/records/pay-online": ["{who} started an online fee payment", "{who} نے آن لائن فیس کی ادائیگی شروع کی"],
  "fee/records/payments": ["{who} took a fee payment", "{who} نے فیس وصول کی"],
  "fee/records/remind": ["{who} sent a fee reminder", "{who} نے فیس کی یاد دہانی بھیجی"],
  "fee/records/waive": ["{who} waived a fee", "{who} نے فیس معاف کی"],
  "fee/reminders/send": ["{who} sent fee reminders", "{who} نے فیس کی یاد دہانیاں بھیجیں"],
  "homework/grade": ["{who} checked homework", "{who} نے ہوم ورک چیک کیا"],
  "homework/submissions/grade": ["{who} checked homework", "{who} نے ہوم ورک چیک کیا"],
  "homework/submit": ["{who} handed in homework", "{who} نے ہوم ورک جمع کروایا"],
  "import/students": ["{who} added students from a file", "{who} نے فائل سے طلبہ شامل کیے"],
  "import/teachers": ["{who} added teachers from a file", "{who} نے فائل سے اساتذہ شامل کیے"],
  "import/parents": ["{who} added parents from a file", "{who} نے فائل سے والدین شامل کیے"],
  "library/import": ["{who} added books from a file", "{who} نے فائل سے کتابیں شامل کیں"],
  "library/loans": ["{who} gave out a library book", "{who} نے لائبریری کی کتاب جاری کی"],
  "library/loans/fine": ["{who} settled a library fine", "{who} نے لائبریری کا جرمانہ نمٹایا"],
  "library/loans/lost": ["{who} marked a library book as lost", "{who} نے لائبریری کی کتاب گم شدہ لکھی"],
  "library/loans/renew": ["{who} gave more time for a library book", "{who} نے لائبریری کی کتاب کی مدت بڑھائی"],
  "library/loans/return": ["{who} took back a library book", "{who} نے لائبریری کی کتاب واپس لی"],
  "library/reminders/run": ["{who} sent library reminders", "{who} نے لائبریری کی یاد دہانیاں بھیجیں"],
  "live-classes/cancel": ["{who} cancelled an online class", "{who} نے آن لائن کلاس منسوخ کی"],
  "live-classes/end": ["{who} ended an online class", "{who} نے آن لائن کلاس ختم کی"],
  "live-classes/join": ["{who} joined an online class", "{who} آن لائن کلاس میں شامل ہوئے"],
  "marks/bulk": ["{who} saved marks", "{who} نے نمبر محفوظ کیے"],
  "marks/marks/bulk": ["{who} saved marks", "{who} نے نمبر محفوظ کیے"],
  "marks/recalculate-grades": ["{who} worked the grades out again", "{who} نے گریڈ دوبارہ نکالے"],
  "parent/children/report-requests": ["{who} asked for a report on their child", "{who} نے اپنے بچے کی رپورٹ مانگی"],
  "principal/fee-defaulters/remind": ["{who} reminded parents about unpaid fees", "{who} نے واجب الادا فیس کی یاد دہانی بھیجی"],
  "principal/messages": ["{who} sent a message", "{who} نے پیغام بھیجا"],
  "principal/messages/bulk": ["{who} sent a message to many people", "{who} نے بہت سے لوگوں کو پیغام بھیجا"],
  "principal/notices/archive": ["{who} put a notice away", "{who} نے نوٹس پرانے نوٹسوں میں رکھا"],
  "principal/notices/unarchive": ["{who} put a notice back on the board", "{who} نے نوٹس دوبارہ لگایا"],
  "principal/notices/pin": ["{who} pinned or unpinned a notice", "{who} نے نوٹس پن کیا یا ہٹایا"],
  "ptm/bookings": ["{who} booked a parent meeting", "{who} نے والدین سے ملاقات کا وقت لیا"],
  "ptm/bookings/cancel": ["{who} cancelled a parent meeting", "{who} نے والدین کی ملاقات منسوخ کی"],
  "ptm/bookings/join": ["{who} joined a parent meeting", "{who} والدین کی ملاقات میں شامل ہوئے"],
  "ptm/bookings/reschedule": ["{who} moved a parent meeting to another time", "{who} نے والدین کی ملاقات کا وقت بدلا"],
  "ptm/events/cancel": ["{who} called off a parent meeting day", "{who} نے والدین سے ملاقات کا دن منسوخ کیا"],
  "ptm/slots/cancel": ["{who} cancelled a parent meeting time", "{who} نے والدین سے ملاقات کا ایک وقت منسوخ کیا"],
  "qa/questions": ["{who} asked a question", "{who} نے سوال پوچھا"],
  "qa/questions/answer": ["{who} answered a question", "{who} نے سوال کا جواب دیا"],
  "qa/questions/close": ["{who} closed a question", "{who} نے سوال بند کیا"],
  "qa/questions/share": ["{who} shared an answer with the class", "{who} نے جواب کلاس کے ساتھ شیئر کیا"],
  "report/progress": ["{who} sent a progress report", "{who} نے پیش رفت رپورٹ بھیجی"],
  "report/requests": ["{who} asked for a report", "{who} نے رپورٹ مانگی"],
  "report/requests/complete": ["{who} finished a report that was asked for", "{who} نے مانگی گئی رپورٹ مکمل کی"],
  "report/requests/reject": ["{who} turned down a report request", "{who} نے رپورٹ کی درخواست رد کی"],
  "result/compile": ["{who} worked out results", "{who} نے نتائج تیار کیے"],
  "result/publish": ["{who} published results", "{who} نے نتائج شائع کیے"],
  "result/unpublish": ["{who} took published results back", "{who} نے شائع شدہ نتائج واپس لیے"],
  "result/grading-schemes/default": ["{who} chose the school's grading formula", "{who} نے ادارے کا گریڈنگ فارمولا چنا"],
  "school-admin/announcements/archive": ["{who} put a notice away", "{who} نے نوٹس پرانے نوٹسوں میں رکھا"],
  "school-admin/announcements/unarchive": ["{who} put a notice back on the board", "{who} نے نوٹس دوبارہ لگایا"],
  "school-admin/announcements/pin": ["{who} pinned a notice", "{who} نے نوٹس پن کیا"],
  "school-admin/announcements/unpin": ["{who} unpinned a notice", "{who} نے نوٹس سے پن ہٹایا"],
  "school-admin/fee-notices": ["{who} sent a fee notice", "{who} نے فیس کا نوٹس بھیجا"],
  "school-admin/sections/class-teacher": ["{who} set a class teacher", "{who} نے کلاس ٹیچر مقرر کیا"],
  "school-admin/users/activate": ["{who} switched an account back on", "{who} نے ایک اکاؤنٹ دوبارہ فعال کیا"],
  "school-admin/users/deactivate": ["{who} switched an account off", "{who} نے ایک اکاؤنٹ بند کیا"],
  "school-admin/users/reset-password": ["{who} reset someone's password", "{who} نے کسی کا پاس ورڈ دوبارہ بنایا"],
  "school-admin/users/unlock": ["{who} unlocked an account", "{who} نے ایک اکاؤنٹ کھول دیا"],
  "super-admin/advertisements/publish": ["{who} published an advertisement", "{who} نے اشتہار شائع کیا"],
  "super-admin/advertisements/status": ["{who} switched an advertisement on or off", "{who} نے اشتہار آن یا بند کیا"],
  "super-admin/schools/restore": ["{who} brought a deleted school back", "{who} نے حذف شدہ ادارہ بحال کیا"],
  "super-admin/student-ai/grants": ["{who} gave a student the AI plan", "{who} نے طالب علم کو اے آئی پلان دیا"],
  "super-admin/student-ai/revoke": ["{who} took a student's AI plan back", "{who} نے طالب علم کا اے آئی پلان واپس لیا"],
  "super-admin/subscriptions/expire-due": ["{who} closed plans whose time was over", "{who} نے مدت ختم ہونے والے پلان بند کیے"],
  "teacher/notify": ["{who} sent a notification", "{who} نے اطلاع بھیجی"],
  "transport/driver/trips": ["{who} updated a van trip", "{who} نے وین کے سفر میں اندراج کیا"],
  "transport/trips/end": ["{who} ended a van trip", "{who} نے وین کا سفر ختم کیا"],
  upload: ["{who} uploaded a file", "{who} نے فائل اپ لوڈ کی"],
  "upload/document": ["{who} uploaded a file", "{who} نے فائل اپ لوڈ کی"],
  "upload/file": ["{who} uploaded a file", "{who} نے فائل اپ لوڈ کی"],
  "upload/image": ["{who} uploaded a picture", "{who} نے تصویر اپ لوڈ کی"],
  "upload/multiple": ["{who} uploaded files", "{who} نے فائلیں اپ لوڈ کیں"],
};

/** The same address with another method is another deed: only this one reads as the sentence above. */
const SENTENCE_ACTION: Record<string, string> = {
  attendance: "UPDATE",
  "ptm/bookings": "CREATE",
  "qa/questions": "CREATE",
  "report/progress": "CREATE",
  "report/requests": "CREATE",
};

/** Something new without words here yet: name the part of the app, never the raw address. */
const AREAS: Record<string, Pair> = {
  advertisement: ["the advertisements", "اشتہارات"],
  ai: ["the AI helper", "اے آئی مددگار"],
  alumni: ["the alumni network", "سابق طلبہ"],
  attendance: ["attendance", "حاضری"],
  billing: ["plans and billing", "پلان اور بلنگ"],
  canteen: ["the canteen", "کینٹین"],
  cash: ["the cash office", "کیش آفس"],
  communication: ["messages and notices", "پیغامات اور نوٹس"],
  exams: ["exams", "امتحانات"],
  fee: ["fees", "فیس"],
  homework: ["homework", "ہوم ورک"],
  import: ["the lists from files", "فائل سے فہرستیں"],
  library: ["the library", "لائبریری"],
  "live-classes": ["online classes", "آن لائن کلاسیں"],
  marks: ["marks", "نمبر"],
  notifications: ["notifications", "اطلاعات"],
  parent: ["a parent's page", "والدین کا صفحہ"],
  principal: ["the principal's office", "پرنسپل آفس"],
  ptm: ["parent meetings", "والدین سے ملاقاتیں"],
  qa: ["questions and answers", "سوال و جواب"],
  report: ["progress reports", "پیش رفت رپورٹیں"],
  result: ["results", "نتائج"],
  "school-admin": ["the school office", "اسکول کا دفتر"],
  student: ["a student's page", "طالب علم کا صفحہ"],
  "super-admin": ["the platform", "پلیٹ فارم"],
  teacher: ["a teacher's page", "استاد کا صفحہ"],
  timetable: ["the timetable", "ٹائم ٹیبل"],
  transport: ["the school van", "اسکول وین"],
  upload: ["files", "فائلیں"],
  user: ["their own settings", "اپنی ترتیبات"],
  users: ["an account", "اکاؤنٹ"],
};
const ELSE: Pair = ["the system", "سسٹم"];

/** Verbs for things. */
const VERBS: Record<string, Pair> = {
  CREATE: ["{who} added {item}", "{who} نے {item} کو شامل کیا"],
  READ: ["{who} opened {item}", "{who} نے {item} کو دیکھا"],
  UPDATE: ["{who} changed {item}", "{who} نے {item} میں تبدیلی کی"],
  DELETE: ["{who} removed {item}", "{who} نے {item} کو ختم کیا"],
  LOGIN: ["{who} logged in", "{who} نے لاگ اِن کیا"],
  LOGOUT: ["{who} logged out", "{who} نے لاگ آؤٹ کیا"],
  EXPORT: ["{who} downloaded {item}", "{who} نے {item} کو ڈاؤن لوڈ کیا"],
  IMPORT: ["{who} added {item} from a file", "{who} نے فائل سے {item} کو شامل کیا"],
  APPROVE: ["{who} approved {item}", "{who} نے {item} کو منظور کیا"],
  REJECT: ["{who} turned down {item}", "{who} نے {item} کو مسترد کیا"],
  SUSPEND: ["{who} switched off {item}", "{who} نے {item} کو بند کیا"],
  ACTIVATE: ["{who} switched {item} back on", "{who} نے {item} کو دوبارہ فعال کیا"],
};
const CHANGED_IN: Pair = ["{who} made a change in {item}", "{who} نے {item} میں تبدیلی کی"];

export interface AuditRow {
  entityType?: unknown;
  action?: unknown;
  userId?: unknown;
  createdAt?: unknown;
  newValues?: unknown;
}

const say = (p: Pair, locale: Locale) => (locale === "ur" ? p[1] : p[0]);
const isPath = (r: AuditRow) => String(r.entityType ?? "").includes("/") || (!/^[A-Z]/.test(String(r.entityType ?? "")) && !!(r.newValues as { method?: unknown } | null)?.method);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The whole line, with "{who}" left in for the page to put the person's name (in bold) there. */
export function auditLine(r: AuditRow, locale: Locale): string {
  const type = String(r.entityType ?? "").trim();
  const action = String(r.action ?? "");
  const event = String(obj(r.newValues).event ?? "");
  if (event && SENTENCES[event]) return say(SENTENCES[event]!, locale);
  if (action === "LOGIN" || action === "LOGOUT") return say(VERBS[action]!, locale);
  const sentence = isPath(r) ? SENTENCES[type] : undefined;
  if (sentence && (SENTENCE_ACTION[type] ?? action) === action) return say(sentence, locale);
  const thing = THINGS[type];
  if (thing && VERBS[action]) return say(VERBS[action]!, locale).replace("{item}", say(thing, locale));
  return say(CHANGED_IN, locale).replace("{item}", say(thing ?? AREAS[type.split("/")[0]!] ?? ELSE, locale));
}

/** The same line without the person, for a list that is all about one person: "Added a class". */
export function auditDeedOnly(r: AuditRow, locale: Locale): string {
  const line = auditLine(r, locale).replace(/^\{who\}\s*(نے\s+)?/, "");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** Which one: a login ID or a name that a person knows (never a database number). "" when there is none. */
export function auditDetail(r: AuditRow): string {
  const v = obj(r.newValues);
  const body = obj(v.body);
  for (const x of [v.uniqueId, v.name, v.title, body.name, body.title]) if (typeof x === "string" && x.trim()) return x.trim().length > 60 ? `${x.trim().slice(0, 57)}…` : x.trim();
  return "";
}

/** Requests that change nothing a person would call a change. */
const NOISE = /(^|[/-])preview$|\/impression$|\/check-clashes$|\/people-check$|\/conversations\/read$/;

/**
 * Older rows come in pairs for one deed: the request ("super-admin/schools") and the thing itself
 * ("Tenant"). The API writes only the second now. Keep the row that names the thing, drop the echo.
 */
export function tidyAuditRows<T extends AuditRow>(rows: readonly T[]): T[] {
  return rows.filter((r, i) => {
    if (!isPath(r)) return true;
    if (NOISE.test(String(r.entityType))) return false;
    const at = new Date(String(r.createdAt)).getTime();
    for (const j of [i - 2, i - 1, i + 1, i + 2]) {
      const o = rows[j];
      if (!o || isPath(o) || o.userId !== r.userId || ["LOGIN", "LOGOUT", "READ", "EXPORT"].includes(String(o.action))) continue;
      if (Math.abs(new Date(String(o.createdAt)).getTime() - at) <= 3000) return false;
    }
    return true;
  });
}
