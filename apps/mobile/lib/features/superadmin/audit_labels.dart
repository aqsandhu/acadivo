/// Readable "item" names for the platform audit log (same table as the website's
/// `lib/auditLabels.ts`). The API stores a model name ("SchoolSubscription") or the route that
/// made the change ("communication/conversations/read"); neither should be shown raw.
library;

typedef _Pair = (String en, String ur);

/// First path segment → area of the app.
const Map<String, _Pair> _areas = {
  'advertisement': ('Ads', 'اشتہارات'),
  'ai': ('AI helper', 'AI مددگار'),
  'alumni': ('Alumni', 'سابق طلبہ'),
  'attendance': ('Attendance', 'حاضری'),
  'billing': ('Plans & billing', 'پلان اور بلنگ'),
  'canteen': ('Canteen', 'کینٹین'),
  'communication': ('Messages & notices', 'پیغامات اور نوٹس'),
  'exams': ('Exams', 'امتحانات'),
  'export': ('Export', 'ایکسپورٹ'),
  'fee': ('Fees', 'فیس'),
  'homework': ('Homework', 'ہوم ورک'),
  'import': ('Import', 'امپورٹ'),
  'library': ('Library', 'لائبریری'),
  'live-classes': ('Online classes', 'آن لائن کلاسز'),
  'marks': ('Marks', 'نمبر'),
  'notifications': ('Notifications', 'اطلاعات'),
  'parent': ('Parent', 'والدین'),
  'principal': ('Principal', 'پرنسپل'),
  'ptm': ('Parent meetings', 'والدین سے ملاقاتیں'),
  'qa': ('Questions & answers', 'سوال و جواب'),
  'report': ('Progress reports', 'پیش رفت رپورٹس'),
  'result': ('Results', 'نتائج'),
  'school-admin': ('School office', 'اسکول دفتر'),
  'super-admin': ('Platform', 'پلیٹ فارم'),
  'teacher': ('Teacher', 'استاد'),
  'timetable': ('Timetable', 'ٹائم ٹیبل'),
  'transport': ('School van', 'اسکول وین'),
  'upload': ('File upload', 'فائل اپ لوڈ'),
  'users': ('Account', 'اکاؤنٹ'),
  'students': ('Students', 'طلبہ'),
};

/// Model names stored by the services.
const Map<String, _Pair> _models = {
  'Advertisement': ('Ad', 'اشتہار'),
  'AiSettings': ('AI settings', 'AI ترتیبات'),
  'Announcement': ('Notice', 'نوٹس'),
  'Class': ('Class', 'کلاس'),
  'Driver': ('Van driver', 'وین ڈرائیور'),
  'Notification': ('Notification', 'اطلاع'),
  'PlatformAnnouncement': ('Platform announcement', 'پلیٹ فارم اعلان'),
  'PlatformPlan': ('Plan', 'پلان'),
  'SchoolSubscription': ('School plan', 'ادارے کا پلان'),
  'Section': ('Section', 'سیکشن'),
  'Setting': ('School settings', 'ادارے کی ترتیبات'),
  'SchoolHoliday': ('Holiday', 'چھٹی'),
  'Student': ('Student', 'طالب علم'),
  'StudentAiSubscription': ('Student AI plan', 'طالب علم AI پلان'),
  'SuperAdmin': ('Super admin', 'سپر ایڈمن'),
  'Teacher': ('Teacher', 'استاد'),
  'TeacherSubject': ('Teacher\'s subject', 'استاد کا مضمون'),
  'Tenant': ('School', 'ادارہ'),
  'User': ('User account', 'صارف اکاؤنٹ'),
  'UserSearch': ('People search', 'افراد کی تلاش'),
  'UserData': ('A person\'s details', 'کسی فرد کی تفصیل'),
  'StudentParent': ('Parent of a student', 'طالب علم کے والدین'),
  'SchoolAdmin': ('Office account', 'دفتر کا اکاؤنٹ'),
  'SchoolAccounts': ('School accounts', 'اسکول کے اکاؤنٹ'),
  'Parent': ('Parent', 'والدین'),
};

/// Later path segments (what was done / to what).
const Map<String, _Pair> _words = {
  'activate': ('activate', 'فعال کیا'),
  'ai': ('AI', 'AI'),
  'answer': ('answer', 'جواب'),
  'announcements': ('notices', 'نوٹس'),
  'approve': ('approve', 'منظوری'),
  'archive': ('archive', 'محفوظ شدہ'),
  'bookings': ('bookings', 'بکنگ'),
  'cancel': ('cancel', 'منسوخ'),
  'checkout': ('checkout', 'ادائیگی'),
  'classes': ('classes', 'کلاسز'),
  'complete': ('complete', 'مکمل'),
  'confirm': ('confirm', 'تصدیق'),
  'conversations': ('conversations', 'گفتگو'),
  'deactivate': ('deactivate', 'غیر فعال'),
  'discounts': ('discounts', 'رعایت'),
  'file': ('file', 'فائل'),
  'grade': ('grade', 'گریڈ'),
  'image': ('image', 'تصویر'),
  'impression': ('shown', 'دکھایا گیا'),
  'installments': ('instalments', 'اقساط'),
  'mark': ('mark', 'لگائی'),
  'me': ('own profile', 'اپنا پروفائل'),
  'messages': ('messages', 'پیغامات'),
  'notify': ('send notification', 'اطلاع بھیجی'),
  'payments': ('payments', 'ادائیگیاں'),
  'pin': ('pin', 'پن'),
  'plans': ('plans', 'پلان'),
  'preferences': ('preferences', 'ترجیحات'),
  'publish': ('publish', 'شائع'),
  'questions': ('questions', 'سوالات'),
  'read': ('read', 'پڑھا'),
  'records': ('bills', 'بل'),
  'reject': ('reject', 'مسترد'),
  'remind': ('reminder', 'یاد دہانی'),
  'reminders': ('reminders', 'یاد دہانیاں'),
  'report-requests': ('report requests', 'رپورٹ کی درخواستیں'),
  'requests': ('requests', 'درخواستیں'),
  'reset-password': ('reset password', 'پاس ورڈ ری سیٹ'),
  'schools': ('schools', 'ادارے'),
  'send': ('send', 'بھیجا'),
  'settings': ('settings', 'ترتیبات'),
  'share': ('share', 'شیئر'),
  'sibling': ('sibling', 'بہن بھائی'),
  'status': ('status', 'حالت'),
  'students': ('students', 'طلبہ'),
  'submissions': ('submissions', 'جمع شدہ کام'),
  'submit': ('submit', 'جمع'),
  'subscription': ('plan', 'پلان'),
  'teachers': ('teachers', 'اساتذہ'),
  'trips': ('trips', 'سفر'),
  'users': ('users', 'صارفین'),
};

String _humanise(String s) {
  final words = s.replaceAllMapped(RegExp('([a-z])([A-Z])'), (m) => '${m[1]} ${m[2]}').replaceAll(RegExp('[-_]+'), ' ').trim().toLowerCase();
  return words.isEmpty ? s : words[0].toUpperCase() + words.substring(1);
}

String? _pick(_Pair? p, bool urdu) => p == null ? null : (urdu ? p.$2 : p.$1);

/// "SchoolSubscription" → "School plan"; "fee/records/remind" → "Fees: bills · reminder".
String auditItemLabel(Object? entityType, {required bool urdu}) {
  final raw = '${entityType ?? ''}'.trim();
  if (raw.isEmpty) return '—';
  if (!raw.contains('/')) return _pick(_models[raw], urdu) ?? _pick(_areas[raw], urdu) ?? _humanise(raw);
  final parts = raw.split('/').where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return '—';
  final head = _pick(_areas[parts.first], urdu) ?? _humanise(parts.first);
  final tail = parts.skip(1).map((w) => _pick(_words[w], urdu) ?? _humanise(w).toLowerCase()).join(' · ');
  return tail.isEmpty ? head : '$head: $tail';
}
