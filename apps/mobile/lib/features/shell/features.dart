/// What each role can do in the app. One list drives the dashboard tiles and
/// the "More" menu, so both always stay in sync.
///
/// Advertisements are deliberately NOT a feature here: daily-work screens
/// never show ads. The Offers page is reachable only from the More menu and
/// from an ad notification.
library;

import 'package:flutter/material.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/json.dart';
import '../../l10n/l10n.dart';
import '../../models/user.dart';
import '../ai/billing_screens.dart';
import '../alumni/alumni_screens.dart';
import '../transport/transport_screens.dart';
import '../canteen/canteen_screens.dart';
import '../cash/cash_desk.dart';
import '../cash/cash_drawer.dart';
import '../cash/cash_office.dart';
import '../cash/plan_desk.dart';
import '../library/library_screens.dart';
import '../live/live_class_screens.dart';
import '../ptm/ptm_screens.dart';
import '../attendance/attendance_view.dart';
import '../attendance/mark_attendance.dart';
import '../chat/conversations.dart';
import '../common/json_report.dart';
import '../common/widgets.dart';
import '../compose/compose_notification.dart';
import '../fees/fee_admin.dart';
import '../fees/fee_setup.dart';
import '../fees/fees_screen.dart';
import '../homework/homework_screens.dart';
import '../notices/noticeboard.dart';
import '../people/people_screens.dart';
import '../qa/qa_screens.dart';
import '../reports/report_screens.dart';
import '../results/marks_entry.dart';
import '../results/results_admin.dart';
import '../results/results_screen.dart';
import '../school/school_setup.dart';
import '../superadmin/manual_billing_screens.dart';
import '../superadmin/oversight_screens.dart';
import '../superadmin/plans_screens.dart';
import '../superadmin/super_screens.dart';
import '../superadmin/team_screens.dart';
import '../timetable/timetable_editor.dart';
import '../timetable/timetable_screen.dart';

class Feature {
  const Feature(this.id, this.title, this.builder, {this.permission});
  final String id;

  /// English title (translated with `context.tr` when shown).
  final String title;
  final WidgetBuilder builder;

  /// Super-admin permission needed to see this feature.
  final String? permission;

  /// Colour, icon and home group come from the one map in `core/areas.dart`,
  /// keyed by [id]: a feature can never have two colours.
  FeatureStyle get style => featureStyle(id);
  Area get area => style.area;
  IconData get icon => style.icon;
  FeatureGroup get group => style.group;

  /// Opens the screen in this feature's colour: its app bar and every screen opened from it follow.
  void open(BuildContext context) => push(context, AreaScope(area: area, icon: icon, child: builder(context)));
}

/// A block of tiles on a home screen.
class FeatureSection {
  const FeatureSection(this.title, this.features, {this.primary = false});

  /// English heading (translated when shown).
  final String title;
  final List<Feature> features;

  /// The daily jobs: big solid tiles. Other sections use the quieter soft icons.
  final bool primary;
}

/// The jobs a classroom role does every day, in the order they are shown first.
const Map<UserRole, List<String>> _dailyJobs = {
  UserRole.student: ['homework', 'timetable', 'attendance', 'qa', 'results', 'notices'],
  UserRole.parent: ['attendance', 'homework', 'results', 'fees', 'message-teacher', 'notices'],
  UserRole.teacher: ['attendance', 'homework', 'qa', 'marks', 'notify', 'timetable'],
};

/// The school office's daily tiles, in this order.
const _officeDaily = ['fee-collection', 'new-student', 'people', 'notify', 'attendance', 'notices'];

/// The platform owner's daily tiles, in this order (the website's home shows the same six jobs).
const _platformDaily = ['schools', 'payments', 'announcement', 'ads', 'plans', 'analytics'];

/// Office tiles that give up their place among the daily six.
const _officeLater = {'teacher-activity': FeatureGroup.academics, 'ptm': FeatureGroup.services};

/// How [features] are laid out on the home screen of [role].
///
/// Management roles (principal, administration, super admin) get the groups
/// Daily work · Money · Academics · Services · School, so 23 tiles are easy to
/// scan. Classroom roles get their six daily jobs first, then the rest.
List<FeatureSection> homeSections(UserRole role, List<Feature> features) {
  if (features.isEmpty) return const [];
  if (role == UserRole.admin) {
    // The school office: its six daily tiles start with the two jobs done all day long, taking a
    // fee and admitting a student. What is looked at now and then sits in the groups below.
    FeatureGroup groupOf(Feature f) => _officeLater[f.id] ?? (_officeDaily.contains(f.id) ? FeatureGroup.daily : f.group);
    final daily = [
      for (final id in _officeDaily)
        for (final f in features)
          if (f.id == id) f,
      ...features.where((f) => groupOf(f) == FeatureGroup.daily && !_officeDaily.contains(f.id)),
    ];
    return [
      if (daily.isNotEmpty) FeatureSection(FeatureGroup.daily.title, daily, primary: true),
      for (final g in FeatureGroup.values)
        if (g != FeatureGroup.daily && features.any((f) => groupOf(f) == g))
          FeatureSection(g.title, features.where((f) => groupOf(f) == g).toList()),
    ];
  }
  if (role == UserRole.superAdmin) {
    final daily = [
      for (final id in _platformDaily)
        for (final f in features)
          if (f.id == id) f,
    ];
    final rest = features.where((f) => !_platformDaily.contains(f.id)).toList();
    return [
      if (daily.isNotEmpty) FeatureSection(FeatureGroup.daily.title, daily, primary: true),
      if (rest.isNotEmpty) FeatureSection(trKey('Platform'), rest),
    ];
  }
  if (const [UserRole.principal, UserRole.superAdmin].contains(role)) {
    return [
      for (final g in FeatureGroup.values)
        if (features.any((f) => f.group == g))
          FeatureSection(
            role == UserRole.superAdmin && g == FeatureGroup.school ? trKey('Platform') : g.title,
            features.where((f) => f.group == g).toList(),
            primary: g == FeatureGroup.daily,
          ),
    ];
  }
  final daily = _dailyJobs[role];
  if (daily == null || features.length <= 6) {
    return [FeatureSection(trKey('What would you like to do?'), features, primary: true)];
  }
  final first = [
    for (final id in daily)
      for (final f in features)
        if (f.id == id) f,
  ];
  final rest = features.where((f) => !daily.contains(f.id)).toList();
  return [
    FeatureSection(trKey('What would you like to do?'), first, primary: true),
    if (rest.isNotEmpty) FeatureSection(trKey('More to explore'), rest),
  ];
}

Widget _needsChild(BuildContext context) => Scaffold(
      appBar: AreaAppBar(),
      body: FriendlyEmpty(
        area: Area.slate,
        message: context.tr('No child is linked to your account yet. Please contact the school office.'),
      ),
    );

/// Features for [user]. For a parent, [child] is the selected child
/// (`{id, firstName, lastName}`); for a super admin, [permissions] are the
/// sub-permissions they hold (`null` = owner / everything).

/// Principal + administration: pick a class, see its week, tap to add or change a period.
/// The server refuses clashes; the editor shows why.
Feature _schoolTimetable() => Feature(
    'timetable',
    trKey('Timetable'),
    (c) => ClassPickerScreen(
          title: c.tr('Timetable'),
          path: ApiConstants.adminClasses,
          schoolTree: true,
          onPick: (c2, cs) => push(
              c2,
              TimetableScreen(
                path: ApiConstants.timetable,
                query: {'classId': cs.classId, 'sectionId': cs.sectionId, 'limit': 100},
                title: c2.cls(cs.label),
                onAdd: (c3, day, reload) async {
                  if (await push<bool>(c3, PeriodFormScreen(classSection: cs, initialDay: day)) == true) reload();
                },
                onEdit: (c3, period, reload) async {
                  if (await push<bool>(c3, PeriodFormScreen(classSection: cs, entry: period)) == true) reload();
                },
              )),
        ));

/// Principal + administration: how the school is set up (same pages as the website).
List<Feature> _schoolSetup() => [
      Feature('classes', trKey('Classes & sections'), (_) => const ClassesScreen()),
      Feature('subjects', trKey('Subjects'), (_) => const SubjectsScreen()),
      Feature('settings', trKey('School settings'), (_) => const SchoolSettingsScreen()),
    ];

/// Principal + administration: compile and publish a class's term results.
Feature _resultsFeature() => Feature(
    'results',
    trKey('Compile results'),
    (c) => ClassPickerScreen(
          title: c.tr('Compile results'),
          path: ApiConstants.adminClasses,
          schoolTree: true,
          onPick: (c2, cs) => push(c2, ResultsPublishScreen(classSection: cs)),
        ));

/// Phase 2 (P2-B): library + canteen tiles (free for every school).
Feature _libraryFeature({bool reader = true}) =>
    Feature('library', trKey('Library'), (_) => LibraryScreen(reader: reader));
Feature _canteenCounter() =>
    Feature('canteen', trKey('Canteen'), (_) => const CanteenCounterScreen());

/// Phase 2 (P2-A): online classes (premium) + parent-teacher meetings (free).
Feature _liveClasses({bool manage = false}) => Feature('live-classes', trKey('Online classes'), (_) => LiveClassesScreen(manage: manage));
Feature _staffPtm() =>
    Feature('ptm', trKey('Parent meetings'), (_) => const StaffPtmScreen());

/// Phase 2 (P2-C): school van tracking + alumni network (free for every school).
Feature _fleetFeature() =>
    Feature('transport', trKey('School vans'), (_) => const FleetScreen());

/// The office's side of the cash office (principal, administration): the day book, drawers to
/// confirm, take-back requests and the cashier accounts.
Feature _cashOffice() => Feature('cash-office', trKey('Cash office'), (_) => const CashOfficeScreen());
Feature _alumniReview() =>
    Feature('alumni', trKey('Alumni network'), (_) => const AlumniReviewScreen());

///
/// A teacher sees the Canteen tile only when the office made them a canteen manager
/// ([canteenManager]); for every other teacher it would open a page with nothing to do.
List<Feature> featuresFor(AppUser user, {Json? child, Set<String>? permissions, bool canteenManager = false}) {
  switch (user.role) {
    case UserRole.student:
      return [
        Feature('timetable', trKey('Timetable'), (_) => const TimetableScreen(path: ApiConstants.studentTimetable)),
        Feature('homework', trKey('Homework'), (_) => const StudentHomeworkScreen(path: ApiConstants.studentHomework)),
        Feature('qa', trKey('Ask teacher'), (_) => const StudentQaScreen()),
        Feature('attendance', trKey('Attendance'), (_) => const AttendanceViewScreen(path: ApiConstants.studentAttendance)),
        Feature('results', trKey('Results'), (_) => const ResultsScreen(resultsPath: ApiConstants.studentResults, marksPath: ApiConstants.studentMarks)),
        Feature('reports', trKey('Progress reports'), (_) => const MyReportsScreen()),
        Feature('notices', trKey('Noticeboard'), (_) => const NoticeboardScreen()),
        Feature('fees', trKey('Fees'), (_) => const FeesScreen(path: ApiConstants.studentFees)),
        _libraryFeature(),
        Feature('canteen', trKey('Canteen'), (_) => CanteenFamilyScreen(studentId: user.id, isStudent: true)),
        _liveClasses(),
        Feature('transport', trKey('School van'), (_) => const FamilyVanScreen()),
        Feature('alumni', trKey('Alumni & careers'), (_) => const StudentAlumniScreen()),
      ];

    case UserRole.parent:
      final id = jId(child);
      final name = jName(child);
      Widget Function(BuildContext) need(Widget Function() make) => (c) => id.isEmpty ? _needsChild(c) : make();
      return [
        Feature('attendance', trKey('Attendance'), need(() => AttendanceViewScreen(path: ApiConstants.parentChildAttendance(id)))),
        Feature('homework', trKey('Homework'), need(() => StudentHomeworkScreen(path: ApiConstants.parentChildHomework(id), canSubmit: false))),
        Feature('results', trKey('Results'), need(() => ResultsScreen(resultsPath: ApiConstants.parentChildResults(id), marksPath: ApiConstants.parentChildMarks(id)))),
        Feature('fees', trKey('Fees'), need(() => FeesScreen(path: ApiConstants.parentChildFees(id)))),
        Feature('reports', trKey('Reports'), need(() => ChildReportsScreen(studentId: id, childName: name))),
        Feature('message-teacher', trKey('Message teacher'), (c) => ContactPickerScreen(role: RoleNames.teacher, title: c.tr('Message teacher'))),
        Feature('notices', trKey('Noticeboard'), (_) => NoticeboardScreen(studentId: id.isEmpty ? null : id)),
        Feature('timetable', trKey('Timetable'), need(() => TimetableScreen(path: ApiConstants.parentChildTimetable(id)))),
        Feature('class-qa', trKey('Class Q&A'), need(() => ChildClassQaScreen(studentId: id))),
        Feature('ai-helper', trKey('AI study helper'), need(() => ParentAiScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
        Feature('library', trKey('Library'), need(() => ChildLibraryScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
        Feature('canteen', trKey('Canteen'), need(() => CanteenFamilyScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
        Feature('ptm', trKey('Meet the teacher'), need(() => ParentPtmScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
        Feature('live-classes', trKey('Online classes'), need(() => LiveClassesScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
        Feature('transport', trKey('School van'), need(() => FamilyVanScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
      ];

    case UserRole.teacher:
      return [
        Feature(
            'attendance',
            trKey('Mark attendance'),
            (_) => const AttendanceClassPicker()),
        Feature('homework', trKey('Homework'), (_) => const TeacherHomeworkScreen()),
        Feature('qa', trKey('Student questions'), (_) => const TeacherQaScreen()),
        Feature('reports', trKey('Report requests'), (_) => const TeacherReportsScreen()),
        Feature('notify', trKey('Send notification'), (_) => const ComposeNotificationScreen()),
        Feature(
            'students',
            trKey('My students'),
            (c) => ClassPickerScreen(
                  title: c.tr('My students'),
                  onPick: (c2, cs) => push(c2, ClassStudentsScreen(classSection: cs)),
                )),
        Feature(
            'marks',
            trKey('Enter marks'),
            (c) => ClassPickerScreen(
                  title: c.tr('Enter marks'),
                  onPick: (c2, cs) => push(c2, MarksEntryScreen(classSection: cs)),
                )),
        Feature('timetable', trKey('Timetable'), (_) => const TimetableScreen(path: ApiConstants.teacherTimetable, showTeacher: false)),
        Feature('notices', trKey('Noticeboard'), (_) => const NoticeboardScreen()),
        _libraryFeature(),
        if (canteenManager) _canteenCounter(),
        _liveClasses(),
        Feature('ptm', trKey('Parent meetings'), (_) => const TeacherPtmScreen()),
      ];

    case UserRole.principal:
      return [
        Feature('notify', trKey('Send notification'), (_) => const ComposeNotificationScreen()),
        Feature(
            'people',
            trKey('People'),
            // The principal adds teachers, students and office staff here, as on the website.
            (_) => const DirectoryScreen(canCreate: true, canCreateStaff: true, tabs: [
                  (label: 'Teachers', path: ApiConstants.principalTeachers, role: RoleNames.teacher),
                  (label: 'Students', path: ApiConstants.principalStudents, role: RoleNames.student),
                  (label: 'Parents', path: ApiConstants.principalParents, role: RoleNames.parent),
                  (label: 'Office', path: ApiConstants.adminStaff, role: RoleNames.admin),
                ])),
        Feature('notices', trKey('Noticeboard'), (_) => const NoticeboardScreen()),
        Feature('attendance', trKey('School attendance'), (c) => ReportPage(title: c.tr('School attendance'), path: ApiConstants.principalAttendanceReport)),
        Feature('defaulters', trKey('Fee defaulters'), (_) => const FeeDefaultersScreen()),
        Feature('performance', trKey('Academic performance'), (c) => ReportPage(title: c.tr('Academic performance'), path: ApiConstants.principalAcademicReport)),
        Feature('fees', trKey('Fee summary'), (_) => const FeeSummaryScreen()),
        Feature('fee-collection', trKey('Fee collection'), (_) => const FeeRecordsScreen()),
        Feature('fee-structures', trKey('Fee structures'), (_) => const FeeStructuresScreen()),
        Feature('discounts', trKey('Discounts'), (_) => const FeeDiscountsScreen()),
        _schoolTimetable(),
        ..._schoolSetup(),
        Feature('result-scale', trKey('Grading scheme'), (_) => const GradingSchemesScreen()),
        _resultsFeature(),
        Feature('teacher-activity', trKey('Teacher activity'), (c) => ReportPage(title: c.tr('Teacher activity'), path: ApiConstants.principalTeacherActivity)),
        Feature('billing', trKey('Our plan & billing'), (_) => const PlanBillingScreen()),
        _libraryFeature(reader: false),
        _canteenCounter(),
        _liveClasses(manage: true),
        _staffPtm(),
        _fleetFeature(),
        _alumniReview(),
        _cashOffice(),
      ];

    case UserRole.admin:
      return [
        Feature(
            'people',
            trKey('People'),
            (_) => const DirectoryScreen(canCreate: true, tabs: [
                  (label: 'Students', path: ApiConstants.adminStudents, role: RoleNames.student),
                  (label: 'Teachers', path: ApiConstants.adminTeachers, role: RoleNames.teacher),
                  (label: 'Parents', path: ApiConstants.adminParents, role: RoleNames.parent),
                  (label: 'Office', path: ApiConstants.adminStaff, role: RoleNames.admin),
                ])),
        // "New admission": short enough for a tile in Urdu («نیا داخلہ»); the form itself is titled "Add student".
        Feature('new-student', trKey('New admission'), (_) => const CreateStudentScreen()),
        Feature('notify', trKey('Send notification'), (_) => const ComposeNotificationScreen()),
        Feature('fee-collection', trKey('Fee collection'), (_) => const FeeRecordsScreen()),
        Feature('defaulters', trKey('Fee defaulters'), (_) => const FeeDefaultersScreen()),
        Feature('fee-structures', trKey('Fee structures'), (_) => const FeeStructuresScreen()),
        Feature('discounts', trKey('Discounts'), (_) => const FeeDiscountsScreen()),
        Feature('notices', trKey('Noticeboard'), (_) => const NoticeboardScreen()),
        Feature('attendance', trKey('School attendance'), (c) => ReportPage(title: c.tr('School attendance'), path: ApiConstants.adminAttendanceReport)),
        _schoolTimetable(),
        ..._schoolSetup(),
        Feature('performance', trKey('Academic performance'), (c) => ReportPage(title: c.tr('Academic performance'), path: ApiConstants.adminPerformanceReport)),
        Feature('teacher-activity', trKey('Teacher activity'), (c) => ReportPage(title: c.tr('Teacher activity'), path: ApiConstants.adminTeacherActivity)),
        Feature('result-scale', trKey('Grading scheme'), (_) => const GradingSchemesScreen()),
        _resultsFeature(),
        Feature('billing', trKey('Our plan & billing'), (_) => const PlanBillingScreen()),
        _libraryFeature(reader: false),
        _canteenCounter(),
        _liveClasses(manage: true),
        _staffPtm(),
        _fleetFeature(),
        _alumniReview(),
        _cashOffice(),
      ];

    case UserRole.superAdmin:
      final all = [
        Feature('schools', trKey('Schools'), (_) => const SchoolsScreen(),
            permission: 'SCHOOLS_MANAGE'),
        Feature('announcement', trKey('System announcement'), (_) => const SystemAnnouncementScreen(),
            permission: 'ANNOUNCEMENTS_SEND'),
        Feature('ads', trKey('Advertisements'), (_) => const AdsAdminScreen(),
            permission: 'ADS_MANAGE'),
        Feature('analytics', trKey('Platform analytics'), (c) => ReportPage(title: c.tr('Platform analytics'), path: ApiConstants.superAnalytics),
            permission: 'ANALYTICS_VIEW'),
        Feature('plans', trKey('Platform plans'), (_) => const PlansScreen(),
            permission: 'SUBSCRIPTIONS_MANAGE'),
        Feature('student-ai', trKey('Student AI plans'), (_) => const StudentAiPlansScreen(),
            permission: 'SUBSCRIPTIONS_MANAGE'),
        Feature('payments', trKey('Payments received'), (_) => const PaymentsLedgerScreen(),
            permission: 'SUBSCRIPTIONS_MANAGE'),
        Feature('ai-pricing', trKey('AI models & pricing'), (_) => const SuperAiSettingsScreen(),
            permission: 'SUBSCRIPTIONS_MANAGE'),
        // The platform's cash office: plan payments only. The cashier accounts need SUPER_ADMINS_MANAGE.
        Feature('cash-office', trKey('Cash office'),
            (_) => CashOfficeScreen(canManageAccounts: permissions == null || permissions.contains('SUPER_ADMINS_MANAGE')),
            permission: 'SUBSCRIPTIONS_MANAGE'),
        // The website's Platform group, in its order: all users, the team, the audit log.
        Feature('all-users', trKey('All users'), (_) => const AllUsersScreen(),
            permission: 'USERS_DATA_VIEW'),
        // Who else is a super admin and what they may do: the owner, and (as on the website and in
        // the API) a helper who holds SUPER_ADMINS_MANAGE. The server lets such a helper grant only
        // what they hold themselves, and never touch the owner, another manager or their own account.
        Feature('team', trKey('Super admin team'), (_) => const SuperAdminsScreen(),
            permission: 'SUPER_ADMINS_MANAGE'),
        Feature('audit', trKey('Audit log'), (_) => const AuditLogScreen(),
            permission: 'AUDIT_VIEW'),
      ];
      return permissions == null ? all : all.where((f) => permissions.contains(f.permission)).toList();

    // Narrow roles: only their own area.
    case UserRole.driver:
      return [
        Feature('my-van', trKey('My van'), (_) => const DriverTripScreen()),
      ];

    case UserRole.alumni:
      return [
        Feature('alumni-feed', trKey('Events & news'), (_) => const AlumniFeedScreen()),
        Feature('alumni-directory', trKey('Alumni directory'), (_) => const AlumniDirectoryScreen()),
        Feature('alumni-jobs', trKey('Jobs & internships'), (_) => const AlumniJobsScreen(canPost: true)),
        Feature('alumni-mentorship', trKey('Mentorship'), (_) => const MentorInboxScreen()),
        Feature('alumni-profile', trKey('My alumni profile'), (_) => const AlumniProfileScreen()),
      ];

    // The school's cash desk: takes and records money, never changes what is owed.
    case UserRole.cashier:
      return [
        Feature('cash-collect', trKey('Take a fee'), (_) => const TakeFeeScreen()),
        Feature('cash-dues', trKey('Unpaid fees'), (_) => const CashDuesScreen()),
        Feature('cash-receipts', trKey('Receipts'), (_) => const CashReceiptsScreen()),
        Feature('cash-other', trKey('Canteen and library'), (_) => const CashOtherScreen()),
        Feature('cash-drawer', trKey('Cash drawer'), (_) => const CashDrawerScreen()),
      ];

    // Acadivo's own cash desk: plans bought from Acadivo only, never a school's fees.
    case UserRole.superCashier:
      return [
        Feature('plan-receive', trKey('Receive payment'), (_) => const PlanReceiveScreen()),
        Feature('plan-payments', trKey('Plan payments'), (_) => const PlanPaymentsScreen()),
        Feature('plan-schools', trKey("Schools' plans"), (_) => const SchoolPlansScreen()),
        Feature('cash-drawer', trKey('Cash drawer'), (_) => const CashDrawerScreen()),
      ];

    case UserRole.unknown:
      return const [];
  }
}
