// The rules of the "School day" look that must not drift: one colour and icon
// per area, the "what needs you now" list, the sky phases, and the shared widgets.
import 'package:acadivo/core/theme.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/features/shell/needs.dart';
import 'package:acadivo/models/user.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

AppUser _user(String role) => AppUser.fromJson(userJson(role));

void main() {
  group('area map', () {
    final roles = ['STUDENT', 'PARENT', 'TEACHER', 'PRINCIPAL', 'ADMIN', 'SUPER_ADMIN', 'DRIVER', 'ALUMNI', 'CASHIER', 'SUPER_CASHIER'];

    test('every feature of every role has its own entry in the map (no fallback colour)', () {
      for (final r in roles) {
        for (final f in featuresFor(_user(r), child: const {'id': 'c1', 'firstName': 'Anaya'})) {
          expect(kFeatureStyles.containsKey(f.id), isTrue, reason: '$r: "${f.id}" is missing in kFeatureStyles');
          expect(f.area, kFeatureStyles[f.id]!.area);
          expect(f.icon, kFeatureStyles[f.id]!.icon);
        }
      }
    });

    test('the same thing has the same colour for everyone', () {
      expect(featureStyle('attendance').area, Area.leaf);
      expect(featureStyle('homework').area, Area.sky);
      for (final id in ['fees', 'fee-collection', 'defaulters', 'fee-structures', 'discounts', 'billing', 'transport']) {
        expect(featureStyle(id).area, Area.marigold, reason: id);
      }
      for (final id in ['results', 'marks', 'reports', 'result-scale', 'ai-helper']) {
        expect(featureStyle(id).area, Area.violet, reason: id);
      }
      expect(featureStyle('notices').area, Area.rose);
      expect(featureStyle('library').area, Area.clay);
      expect(featureStyle('canteen').area, Area.clay);
      expect(featureStyle('timetable').area, Area.indigo);
      expect(featureStyle('people').area, Area.slate);
      // Noticeboard was orange for a student and red for a teacher: now one id, one colour.
      final student = featuresFor(_user('STUDENT')).firstWhere((f) => f.id == 'notices');
      final teacher = featuresFor(_user('TEACHER')).firstWhere((f) => f.id == 'notices');
      expect(student.area, teacher.area);
      expect(student.icon, teacher.icon);
    });

    test('light and dark themes carry tones for all eleven areas', () {
      for (final theme in [AppTheme.light(const Locale('en')), AppTheme.dark(const Locale('ur'))]) {
        final colors = theme.extension<AreaColors>()!;
        for (final a in Area.values) {
          final t = colors.of(a);
          expect(t.solid.a, 1.0);
          expect(t.soft.a, lessThan(0.2));
        }
      }
      expect(AreaColors.light.of(Area.leaf).solid, const Color(0xFF27864A));
      expect(AreaColors.dark.of(Area.leaf).on, const Color(0xFF0C1D19));
    });

    test('management roles get grouped tiles, classroom roles their six daily jobs first', () {
      final principal = homeSections(UserRole.principal, featuresFor(_user('PRINCIPAL')));
      expect(principal.map((s) => s.title), ['Daily work', 'Money', 'Academics', 'Services', 'School']);
      expect(principal.first.primary, isTrue);
      expect(principal.first.features.map((f) => f.id), containsAll(['notify', 'people', 'attendance', 'notices']));
      expect(principal[1].features.every((f) => f.area == Area.marigold), isTrue);
      // Nothing is lost by grouping.
      expect(principal.expand((s) => s.features).length, featuresFor(_user('PRINCIPAL')).length);

      final teacher = homeSections(UserRole.teacher, featuresFor(_user('TEACHER')));
      expect(teacher.first.features.map((f) => f.id), ['attendance', 'homework', 'qa', 'marks', 'notify', 'timetable']);
      expect(teacher.expand((s) => s.features).length, featuresFor(_user('TEACHER')).length);

      final alumni = homeSections(UserRole.alumni, featuresFor(_user('ALUMNI')));
      expect(alumni, hasLength(1));
    });
  });

  group('what needs you now', () {
    test('teacher: unmarked classes, questions, homework to check, report requests', () {
      final needs = needsFor(UserRole.teacher, {
        'today': {
          'classes': [
            {'classId': 'c1', 'sectionId': 'a', 'attendanceMarked': false},
            {'classId': 'c1', 'sectionId': 'a', 'attendanceMarked': false}, // same class, second period
            {'classId': 'c2', 'sectionId': 'b', 'attendanceMarked': true},
            {'classId': 'c3', 'sectionId': 'a', 'attendanceMarked': false},
          ],
        },
        'stats': {'pendingQuestions': 1, 'homeworkToGrade': 7, 'pendingReportRequests': 0},
      });
      expect(needs.map((n) => n.id), ['attendance-unmarked', 'questions', 'homework-check']);
      expect(needs[0].args['n'], 2);
      expect(needs[0].area, Area.leaf);
      expect(needs[0].action, 'Mark');
      expect(needs[1].text, '1 question is waiting for your answer');
      expect(needs[2].text, contains('{n}'));
    });

    test('nothing waiting gives an empty list', () {
      expect(needsFor(UserRole.teacher, {'today': {'classes': <Object>[]}, 'stats': {'pendingQuestions': 0}}), isEmpty);
      expect(needsFor(UserRole.student, {'homework': {'pending': 0, 'overdue': 0}, 'fees': {'outstanding': 0}}), isEmpty);
      expect(needsFor(UserRole.parent, const {}), isEmpty);
      expect(needsFor(UserRole.driver, const {}), isEmpty);
    });

    test('student: late homework first, then homework to do, then the fee', () {
      final needs = needsFor(UserRole.student, {
        'homework': {'pending': 2, 'overdue': 1},
        'fees': {'outstanding': 4500},
      });
      expect(needs.map((n) => n.id), ['homework-late', 'homework-todo', 'fee-due']);
      expect(plainText('${needs.last.args['amount']}'), 'Rs 4,500');
      expect(needs.last.area, Area.marigold);
    });

    test('parent: about the chosen child', () {
      final child = {
        'id': 's1', 'firstName': 'Anaya',
        'stats': {
          'attendance': {'today': {'status': 'ABSENT'}},
          'homework': {'pending': 1, 'overdue': 1},
          'fees': {'outstanding': 4500, 'overdueCount': 1},
        },
      };
      final needs = needsFor(UserRole.parent, const {}, child: child, readyReports: 1);
      expect(needs.map((n) => n.id), ['child-absent', 'child-homework', 'fee-due', 'report-ready']);
      expect(needs[0].args['name'], 'Anaya');
      expect(needs[2].text, 'Fee of {amount} is overdue');
    });

    test('money is marigold for everyone: the cashiers\' desks and the office\'s cash office', () {
      for (final id in ['cash-collect', 'cash-dues', 'cash-receipts', 'cash-drawer', 'cash-office', 'plan-receive', 'plan-payments', 'plan-schools']) {
        expect(featureStyle(id).area, Area.marigold, reason: id);
      }
      expect(featureStyle('cash-other').area, Area.clay); // canteen and library keep their own colour
      expect(featureStyle('cash-office').group, FeatureGroup.money);
      expect(areaForNotificationType('CASH_SESSION'), Area.marigold);
    });

    test('a cashier\'s home: five (or four) solid tiles in one block', () {
      for (final (role, n) in [('CASHIER', 5), ('SUPER_CASHIER', 4)]) {
        final sections = homeSections(UserRole.fromApi(role), featuresFor(_user(role)));
        expect(sections, hasLength(1), reason: role);
        expect(sections.single.primary, isTrue);
        expect(sections.single.features, hasLength(n));
      }
    });

    test('cashiers: what else waits besides the drawer', () {
      expect(needsFor(UserRole.cashier, const {}), isEmpty);
      expect(needsFor(UserRole.superCashier, {'pendingReversals': 0, 'unconfirmedSessions': 0}), isEmpty);
      final school = needsFor(UserRole.cashier, {'pendingReversals': 2, 'unconfirmedSessions': 1, 'expiring': {'schools': 9}});
      expect(school.map((n) => n.id), ['drawer-unconfirmed', 'reversals-waiting']);
      expect(school.map((n) => n.feature), ['cash-drawer', 'cash-receipts']);
      expect(school.last.args['n'], 2);
      final platform = needsFor(UserRole.superCashier, {'pendingReversals': 1, 'unconfirmedSessions': 0, 'expiring': {'schools': 4}});
      expect(platform.map((n) => n.feature), ['plan-schools', 'plan-payments']);
      // Every row opens a feature that role really has.
      for (final (role, list) in [('CASHIER', school), ('SUPER_CASHIER', platform)]) {
        final has = featuresFor(_user(role)).map((f) => f.id).toSet();
        expect(list.every((n) => has.contains(n.feature)), isTrue, reason: role);
      }
    });

    test('principal, administration and super admin', () {
      expect(
          needsFor(UserRole.principal, {
            'attendanceToday': {'notMarked': 26},
            'fees': {'defaulters': 12},
            'teachers': {'inactive7d': 0},
          }).map((n) => n.feature),
          ['attendance', 'defaulters']);
      expect(
          needsFor(UserRole.admin, {
            'today': {'sectionsNotMarked': 5},
            'fees': {'pendingAmount': 47500},
            'accounts': {'awaitingPasswordSetup': 2},
          }).map((n) => n.feature),
          ['attendance', 'fee-collection', 'people']);
      expect(needsFor(UserRole.superAdmin, {'schools': {'pending': 1}, 'subscriptionsExpiringIn30Days': 3}).map((n) => n.id),
          ['schools-pending', 'plans-ending']);
    });

    testWidgets('card: rows open their screen; the empty list shows the drawn tick', (tester) async {
      var opened = '';
      final adapter = FakeAdapter((r) => (200, ok(<String, dynamic>{})));
      await tester.pumpWidget(testApp(
        Scaffold(
          body: ListView(children: [
            NeedsYouCard(items: [
              NeedItem(id: 'questions', area: Area.coral, icon: Icons.forum_rounded, text: '2 questions are waiting', action: 'Answer', onTap: () => opened = 'qa'),
            ]),
          ]),
        ),
        adapter: adapter,
      ));
      expect(find.text('What needs you now'), findsOneWidget);
      expect(find.text('Answer'), findsOneWidget);
      await tester.tap(find.byKey(const Key('need-questions')));
      expect(opened, 'qa');

      await tester.pumpWidget(testApp(const Scaffold(body: NeedsYouCard(items: [])), adapter: adapter, locale: const Locale('ur')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('needs-you-done')), findsOneWidget);
      expect(find.byType(DrawnTick), findsOneWidget);
      expect(find.text('سب کام مکمل ہیں'), findsOneWidget);
    });
  });

  group('sky', () {
    test('phase follows the hour', () {
      expect(SkyPhase.forHour(5), SkyPhase.dawn);
      expect(SkyPhase.forHour(7), SkyPhase.dawn);
      expect(SkyPhase.forHour(8), SkyPhase.day);
      expect(SkyPhase.forHour(15), SkyPhase.day);
      expect(SkyPhase.forHour(16), SkyPhase.dusk);
      expect(SkyPhase.forHour(18), SkyPhase.dusk);
      expect(SkyPhase.forHour(19), SkyPhase.night);
      expect(SkyPhase.forHour(2), SkyPhase.night);
    });

    testWidgets('paints every phase in both directions and stays still with reduced motion', (tester) async {
      final adapter = FakeAdapter((r) => (200, ok(<String, dynamic>{})));
      for (final phase in SkyPhase.values) {
        for (final lang in ['en', 'ur']) {
          await tester.pumpWidget(testApp(
            Scaffold(body: SizedBox(height: 220, child: SchoolSky(phase: phase, ground: 20))),
            adapter: adapter,
            locale: Locale(lang),
            builder: (c, child) => MediaQuery(data: MediaQuery.of(c).copyWith(disableAnimations: true), child: child!),
          ));
          await tester.pumpAndSettle(); // would never settle if the kites kept moving
          expect(tester.takeException(), isNull, reason: '${phase.name} $lang');
        }
      }
    });
  });

  group('theme', () {
    test('hand-built scheme: pine on mist, white cards, Lexend + Figtree, Nastaliq fallback', () {
      final light = AppTheme.light(const Locale('en'));
      expect(light.colorScheme.primary, const Color(0xFF106A52));
      expect(light.scaffoldBackgroundColor, const Color(0xFFF4F8F6));
      expect(AppTheme.cardColor(light.colorScheme), Colors.white);
      expect(light.textTheme.titleLarge!.fontFamily, 'Lexend');
      expect(light.textTheme.bodyMedium!.fontFamily, 'Figtree');
      final urdu = AppTheme.dark(const Locale('ur'));
      expect(urdu.textTheme.bodyMedium!.fontFamilyFallback, contains('NotoNastaliqUrdu'));
      expect(urdu.textTheme.bodyMedium!.height, AppTheme.urduLineHeight);
      // Urdu tab-bar labels are at least 12 px.
      final label = urdu.navigationBarTheme.labelTextStyle!.resolve({})!;
      expect(label.fontSize, greaterThanOrEqualTo(12));
      // No text style under 12 px in either language.
      for (final t in [light.textTheme, urdu.textTheme]) {
        for (final s in [t.bodySmall, t.labelSmall, t.labelMedium]) {
          expect(s!.fontSize, greaterThanOrEqualTo(12));
        }
      }
    });
  });

  testWidgets('shared widgets build in Urdu dark: tiles, stats, empty state, success sheet', (tester) async {
    tester.view.physicalSize = const Size(1170, 15000);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    var taps = 0;
    final adapter = FakeAdapter((r) => (200, ok(<String, dynamic>{})));
    await tester.pumpWidget(testApp(
      Scaffold(
        body: ListView(padding: kPagePadding, children: [
          FeatureTileGrid(children: [
            for (final id in ['attendance', 'homework', 'fees', 'notices'])
              FeatureTile(key: Key('t-$id'), label: 'اسکول کی حاضری لگائیں', icon: featureStyle(id).icon, area: featureStyle(id).area, count: 3, onTap: () => taps++),
          ]),
          StatGrid([
            StatTile(label: 'اس مہینے جمع شدہ فیس', value: 'Rs 1,250,000', icon: Icons.account_balance_wallet_rounded, area: Area.marigold, onTap: () => taps++),
            const StatTile(label: 'طلبہ', value: '480', icon: Icons.school_rounded, area: Area.pine),
          ]),
          const RowGroup(children: [
            ListRow(title: 'لائبریری', subtitle: 'کتابیں', area: Area.clay, icon: Icons.local_library_rounded),
            PersonRow(name: 'Anaya Iqbal', subtitle: 'Class 5 - A', uniqueId: 'STD-LHR001-0001', avatar: Avatar(name: 'Anaya Iqbal')),
          ]),
          SuccessSheet(title: 'حاضری محفوظ ہو گئی', message: '28 حاضر', nextLabel: 'اگلی کلاس', onNext: () => taps++, onDone: () {}),
          for (final a in Area.values) SizedBox(height: 260, child: FriendlyEmpty(area: a, title: 'ابھی کچھ نہیں', message: 'یہاں چیزیں نظر آئیں گی۔', actionLabel: 'شروع کریں', onAction: () {})),
          const SizedBox(height: 300, child: SkeletonList(rows: 2)),
          const SkeletonHome(),
          const ProgressRing(percent: 92),
        ]),
      ),
      adapter: adapter,
      locale: const Locale('ur'),
      themeMode: ThemeMode.dark,
    ));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.tap(find.byKey(const Key('t-fees')));
    await tester.tap(find.byKey(const Key('success-next')));
    expect(taps, 2);
    expect(find.byType(SpotIllustration), findsNWidgets(Area.values.length));
  });
}
