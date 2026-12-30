// Demo answers of the API for the pictures in admin_gallery_test.dart.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/ai/billing_screens.dart';
import 'package:acadivo/features/compose/compose_notification.dart';
import 'package:acadivo/features/fees/fee_setup.dart';
import 'package:acadivo/features/people/people_screens.dart';
import 'package:acadivo/features/results/results_admin.dart';
import 'package:acadivo/features/school/admin_parts.dart';
import 'package:acadivo/features/school/school_setup.dart';
import 'package:acadivo/features/superadmin/manual_billing_screens.dart';
import 'package:acadivo/features/superadmin/plans_screens.dart';
import 'package:acadivo/features/superadmin/super_screens.dart';
import 'package:acadivo/features/superadmin/team_screens.dart';
import 'package:acadivo/features/timetable/timetable_editor.dart';
import 'package:acadivo/l10n/l10n.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'b3_fixtures.dart' show Shot;

export 'b3_fixtures.dart' show Shot;

String _ago({int days = 0}) => DateTime.now().subtract(Duration(days: days)).toUtc().toIso8601String();
String _in({int days = 0}) => DateTime.now().add(Duration(days: days)).toUtc().toIso8601String();

Map<String, Object?> _p(String id, String first, String last, String uid, [Map<String, Object?> more = const {}]) =>
    {'id': id, 'userId': id, 'uniqueId': uid, 'firstName': first, 'lastName': last, ...more};

final students = [
  _p('s1', 'Ahmed', 'Malik', 'STD-LHR001-0027', {'class': {'name': 'Class 10'}, 'section': {'name': 'B'}, 'rollNumber': '4', 'phone': '03001234567'}),
  _p('s2', 'Ayesha', 'Abbasi', 'STD-LHR001-0011', {'class': {'name': 'Class 5'}, 'section': {'name': 'A'}, 'rollNumber': '2'}),
  _p('s3', 'Bilal', 'Siddiqui', 'STD-LHR001-0009', {'class': {'name': 'Class 5'}, 'section': {'name': 'B'}, 'rollNumber': '7', 'isActive': false}),
  _p('s4', 'فاطمہ', 'نور', 'STD-LHR001-0031', {'class': {'name': 'Class 8'}, 'section': {'name': 'A'}, 'rollNumber': '12'}),
  _p('s5', 'Hamza', 'Qureshi', 'STD-LHR001-0014', {'class': {'name': 'Class 8'}, 'section': {'name': 'B'}, 'rollNumber': '9'}),
  _p('s6', 'Zoya', 'Raza', 'STD-LHR001-0017', {'class': {'name': 'Class 8'}, 'section': {'name': 'B'}, 'rollNumber': '15'}),
];
final teachers = [
  _p('t1', 'Sadia', 'Malik', 'TCH-LHR001-0001'),
  _p('t2', 'Muhammad', 'Aslam', 'TCH-LHR001-0002'),
  _p('t3', 'Ayesha', 'Siddiqui', 'TCH-LHR001-0003'),
  _p('t4', 'Hafiz', 'Abdullah', 'TCH-LHR001-0005'),
];
final classTree = [
  {
    'id': 'c5', 'name': 'Class 5', 'grade': '5', 'academicYear': '2026-2027', 'roomNumber': 'R-5', 'studentCount': 11,
    'sections': [
      {'id': 'c5a', 'name': 'A', 'studentCount': 6, 'classTeacher': {'id': 't1', 'firstName': 'Sadia', 'lastName': 'Malik'}},
      {'id': 'c5b', 'name': 'B', 'studentCount': 5},
    ],
  },
  {
    'id': 'c8', 'name': 'Class 8', 'grade': '8', 'academicYear': '2026-2027', 'roomNumber': 'R-8', 'studentCount': 10,
    'sections': [
      {'id': 'c8a', 'name': 'A', 'studentCount': 5, 'classTeacher': {'id': 't3', 'firstName': 'Ayesha', 'lastName': 'Siddiqui'}},
      {'id': 'c8b', 'name': 'B', 'studentCount': 5},
    ],
  },
  {'id': 'c10', 'name': 'Class 10', 'grade': '10', 'academicYear': '2026-2027', 'studentCount': 0, 'sections': <Object>[]},
];
final subjects = [
  {'id': 'sub1', 'name': 'English', 'code': 'ENG'},
  {'id': 'sub2', 'name': 'Mathematics', 'code': 'MATH'},
  {'id': 'sub3', 'name': 'اردو', 'code': 'URD'},
  {'id': 'sub4', 'name': 'Science', 'code': 'SCI'},
];
final assignments = [
  {'id': 'a1', 'subject': {'id': 'sub1', 'name': 'English'}, 'class': {'name': 'Class 5'}, 'section': {'name': 'A'}, 'teacher': {'user': {'firstName': 'Sadia', 'lastName': 'Malik', 'uniqueId': 'TCH-LHR001-0001'}}},
  {'id': 'a2', 'subject': {'id': 'sub2', 'name': 'Mathematics'}, 'class': {'name': 'Class 5'}, 'section': {'name': 'A'}, 'teacher': {'user': {'firstName': 'Muhammad', 'lastName': 'Aslam', 'uniqueId': 'TCH-LHR001-0002'}}},
  {'id': 'a3', 'subject': {'id': 'sub2', 'name': 'Mathematics'}, 'class': {'name': 'Class 8'}, 'section': {'name': 'B'}, 'teacher': {'user': {'firstName': 'Muhammad', 'lastName': 'Aslam', 'uniqueId': 'TCH-LHR001-0002'}}},
];
final settings = {
  'academic_year': {'value': '2026-2027'},
  'school_start_time': {'value': '07:45'},
  'school_end_time': {'value': '13:30'},
  'school_days': {'value': 'MON,TUE,WED,THU,FRI,SAT'},
};
/// Upcoming holidays, relative to the day the gallery runs (never today).
final holidays = [
  for (final (i, h) in const [('Eid-ul-Fitr', 12, 3), ('Pakistan Day', 40, 1), ('Summer vacation', 150, 61)].indexed)
    {
      'id': 'hol$i',
      'name': h.$1,
      'startDate': DateTime.now().toUtc().add(Duration(hours: 5, days: h.$2)).toIso8601String().substring(0, 10),
      'endDate': DateTime.now().toUtc().add(Duration(hours: 5, days: h.$2 + h.$3 - 1)).toIso8601String().substring(0, 10),
      'days': h.$3,
    },
];
final profile = {'name': 'Allama Iqbal Public School', 'code': 'LHR001', 'city': 'Lahore', 'address': '45-B, Main Boulevard, Gulberg III, Lahore', 'phone': '+924235870001', 'email': 'info@aips.edu.pk'};
final structures = [
  {'id': 'f1', 'name': 'Monthly tuition — Class 10', 'feeType': 'TUITION', 'frequency': 'MONTHLY', 'amount': 6500, 'class': {'name': 'Class 10'}, 'academicYear': '2026-2027', 'lateFeePerDay': 50, 'isActive': true},
  {'id': 'f2', 'name': 'Monthly tuition — Class 5', 'feeType': 'TUITION', 'frequency': 'MONTHLY', 'amount': 4500, 'class': {'name': 'Class 5'}, 'academicYear': '2026-2027', 'lateFeePerDay': 50, 'isActive': true},
  {'id': 'f3', 'name': 'Admission fee', 'feeType': 'ADMISSION', 'frequency': 'ONE_TIME', 'amount': 15000, 'academicYear': '2026-2027', 'isActive': true},
  {'id': 'f4', 'name': 'Lab fee 2025', 'feeType': 'LAB', 'frequency': 'YEARLY', 'amount': 2000, 'class': {'name': 'Class 10'}, 'academicYear': '2025-2026', 'isActive': false},
];
final discounts = [
  {'id': 'd1', 'student': {'firstName': 'Ali', 'lastName': 'Chaudhry', 'user': {'uniqueId': 'STD-LHR001-0023'}}, 'type': 'PERCENTAGE', 'value': 10, 'category': 'SIBLING', 'feeStructure': {'name': 'Monthly tuition — Class 10'}, 'reason': 'Sibling discount', 'isActive': true},
  {'id': 'd2', 'student': {'firstName': 'Hamza', 'lastName': 'Qureshi', 'user': {'uniqueId': 'STD-LHR001-0014'}}, 'type': 'FIXED', 'value': 1500, 'category': 'SCHOLARSHIP', 'reason': 'Hafiz-e-Quran', 'isActive': true},
  {'id': 'd3', 'student': {'firstName': 'Hamza', 'lastName': 'Sheikh', 'user': {'uniqueId': 'STD-LHR001-0005'}}, 'type': 'PERCENTAGE', 'value': 25, 'category': 'STAFF_CHILD', 'isActive': false},
];
final schemes = [
  {
    'id': 'g1', 'name': 'Standard grading', 'academicYear': '2026-2027', 'isDefault': true, 'passPercentage': 33, 'requirePassInEachSubject': true,
    'grades': [
      {'grade': 'A+', 'minPercentage': 90, 'maxPercentage': 100}, {'grade': 'A', 'minPercentage': 80, 'maxPercentage': 89.99},
      {'grade': 'B', 'minPercentage': 70, 'maxPercentage': 79.99}, {'grade': 'C', 'minPercentage': 60, 'maxPercentage': 69.99},
      {'grade': 'D', 'minPercentage': 50, 'maxPercentage': 59.99}, {'grade': 'E', 'minPercentage': 33, 'maxPercentage': 49.99},
      {'grade': 'F', 'minPercentage': 0, 'maxPercentage': 32.99},
    ],
  },
  {'id': 'g2', 'name': 'Primary (stars)', 'academicYear': '2026-2027', 'isDefault': false, 'passPercentage': 40, 'grades': [
    {'grade': 'A', 'minPercentage': 75, 'maxPercentage': 100}, {'grade': 'B', 'minPercentage': 40, 'maxPercentage': 74.99}, {'grade': 'C', 'minPercentage': 0, 'maxPercentage': 39.99},
  ]},
];
final results = [
  {'id': 'r1', 'rank': 1, 'student': {'firstName': 'Rayyan', 'lastName': 'Siddiqui'}, 'percentage': 81.7, 'grade': 'A', 'status': 'PASS', 'isPublished': true},
  {'id': 'r2', 'rank': 2, 'student': {'firstName': 'Noor', 'lastName': 'Hussain'}, 'percentage': 77.7, 'grade': 'B', 'status': 'PASS', 'isPublished': true},
  {'id': 'r3', 'rank': 3, 'student': {'firstName': 'Bilal', 'lastName': 'Siddiqui'}, 'percentage': 75.2, 'grade': 'B', 'status': 'PASS', 'isPublished': true},
  {'id': 'r4', 'rank': 4, 'student': {'firstName': 'Ayesha', 'lastName': 'Abbasi'}, 'percentage': 64.5, 'grade': 'C', 'status': 'PASS', 'isPublished': true},
  {'id': 'r5', 'rank': 5, 'student': {'firstName': 'Ibrahim', 'lastName': 'Ansari'}, 'percentage': 30.8, 'grade': 'F', 'status': 'FAIL', 'isPublished': true},
];
final schools = [
  {'id': 'k1', 'name': 'Quaid-e-Azam Science College', 'code': 'KHI001', 'city': 'Karachi', 'type': 'COLLEGE', 'subscriptionPlan': 'FREE', 'status': 'ACTIVE', 'maxStudents': 2000, 'maxTeachers': 100, 'studentCount': 412, 'teacherCount': 31},
  {'id': 'k2', 'name': 'Allama Iqbal Public School', 'code': 'LHR001', 'city': 'Lahore', 'type': 'SCHOOL', 'subscriptionPlan': 'STANDARD', 'status': 'ACTIVE', 'maxStudents': 2000, 'maxTeachers': 100},
  {'id': 'k3', 'name': 'Iqra Model School', 'code': 'FSD002', 'city': 'Faisalabad', 'type': 'SCHOOL', 'subscriptionPlan': 'BASIC', 'status': 'SUSPENDED', 'statusReason': 'Asked to pause until April', 'maxStudents': 500, 'maxTeachers': 40},
  {'id': 'k4', 'name': 'Al-Noor Academy', 'code': 'MUL001', 'city': 'Multan', 'type': 'ACADEMY', 'subscriptionPlan': 'FREE', 'status': 'PENDING', 'maxStudents': 300, 'maxTeachers': 20},
];
final plans = [
  {'id': 'p0', 'name': 'Free', 'tier': 'FREE', 'priceMonthly': 0, 'priceYearly': 0, 'maxStudents': 100000, 'maxTeachers': 10000, '_count': {'subscriptions': 1}, 'features': ['All daily-work features', 'Unlimited students and teachers'], 'isActive': true},
  {'id': 'p1', 'name': 'Basic', 'tier': 'BASIC', 'priceMonthly': 2999, 'priceYearly': 29990, 'maxStudents': 100000, 'maxTeachers': 10000, 'smsQuotaMonthly': 500, '_count': {'subscriptions': 0}, 'features': ['Everything in Free', 'AI teaching assistant (Basic AI)', 'SMS alerts', 'Online classes'], 'isActive': true},
  {'id': 'p2', 'name': 'Standard', 'tier': 'STANDARD', 'priceMonthly': 6999, 'priceYearly': 69990, 'maxStudents': 100000, 'maxTeachers': 10000, 'smsQuotaMonthly': 2000, '_count': {'subscriptions': 1}, 'features': ['Everything in Basic', 'AI teaching assistant (Standard AI)', 'More SMS and storage'], 'isActive': true},
  {'id': 'p3', 'name': 'Premium', 'tier': 'PREMIUM', 'priceMonthly': 14999, 'priceYearly': 149990, 'maxStudents': 100000, 'maxTeachers': 10000, '_count': {'subscriptions': 0}, 'features': ['Everything in Standard', 'Best AI model'], 'isActive': false},
];
final subs = [
  {'id': 'u1', 'tenantId': 'k2', 'tenant': {'name': 'Allama Iqbal Public School', 'code': 'LHR001', 'city': 'Lahore'}, 'plan': {'name': 'Standard', 'tier': 'STANDARD'}, 'status': 'ACTIVE', 'endDate': _in(days: 21), 'daysLeft': 21, 'amountPaid': 69990},
  {'id': 'u2', 'tenantId': 'k1', 'tenant': {'name': 'Quaid-e-Azam Science College', 'code': 'KHI001', 'city': 'Karachi'}, 'plan': {'name': 'Free', 'tier': 'FREE'}, 'status': 'ACTIVE', 'endDate': _in(days: 300), 'daysLeft': 300, 'amountPaid': 0},
  {'id': 'u3', 'tenantId': 'k3', 'tenant': {'name': 'Iqra Model School', 'code': 'FSD002', 'city': 'Faisalabad'}, 'plan': {'name': 'Basic', 'tier': 'BASIC'}, 'status': 'EXPIRED', 'endDate': _ago(days: 12), 'daysLeft': -12, 'amountPaid': 2999},
];
final payments = [
  {'id': 'y1', 'kind': 'STUDENT_AI', 'amount': 199, 'school': {'name': 'Allama Iqbal Public School'}, 'student': {'firstName': 'Anaya', 'lastName': 'Iqbal', 'uniqueId': 'STD-LHR001-0001'}, 'paidAt': _ago(days: 6), 'gateway': 'OFFLINE', 'method': 'JAZZCASH', 'reference': 'JC-LHR001-202612-01', 'status': 'COMPLETED'},
  {'id': 'y2', 'kind': 'INSTITUTION', 'tier': 'STANDARD', 'amount': 69990, 'school': {'name': 'Allama Iqbal Public School'}, 'paidAt': _ago(days: 120), 'gateway': 'OFFLINE', 'method': 'BANK_TRANSFER', 'reference': 'HBL-LHR001-2026-0001', 'status': 'COMPLETED'},
  {'id': 'y3', 'kind': 'INSTITUTION', 'tier': 'BASIC', 'amount': 2999, 'school': {'name': 'Iqra Model School'}, 'paidAt': _ago(days: 40), 'gateway': 'JAZZCASH', 'reference': '', 'status': 'PENDING'},
];
final ads = [
  {'id': 'ad1', 'title': 'Winter uniform sale', 'description': '20% off on blazers and sweaters at Lahore Uniform House until 15 January.', 'status': 'ACTIVE', 'targetRoles': ['PARENT'], 'targetCities': ['Lahore'], 'startDate': _ago(days: 3), 'endDate': _in(days: 20), 'impressionCount': 1240, 'clickCount': 86, 'ctaLabel': 'See the offer', 'advertiserName': 'Lahore Uniform House'},
  {'id': 'ad2', 'title': 'کتابوں پر رعایت', 'description': 'نئے سال کی کتابیں اور کاپیاں خصوصی رعایت پر۔', 'status': 'DRAFT', 'targetRoles': <String>[], 'targetCities': <String>[], 'startDate': _in(days: 2), 'endDate': _in(days: 30), 'impressionCount': 0, 'clickCount': 0},
  {'id': 'ad3', 'title': 'Science fair tickets', 'description': 'Family tickets for the Karachi science fair.', 'status': 'PAUSED', 'targetRoles': ['STUDENT', 'PARENT'], 'targetCities': ['Karachi'], 'startDate': _ago(days: 20), 'endDate': _in(days: 2), 'impressionCount': 310, 'clickCount': 12},
];
final permissions = [
  {'key': 'SCHOOLS_MANAGE', 'label': 'Add and suspend schools', 'labelUr': 'اسکول شامل اور معطل کرنا', 'description': 'Register schools, change their status.'},
  {'key': 'SUBSCRIPTIONS_MANAGE', 'label': 'Plans and payments', 'labelUr': 'پلان اور ادائیگیاں', 'description': 'Change plans, record payments.'},
  {'key': 'ANALYTICS_VIEW', 'label': 'See platform numbers', 'labelUr': 'پلیٹ فارم کے اعداد دیکھنا', 'description': 'Read-only reports.'},
  {'key': 'ADS_MANAGE', 'label': 'Advertisements', 'labelUr': 'اشتہارات', 'description': 'Create and publish ads.'},
];
final admins = [
  {'id': 'o1', 'firstName': 'Abdul', 'lastName': 'Qadeer', 'uniqueId': 'SUP-0001', 'isOwner': true, 'isActive': true},
  {'id': 'o2', 'firstName': 'Sana', 'lastName': 'Javed', 'uniqueId': 'SUP-0002', 'isActive': true, 'permissions': ['SCHOOLS_MANAGE', 'SUBSCRIPTIONS_MANAGE']},
  {'id': 'o3', 'firstName': 'Usman', 'lastName': 'Tariq', 'uniqueId': 'SUP-0003', 'isActive': false, 'permissions': ['ANALYTICS_VIEW']},
  {'id': 'o4', 'firstName': 'Hira', 'lastName': 'Khan', 'uniqueId': 'SUP-0004', 'isActive': true, 'permissions': <String>[]},
];
final aiSettings = {
  'mode': 'mock',
  'premiumFeatures': ['AI_TEACHER', 'AI_STUDENT_VERIFY', 'SMS'],
  'teacherAiEnabled': true,
  'providers': [
    {'id': 'DEEPSEEK', 'label': 'DeepSeek', 'configured': true},
    {'id': 'ANTHROPIC', 'label': 'Anthropic Claude', 'configured': false},
    {'id': 'MOCK', 'label': 'Mock', 'configured': true},
  ],
  'providersEnabled': {'DEEPSEEK': true, 'ANTHROPIC': false, 'MOCK': true},
  'tiers': {
    'BASIC': {'provider': 'DEEPSEEK', 'model': 'deepseek-chat', 'label': 'Basic AI', 'monthlyRequests': 2000, 'features': ['AI_TEACHER', 'SMS']},
    'STANDARD': {'provider': 'DEEPSEEK', 'model': 'deepseek-reasoner', 'label': 'Standard AI', 'monthlyRequests': 6000, 'features': ['AI_TEACHER', 'SMS', 'ONLINE_CLASSES']},
    'PREMIUM': {'provider': 'ANTHROPIC', 'model': 'claude-sonnet', 'label': 'Best AI', 'monthlyRequests': 15000, 'features': ['AI_TEACHER', 'SMS', 'ONLINE_CLASSES']},
  },
  'student': {'enabled': true, 'provider': 'DEEPSEEK', 'priceMonthly': 199, 'dailySoftLimit': 20, 'dailyHardCap': 200, 'fallbackProvider': 'DEEPSEEK', 'fallbackModel': 'deepseek-chat'},
};
final aiUsage = {
  'totals': {'requests': 1840, 'costPkr': 2310},
  'schools': [
    {'name': 'Allama Iqbal Public School', 'code': 'LHR001', 'tier': 'STANDARD', 'teacher': {'requests': 1320, 'limit': 6000}, 'student': {'requests': 480, 'fallbackChecks': 35}, 'costPkr': 2010},
    {'name': 'Iqra Model School', 'code': 'FSD002', 'tier': 'BASIC', 'teacher': {'requests': 40, 'limit': 2000}, 'student': {'requests': 0}, 'costPkr': 300},
  ],
};
final billingPlans = {
  'institution': [
    {'tier': 'FREE', 'priceMonthly': 0, 'ai': {'modelLabel': '', 'monthlyRequests': 0}, 'features': <String>[]},
    {'tier': 'BASIC', 'priceMonthly': 2999, 'ai': {'modelLabel': 'Basic AI', 'monthlyRequests': 2000}, 'features': ['AI_TEACHER', 'SMS']},
    {'tier': 'STANDARD', 'priceMonthly': 6999, 'ai': {'modelLabel': 'Standard AI', 'monthlyRequests': 6000}, 'features': ['AI_TEACHER', 'SMS', 'ONLINE_CLASSES']},
    {'tier': 'PREMIUM', 'priceMonthly': 14999, 'ai': {'modelLabel': 'Best AI', 'monthlyRequests': 15000}, 'features': ['AI_TEACHER', 'SMS', 'ONLINE_CLASSES']},
  ],
  'student': {'enabled': true, 'priceMonthly': 199},
};
final subscription = {
  'tier': 'STANDARD', 'status': 'ACTIVE', 'renewsAt': _in(days: 21), 'aiUsage': {'requests': 1320, 'limit': 6000, 'resetsAt': _in(days: 5)},
  'payments': [{'tier': 'STANDARD', 'amount': 6999, 'paidAt': _ago(days: 9), 'status': 'COMPLETED'}],
};
const _cs = ClassSection(classId: 'c5', sectionId: 'c5b', className: 'Class 5', sectionName: 'B');

Future<void> _tap(WidgetTester t, Finder f) async {
  await t.ensureVisible(f.first);
  await t.pumpAndSettle();
  await t.tap(f.first);
}

/// A class name as the screen shows it: English, or its Urdu display name in Urdu mode.
Finder _named(String name) => find.byWidgetPredicate((w) => w is Text && (w.data == name || w.data == displayName(name, 'ur')));

final _people = {ApiConstants.adminStudents: students, ApiConstants.adminTeachers: teachers, ApiConstants.adminParents: <Object>[], ApiConstants.adminClasses: classTree};
const _tabs = [
  (label: 'Students', path: ApiConstants.adminStudents, role: 'STUDENT'),
  (label: 'Teachers', path: ApiConstants.adminTeachers, role: 'TEACHER'),
  (label: 'Parents', path: ApiConstants.adminParents, role: 'PARENT'),
];

final adminShots = <Shot>[
  Shot('people', const DirectoryScreen(canCreate: true, tabs: _tabs), _people, role: 'ADMIN'),
  Shot('people-sheet', const DirectoryScreen(canCreate: true, tabs: _tabs), _people, role: 'ADMIN', act: (t) => _tap(t, find.text('Ahmed Malik'))),
  Shot('people-empty', const DirectoryScreen(canCreate: true, tabs: _tabs), {ApiConstants.adminStudents: <Object>[]}, role: 'ADMIN'),
  Shot('student-1', const CreateStudentScreen(), _people, role: 'ADMIN', act: (t) => _tap(t, find.byKey(const Key('form-next')))),
  Shot('student-2', const CreateStudentScreen(), _people, role: 'ADMIN', act: (t) async {
    await t.enterText(find.byType(TextFormField).first, 'Ali');
    await _tap(t, _named('Class 5 - A'));
    await t.pumpAndSettle();
    await _tap(t, find.byKey(const Key('form-next')));
  }),
  Shot(
      'handover',
      Builder(
          builder: (c) => Scaffold(
              body: Align(
                  alignment: Alignment.bottomCenter,
                  child: HandOverCard(
                      title: c.tr('{name} is admitted', {'name': 'Ali Raza'}),
                      message: c.dot([c.cls('Class 5 - A'), c.tr('Give these IDs to the family. They set their own password at first login with a code sent by SMS.')]),
                      lines: [(label: c.tr('Student ID'), value: 'STD-LHR001-0032'), (label: c.tr('Parent ID'), value: 'PRT-LHR001-0032')],
                      nextLabel: c.tr('Add another student'),
                      onNext: () {})))),
      const {},
      role: 'ADMIN'),
  Shot('compose', const ComposeNotificationScreen(), {ApiConstants.adminClasses: classTree}, role: 'ADMIN', height: 900),
  Shot('compose-class', const ComposeNotificationScreen(), {ApiConstants.adminClasses: classTree}, role: 'ADMIN', height: 1000, act: (t) async {
    await _tap(t, find.byKey(const Key('aud-classGroup')));
    await t.pumpAndSettle();
    await _tap(t, _named('Class 5 - B'));
  }),
  Shot('compose-confirm', const ComposeNotificationScreen(), {ApiConstants.adminClasses: classTree}, role: 'ADMIN', act: (t) async {
    await t.enterText(find.byKey(const Key('notify-title')), 'School closed tomorrow');
    await t.enterText(find.byKey(const Key('notify-body')), 'Due to heavy rain the school stays closed on Friday. Classes start again on Monday at 7:45.');
    await _tap(t, find.byKey(const Key('notify-send')));
  }),
  Shot('classes', const ClassesScreen(), {ApiConstants.adminClasses: classTree}, role: 'ADMIN'),
  Shot('subjects', const SubjectsScreen(), {ApiConstants.adminSubjects: subjects, ApiConstants.adminAssignments: assignments}, role: 'ADMIN'),
  Shot('subjects-who', const SubjectsScreen(), {ApiConstants.adminSubjects: subjects, ApiConstants.adminAssignments: assignments},
      role: 'ADMIN', act: (t) => _tap(t, find.byType(Tab).last)),
  Shot('settings', const SchoolSettingsScreen(), {ApiConstants.adminSettings: settings, ApiConstants.adminProfile: profile, ApiConstants.adminHolidays: holidays}, role: 'ADMIN', height: 2500),
  Shot('fee-structures', const FeeStructuresScreen(), {ApiConstants.feeStructures: structures}, role: 'ADMIN'),
  Shot('discounts', const FeeDiscountsScreen(), {ApiConstants.feeDiscounts: discounts}, role: 'ADMIN'),
  Shot('grading', const GradingSchemesScreen(), {ApiConstants.gradingSchemes: schemes}, role: 'ADMIN', height: 1000),
  Shot('results', const ResultsPublishScreen(classSection: _cs), {ApiConstants.results: results}, role: 'ADMIN', height: 1000),
  Shot('period', const PeriodFormScreen(classSection: _cs), {ApiConstants.adminSubjects: subjects, ApiConstants.adminTeachers: teachers, ApiConstants.adminAssignments: <Object>[]},
      role: 'ADMIN', height: 1000),
  Shot('schools', const SchoolsScreen(), {ApiConstants.superSchools: schools}, role: 'SUPER_ADMIN'),
  Shot('schools-sheet', const SchoolsScreen(), {ApiConstants.superSchools: schools}, role: 'SUPER_ADMIN', act: (t) => _tap(t, find.text('Allama Iqbal Public School'))),
  Shot('school-add', const SchoolsScreen(), {ApiConstants.superSchools: schools}, role: 'SUPER_ADMIN', act: (t) => _tap(t, find.byKey(const Key('add-school')))),
  Shot('plans', const PlansScreen(), {ApiConstants.superPlans: plans, ApiConstants.superSubscriptions: subs}, role: 'SUPER_ADMIN', height: 1300),
  Shot('plans-subs', const PlansScreen(), {ApiConstants.superPlans: plans, ApiConstants.superSubscriptions: subs},
      role: 'SUPER_ADMIN', act: (t) => _tap(t, find.byType(Tab).last)),
  Shot('payments', const PaymentsLedgerScreen(), {ApiConstants.superPayments: payments}, role: 'SUPER_ADMIN'),
  Shot('student-ai', const StudentAiPlansScreen(), {
    ApiConstants.superStudentAi: [
      {'studentId': 's1', 'student': {'firstName': 'Anaya', 'lastName': 'Iqbal', 'uniqueId': 'STD-LHR001-0001'}, 'school': {'name': 'Allama Iqbal Public School'}, 'active': true, 'status': 'ACTIVE', 'periodStart': _ago(days: 6), 'periodEnd': _in(days: 24), 'usedToday': 7, 'dailyLimit': 20},
      {'studentId': 's2', 'student': {'firstName': 'Bilal', 'lastName': 'Siddiqui', 'uniqueId': 'STD-LHR001-0009'}, 'school': {'name': 'Allama Iqbal Public School'}, 'active': false, 'status': 'CANCELLED', 'periodStart': _ago(days: 60), 'periodEnd': _ago(days: 30)},
    ],
  }, role: 'SUPER_ADMIN'),
  Shot('ads', const AdsAdminScreen(), {ApiConstants.superAds: ads}, role: 'SUPER_ADMIN', height: 1000),
  Shot('ad-new', const CreateAdScreen(), const {}, role: 'SUPER_ADMIN', height: 1300),
  Shot('announce', const SystemAnnouncementScreen(), const {}, role: 'SUPER_ADMIN', height: 1000),
  Shot('ai-settings', const SuperAiSettingsScreen(), {ApiConstants.superAiSettings: aiSettings, ApiConstants.superAiUsage: aiUsage}, role: 'SUPER_ADMIN', height: 3400),
  Shot('ai-usage', const SuperAiSettingsScreen(), {ApiConstants.superAiSettings: aiSettings, ApiConstants.superAiUsage: aiUsage},
      role: 'SUPER_ADMIN', act: (t) => _tap(t, find.byType(Tab).last)),
  Shot('team', const SuperAdminsScreen(), {ApiConstants.superAdmins: admins, ApiConstants.superPermissions: permissions}, role: 'SUPER_ADMIN'),
  Shot('team-perms', SuperAdminPermissionsScreen(admin: admins[1], catalog: permissions.cast()), const {}, role: 'SUPER_ADMIN', height: 1000),
  Shot('billing', const PlanBillingScreen(), {ApiConstants.billingSubscription: subscription, ApiConstants.billingPlans: billingPlans}, role: 'ADMIN', height: 2600),
];

