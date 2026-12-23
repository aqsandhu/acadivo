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
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/user.dart';
import '../ai/billing_screens.dart';
import '../alumni/alumni_screens.dart';
import '../transport/transport_screens.dart';
import '../canteen/canteen_screens.dart';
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
import '../superadmin/plans_screens.dart';
import '../superadmin/super_screens.dart';
import '../superadmin/team_screens.dart';
import '../timetable/timetable_editor.dart';
import '../timetable/timetable_screen.dart';

class Feature {
  const Feature(this.id, this.title, this.icon, this.color, this.builder, {this.permission});
  final String id;

  /// English title (translated with `context.tr` when shown).
  final String title;
  final IconData icon;
  final Color color;
  final WidgetBuilder builder;

  /// Super-admin permission needed to see this feature.
  final String? permission;

  void open(BuildContext context) => push(context, builder(context));
}

const _violet = Color(0xFF7A5AF8);
const _sky = Color(0xFF0BA5EC);
const _pink = Color(0xFFEE46BC);
const _orange = Color(0xFFF79009);

Widget _needsChild(BuildContext context) => Scaffold(
      appBar: AppBar(),
      body: EmptyState(
        message: context.tr('No child is linked to your account yet. Please contact the school office.'),
        icon: Icons.family_restroom_rounded,
      ),
    );

/// Features for [user]. For a parent, [child] is the selected child
/// (`{id, firstName, lastName}`); for a super admin, [permissions] are the
/// sub-permissions they hold (`null` = owner / everything).
/// Marks a super-admin feature only the platform owner sees.
const ownerOnly = 'OWNER_ONLY';

/// Principal + administration: pick a class, see its week, tap to add or change a period.
/// The server refuses clashes; the editor shows why.
Feature _schoolTimetable() => Feature(
    'timetable',
    trKey('Timetable'),
    Icons.calendar_month_outlined,
    _pink,
    (c) => ClassPickerScreen(
          title: c.tr('Timetable'),
          path: ApiConstants.adminClasses,
          schoolTree: true,
          onPick: (c2, cs) => push(
              c2,
              TimetableScreen(
                path: ApiConstants.timetable,
                query: {'classId': cs.classId, 'sectionId': cs.sectionId, 'limit': 100},
                title: cs.label,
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
      Feature('classes', trKey('Classes & sections'), Icons.class_outlined, _sky, (_) => const ClassesScreen()),
      Feature('subjects', trKey('Subjects'), Icons.menu_book_outlined, _violet, (_) => const SubjectsScreen()),
      Feature('settings', trKey('School settings'), Icons.tune_rounded, AppTheme.seed, (_) => const SchoolSettingsScreen()),
    ];

/// Principal + administration: compile and publish a class's term results.
Feature _resultsFeature() => Feature(
    'results',
    trKey('Compile results'),
    Icons.emoji_events_outlined,
    _violet,
    (c) => ClassPickerScreen(
          title: c.tr('Compile results'),
          path: ApiConstants.adminClasses,
          schoolTree: true,
          onPick: (c2, cs) => push(c2, ResultsPublishScreen(classSection: cs)),
        ));

/// Phase 2 (P2-B): library + canteen tiles (free for every school).
Feature _libraryFeature({bool reader = true}) =>
    Feature('library', trKey('Library'), Icons.local_library_outlined, AppTheme.seed, (_) => LibraryScreen(reader: reader));
Feature _canteenCounter() =>
    Feature('canteen', trKey('Canteen'), Icons.restaurant_menu_outlined, _orange, (_) => const CanteenCounterScreen());

/// Phase 2 (P2-A): online classes (premium) + parent-teacher meetings (free).
Feature _liveClasses({bool manage = false}) => Feature('live-classes', trKey('Online classes'), Icons.videocam_outlined, AppTheme.danger,
    (_) => LiveClassesScreen(manage: manage));
Feature _staffPtm() =>
    Feature('ptm', trKey('Parent meetings'), Icons.handshake_outlined, AppTheme.info, (_) => const StaffPtmScreen());

/// Phase 2 (P2-C): school van tracking + alumni network (free for every school).
Feature _fleetFeature() =>
    Feature('transport', trKey('School vans'), Icons.directions_bus_outlined, _sky, (_) => const FleetScreen());
Feature _alumniReview() =>
    Feature('alumni', trKey('Alumni network'), Icons.diversity_3_outlined, _violet, (_) => const AlumniReviewScreen());

List<Feature> featuresFor(AppUser user, {Json? child, Set<String>? permissions}) {
  switch (user.role) {
    case UserRole.student:
      return [
        Feature('timetable', trKey('Timetable'), Icons.calendar_month_outlined, _pink,
            (_) => const TimetableScreen(path: ApiConstants.studentTimetable)),
        Feature('homework', trKey('Homework'), Icons.menu_book_outlined, _violet,
            (_) => const StudentHomeworkScreen(path: ApiConstants.studentHomework)),
        Feature('qa', trKey('Ask teacher'), Icons.question_answer_outlined, AppTheme.info, (_) => const StudentQaScreen()),
        Feature('attendance', trKey('Attendance'), Icons.event_available_outlined, AppTheme.success,
            (_) => const AttendanceViewScreen(path: ApiConstants.studentAttendance)),
        Feature('results', trKey('Results'), Icons.emoji_events_outlined, _sky,
            (_) => const ResultsScreen(resultsPath: ApiConstants.studentResults, marksPath: ApiConstants.studentMarks)),
        Feature('reports', trKey('Progress reports'), Icons.description_outlined, AppTheme.seed, (_) => const MyReportsScreen()),
        Feature('notices', trKey('Noticeboard'), Icons.campaign_outlined, _orange, (_) => const NoticeboardScreen()),
        Feature('fees', trKey('Fees'), Icons.payments_outlined, AppTheme.warning,
            (_) => const FeesScreen(path: ApiConstants.studentFees)),
        _libraryFeature(),
        Feature('canteen', trKey('Canteen'), Icons.restaurant_menu_outlined, _orange,
            (_) => CanteenFamilyScreen(studentId: user.id, isStudent: true)),
        _liveClasses(),
        Feature('transport', trKey('School van'), Icons.directions_bus_outlined, _sky, (_) => const FamilyVanScreen()),
        Feature('alumni', trKey('Alumni & careers'), Icons.diversity_3_outlined, _violet, (_) => const StudentAlumniScreen()),
      ];

    case UserRole.parent:
      final id = jId(child);
      final name = jName(child);
      Widget Function(BuildContext) need(Widget Function() make) => (c) => id.isEmpty ? _needsChild(c) : make();
      return [
        Feature('attendance', trKey('Attendance'), Icons.event_available_outlined, AppTheme.success,
            need(() => AttendanceViewScreen(path: ApiConstants.parentChildAttendance(id)))),
        Feature('homework', trKey('Homework'), Icons.menu_book_outlined, _violet,
            need(() => StudentHomeworkScreen(path: ApiConstants.parentChildHomework(id), canSubmit: false))),
        Feature('results', trKey('Results'), Icons.emoji_events_outlined, _sky,
            need(() => ResultsScreen(resultsPath: ApiConstants.parentChildResults(id), marksPath: ApiConstants.parentChildMarks(id)))),
        Feature('fees', trKey('Fees'), Icons.payments_outlined, AppTheme.warning,
            need(() => FeesScreen(path: ApiConstants.parentChildFees(id)))),
        Feature('reports', trKey('Reports'), Icons.description_outlined, AppTheme.seed,
            need(() => ChildReportsScreen(studentId: id, childName: name))),
        Feature('message-teacher', trKey('Message teacher'), Icons.chat_outlined, AppTheme.info,
            (c) => ContactPickerScreen(role: RoleNames.teacher, title: c.tr('Message teacher'))),
        Feature('notices', trKey('Noticeboard'), Icons.campaign_outlined, _orange,
            (_) => NoticeboardScreen(studentId: id.isEmpty ? null : id)),
        Feature('timetable', trKey('Timetable'), Icons.calendar_month_outlined, _pink,
            need(() => TimetableScreen(path: ApiConstants.parentChildTimetable(id)))),
        Feature('class-qa', trKey('Class Q&A'), Icons.question_answer_outlined, _sky,
            need(() => ChildClassQaScreen(studentId: id))),
        Feature('ai-helper', trKey('AI study helper'), Icons.auto_awesome_outlined, _violet,
            need(() => ParentAiScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
        Feature('library', trKey('Library'), Icons.local_library_outlined, AppTheme.seed,
            need(() => ChildLibraryScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
        Feature('canteen', trKey('Canteen'), Icons.restaurant_menu_outlined, _orange,
            need(() => CanteenFamilyScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
        Feature('ptm', trKey('Parent meetings'), Icons.handshake_outlined, AppTheme.info,
            need(() => ParentPtmScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
        Feature('live-classes', trKey('Online classes'), Icons.videocam_outlined, AppTheme.danger,
            need(() => LiveClassesScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
        Feature('transport', trKey('School van'), Icons.directions_bus_outlined, _sky,
            need(() => FamilyVanScreen(studentId: id, childName: jStr(child, ['firstName'], name)))),
      ];

    case UserRole.teacher:
      return [
        Feature(
            'attendance',
            trKey('Mark attendance'),
            Icons.fact_check_outlined,
            AppTheme.success,
            (c) => ClassPickerScreen(
                  title: c.tr('Mark attendance'),
                  onPick: (c2, cs) => push(c2, MarkAttendanceScreen(classSection: cs)),
                )),
        Feature('homework', trKey('Homework'), Icons.menu_book_outlined, _violet, (_) => const TeacherHomeworkScreen()),
        Feature('qa', trKey('Student questions'), Icons.question_answer_outlined, AppTheme.info, (_) => const TeacherQaScreen()),
        Feature('reports', trKey('Report requests'), Icons.description_outlined, AppTheme.seed, (_) => const TeacherReportsScreen()),
        Feature('notify', trKey('Send notification'), Icons.notifications_active_outlined, _orange,
            (_) => const ComposeNotificationScreen()),
        Feature(
            'students',
            trKey('My students'),
            Icons.groups_2_outlined,
            _sky,
            (c) => ClassPickerScreen(
                  title: c.tr('My students'),
                  onPick: (c2, cs) => push(c2, ClassStudentsScreen(classSection: cs)),
                )),
        Feature(
            'marks',
            trKey('Enter marks'),
            Icons.grading_outlined,
            AppTheme.warning,
            (c) => ClassPickerScreen(
                  title: c.tr('Enter marks'),
                  onPick: (c2, cs) => push(c2, MarksEntryScreen(classSection: cs)),
                )),
        Feature('timetable', trKey('Timetable'), Icons.calendar_month_outlined, _pink,
            (_) => const TimetableScreen(path: ApiConstants.teacherTimetable, showTeacher: false)),
        Feature('notices', trKey('Noticeboard'), Icons.campaign_outlined, AppTheme.danger, (_) => const NoticeboardScreen()),
        _libraryFeature(),
        _canteenCounter(),
        _liveClasses(),
        Feature('ptm', trKey('Parent meetings'), Icons.handshake_outlined, AppTheme.info, (_) => const TeacherPtmScreen()),
      ];

    case UserRole.principal:
      return [
        Feature('notify', trKey('Send notification'), Icons.notifications_active_outlined, _orange,
            (_) => const ComposeNotificationScreen()),
        Feature(
            'people',
            trKey('People'),
            Icons.groups_2_outlined,
            _sky,
            (_) => const DirectoryScreen(tabs: [
                  (label: 'Teachers', path: ApiConstants.principalTeachers, role: RoleNames.teacher),
                  (label: 'Students', path: ApiConstants.principalStudents, role: RoleNames.student),
                  (label: 'Parents', path: ApiConstants.principalParents, role: RoleNames.parent),
                ])),
        Feature('notices', trKey('Noticeboard'), Icons.campaign_outlined, AppTheme.danger, (_) => const NoticeboardScreen()),
        Feature('attendance', trKey('School attendance'), Icons.fact_check_outlined, AppTheme.success,
            (c) => ReportPage(title: c.tr('School attendance'), path: ApiConstants.principalAttendanceReport)),
        Feature('defaulters', trKey('Fee defaulters'), Icons.money_off_csred_outlined, AppTheme.warning,
            (_) => const FeeDefaultersScreen()),
        Feature('performance', trKey('Academic performance'), Icons.insights_outlined, _violet,
            (c) => ReportPage(title: c.tr('Academic performance'), path: ApiConstants.principalAcademicReport)),
        Feature('fees', trKey('Fee summary'), Icons.payments_outlined, AppTheme.seed, (_) => const FeeSummaryScreen()),
        Feature('fee-collection', trKey('Fee collection'), Icons.point_of_sale_outlined, AppTheme.success,
            (_) => const FeeRecordsScreen()),
        Feature('fee-structures', trKey('Fee structures'), Icons.request_quote_outlined, _sky,
            (_) => const FeeStructuresScreen()),
        Feature('discounts', trKey('Discounts'), Icons.percent_rounded, _orange, (_) => const FeeDiscountsScreen()),
        _schoolTimetable(),
        ..._schoolSetup(),
        Feature('result-scale', trKey('Grading scheme'), Icons.rule_rounded, AppTheme.info, (_) => const GradingSchemesScreen()),
        _resultsFeature(),
        Feature('teacher-activity', trKey('Teacher activity'), Icons.co_present_outlined, _pink,
            (c) => ReportPage(title: c.tr('Teacher activity'), path: ApiConstants.principalTeacherActivity)),
        Feature('billing', trKey('Our plan & billing'), Icons.workspace_premium_outlined, _violet, (_) => const PlanBillingScreen()),
        _libraryFeature(reader: false),
        _canteenCounter(),
        _liveClasses(manage: true),
        _staffPtm(),
        _fleetFeature(),
        _alumniReview(),
      ];

    case UserRole.admin:
      return [
        Feature(
            'people',
            trKey('People'),
            Icons.groups_2_outlined,
            _sky,
            (_) => const DirectoryScreen(canCreate: true, tabs: [
                  (label: 'Students', path: ApiConstants.adminStudents, role: RoleNames.student),
                  (label: 'Teachers', path: ApiConstants.adminTeachers, role: RoleNames.teacher),
                  (label: 'Parents', path: ApiConstants.adminParents, role: RoleNames.parent),
                ])),
        Feature('notify', trKey('Send notification'), Icons.notifications_active_outlined, _orange,
            (_) => const ComposeNotificationScreen()),
        Feature('fee-collection', trKey('Fee collection'), Icons.payments_outlined, AppTheme.seed, (_) => const FeeRecordsScreen()),
        Feature('defaulters', trKey('Fee defaulters'), Icons.money_off_csred_outlined, AppTheme.warning,
            (_) => const FeeDefaultersScreen()),
        Feature('fee-structures', trKey('Fee structures'), Icons.request_quote_outlined, _sky,
            (_) => const FeeStructuresScreen()),
        Feature('discounts', trKey('Discounts'), Icons.percent_rounded, _orange, (_) => const FeeDiscountsScreen()),
        Feature('notices', trKey('Noticeboard'), Icons.campaign_outlined, AppTheme.danger, (_) => const NoticeboardScreen()),
        Feature('attendance', trKey('School attendance'), Icons.fact_check_outlined, AppTheme.success,
            (c) => ReportPage(title: c.tr('School attendance'), path: ApiConstants.adminAttendanceReport)),
        _schoolTimetable(),
        ..._schoolSetup(),
        Feature('performance', trKey('Academic performance'), Icons.insights_outlined, _violet,
            (c) => ReportPage(title: c.tr('Academic performance'), path: ApiConstants.adminPerformanceReport)),
        Feature('teacher-activity', trKey('Teacher activity'), Icons.co_present_outlined, AppTheme.info,
            (c) => ReportPage(title: c.tr('Teacher activity'), path: ApiConstants.adminTeacherActivity)),
        Feature('result-scale', trKey('Grading scheme'), Icons.rule_rounded, AppTheme.seed, (_) => const GradingSchemesScreen()),
        _resultsFeature(),
        Feature('billing', trKey('Our plan & billing'), Icons.workspace_premium_outlined, _violet, (_) => const PlanBillingScreen()),
        _libraryFeature(reader: false),
        _canteenCounter(),
        _liveClasses(manage: true),
        _staffPtm(),
        _fleetFeature(),
        _alumniReview(),
      ];

    case UserRole.superAdmin:
      final all = [
        Feature('schools', trKey('Schools'), Icons.apartment_rounded, _sky, (_) => const SchoolsScreen(),
            permission: 'SCHOOLS_MANAGE'),
        Feature('announcement', trKey('System announcement'), Icons.campaign_outlined, _orange,
            (_) => const SystemAnnouncementScreen(),
            permission: 'ANNOUNCEMENTS_SEND'),
        Feature('ads', trKey('Advertisements'), Icons.local_offer_outlined, _violet, (_) => const AdsAdminScreen(),
            permission: 'ADS_MANAGE'),
        Feature('analytics', trKey('Platform analytics'), Icons.insights_outlined, AppTheme.seed,
            (c) => ReportPage(title: c.tr('Platform analytics'), path: ApiConstants.superAnalytics),
            permission: 'ANALYTICS_VIEW'),
        Feature('plans', trKey('Platform plans'), Icons.workspace_premium_outlined, _pink, (_) => const PlansScreen(),
            permission: 'SUBSCRIPTIONS_MANAGE'),
        Feature('student-ai', trKey('Student AI plans'), Icons.auto_awesome_outlined, _violet, (_) => const StudentAiPlansScreen(),
            permission: 'SUBSCRIPTIONS_MANAGE'),
        Feature('payments', trKey('Payments received'), Icons.receipt_long_outlined, AppTheme.success, (_) => const PaymentsLedgerScreen(),
            permission: 'SUBSCRIPTIONS_MANAGE'),
        Feature('ai-pricing', trKey('AI models & pricing'), Icons.smart_toy_outlined, AppTheme.info, (_) => const SuperAiSettingsScreen(),
            permission: 'SUBSCRIPTIONS_MANAGE'),
        // Owner only (`permissions == null`): who else is a super admin and what they may do.
        Feature('team', trKey('Super admin team'), Icons.admin_panel_settings_outlined, AppTheme.info,
            (_) => const SuperAdminsScreen(),
            permission: ownerOnly),
      ];
      return permissions == null ? all : all.where((f) => permissions.contains(f.permission)).toList();

    // Narrow roles: only their own area.
    case UserRole.driver:
      return [
        Feature('my-van', trKey('My van'), Icons.directions_bus_outlined, _sky, (_) => const DriverTripScreen()),
      ];

    case UserRole.alumni:
      return [
        Feature('alumni-feed', trKey('Events & news'), Icons.event_outlined, _orange, (_) => const AlumniFeedScreen()),
        Feature('alumni-directory', trKey('Alumni directory'), Icons.groups_2_outlined, _sky, (_) => const AlumniDirectoryScreen()),
        Feature('alumni-jobs', trKey('Jobs & internships'), Icons.work_outline_rounded, _violet, (_) => const AlumniJobsScreen(canPost: true)),
        Feature('alumni-mentorship', trKey('Mentorship'), Icons.volunteer_activism_outlined, AppTheme.info, (_) => const MentorInboxScreen()),
        Feature('alumni-profile', trKey('My alumni profile'), Icons.badge_outlined, AppTheme.seed, (_) => const AlumniProfileScreen()),
      ];

    case UserRole.unknown:
      return const [];
  }
}
