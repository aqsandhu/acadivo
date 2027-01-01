// Plan check (31 Dec 2026), app of super admin, principal and administration:
// what the website offers these roles is in the app too, and a brand-new school is led to its first steps.
import 'package:acadivo/constants/shared_contract.dart';
import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/features/shell/needs.dart';
import 'package:acadivo/features/superadmin/audit_labels.dart';
import 'package:acadivo/features/superadmin/oversight_screens.dart';
import 'package:acadivo/features/superadmin/school_detail_screen.dart';
import 'package:acadivo/models/user.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

void main() {
  const owner = AppUser(id: 'sa', uniqueId: 'SA-0001', role: UserRole.superAdmin);

  test('super admin: all users and the audit log are features, each behind its own permission', () {
    final all = featuresFor(owner).map((f) => f.id).toList();
    expect(all, containsAll(['all-users', 'team', 'audit']));
    expect(featuresFor(owner, permissions: {'AUDIT_VIEW'}).map((f) => f.id), ['audit']);
    expect(featuresFor(owner, permissions: {'USERS_DATA_VIEW'}).map((f) => f.id), ['all-users']);
    // Round 2: the team screen follows SUPER_ADMINS_MANAGE like the website (see role_routing_test for why).
    expect(featuresFor(owner, permissions: {'SUPER_ADMINS_MANAGE'}).map((f) => f.id), ['team']);
    expect(featuresFor(owner, permissions: {'ADS_MANAGE'}).map((f) => f.id), ['ads']);
  });

  test('audit rows read as sentences in both languages, never as raw words', () {
    String en(Map<String, dynamic> r) => auditLine(r, urdu: false);
    expect(en({'action': 'UPDATE', 'entityType': 'SchoolSubscription'}), "{who} changed a school's plan");
    expect(auditLine({'action': 'UPDATE', 'entityType': 'SchoolSubscription'}, urdu: true), '{who} نے ادارے کے پلان میں تبدیلی کی');
    expect(en({'action': 'CREATE', 'entityType': 'fee/records/remind', 'newValues': {'method': 'POST'}}), '{who} sent a fee reminder');
    // The cash office: named events and requests.
    expect(en({'action': 'CREATE', 'entityType': 'CashSession', 'newValues': {'event': 'CASH_DRAWER_OPENED'}}), '{who} opened the cash drawer');
    expect(en({'action': 'CREATE', 'entityType': 'PaymentReversal', 'newValues': {'event': 'RECEIPT_REVERSED'}}), '{who} cancelled a receipt');
    expect(en({'action': 'CREATE', 'entityType': 'cash/plans/school-payments', 'newValues': {'method': 'POST'}}), "{who} took a school's plan payment");
    // Something without words yet: the part of the app, or "the system".
    expect(en({'action': 'UPDATE', 'entityType': 'cash/new-thing'}), '{who} made a change in the cash office');
    expect(en({'action': 'UPDATE', 'entityType': 'someNewThing'}), '{who} made a change in the system');
    expect(auditDeedOnly({'action': 'CREATE', 'entityType': 'Class'}, urdu: false), 'Added a class');
    expect(auditDetail({'newValues': {'uniqueId': 'CSH-LHR001-0002', 'name': 'x'}}), 'CSH-LHR001-0002');
  });

  test('all users can be filtered to every kind of account there is', () {
    expect(kRoleWords.keys, unorderedEquals(RoleNames.all));
  });
  test('a brand-new school is led to its first steps; a running school is not', () {
    const empty = {
      'counts': {'classes': 0, 'teachers': 0, 'students': 0},
    };
    expect(needsFor(UserRole.principal, empty).map((n) => n.feature), ['classes', 'people', 'people']);
    expect(needsFor(UserRole.admin, empty).map((n) => n.feature), ['classes', 'people', 'new-student']);
    const running = {
      'counts': {'classes': 3, 'teachers': 6, 'students': 30},
    };
    expect(needsFor(UserRole.principal, running), isEmpty);
    expect(needsFor(UserRole.admin, running), isEmpty);
    // Every step opens a screen the role really has.
    const principal = AppUser(id: 'p', uniqueId: 'PRN-X-1', role: UserRole.principal);
    const admin = AppUser(id: 'a', uniqueId: 'ADM-X-1', role: UserRole.admin);
    for (final (user, role) in [(principal, UserRole.principal), (admin, UserRole.admin)]) {
      final ids = featuresFor(user).map((f) => f.id).toSet();
      expect(ids, containsAll(needsFor(role, empty).map((n) => n.feature).toSet()));
    }
  });

  test('a brand-new platform asks for the first school', () {
    expect(needsFor(UserRole.superAdmin, {'schools': {'total': 0}}).map((n) => n.id), ['first-school']);
    expect(needsFor(UserRole.superAdmin, {'schools': {'total': 4}}), isEmpty);
    expect(needsFor(UserRole.superAdmin, const {}), isEmpty);
  });

  testWidgets('audit log: sentences by day, Urdu too; empty filter offers the way back', (tester) async {
    final now = DateTime.now().toUtc();
    final adapter = FakeAdapter((r) {
      if (r.queryParameters['action'] == 'DELETE') return (200, ok(<Object>[], meta: {'page': 1, 'total': 0, 'totalPages': 1}));
      return (
        200,
        ok([
          {
            'id': 'a1',
            'action': 'UPDATE',
            'entityType': 'SchoolSubscription',
            'severity': 'HIGH',
            'createdAt': now.toIso8601String(),
            'user': {'firstName': 'Abdul', 'lastName': 'Qadir', 'role': 'SUPER_ADMIN'},
            'tenant': {'name': 'Acadivo Platform', 'code': 'SYSTEM'},
          },
          {
            'id': 'a2',
            'action': 'LOGIN',
            'entityType': 'User',
            'newValues': {'event': 'LOGIN_FAILED'},
            'severity': 'LOW',
            'createdAt': now.subtract(const Duration(days: 3)).toIso8601String(),
            'tenant': {'name': 'Noor School', 'code': 'LHR001'},
          },
        ], meta: {'page': 1, 'total': 2, 'totalPages': 1})
      );
    });
    await tester.pumpWidget(testApp(const AuditLogScreen(), adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.text('Today'), findsOneWidget);
    expect(find.textContaining('Abdul Qadir'), findsOneWidget);
    expect(find.textContaining("changed a school's plan"), findsOneWidget);
    expect(find.text('Important'), findsOneWidget);
    expect(find.textContaining('tried to sign in with a wrong password'), findsOneWidget);
    expect(find.textContaining('Noor School'), findsOneWidget);
    expect(tester.takeException(), isNull);

    await tester.tap(find.text('Deleted'));
    await tester.pumpAndSettle();
    expect(find.text('Nothing recorded here'), findsOneWidget);
    await tester.tap(find.text('Show everything'));
    await tester.pumpAndSettle();
    expect(find.text('Today'), findsOneWidget);

    await tester.pumpWidget(testApp(const AuditLogScreen(), adapter: adapter, locale: const Locale('ur'), themeMode: ThemeMode.dark));
    await tester.pumpAndSettle();
    expect(find.textContaining('ادارے کے پلان'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('all users: search goes to the server, a row opens the read-only profile', (tester) async {
    final adapter = FakeAdapter((r) {
      if (r.path.endsWith('/users/u1')) {
        return (
          200,
          ok({
            'id': 'u1',
            'uniqueId': 'STD-LHR001-0001',
            'role': 'STUDENT',
            'firstName': 'Ali',
            'lastName': 'Raza',
            'phone': '+923001234567',
            'isActive': true,
            'createdAt': '2026-12-01T05:00:00.000Z',
            'tenant': {'name': 'Noor School', 'code': 'LHR001', 'city': 'Lahore'},
            'student': {
              'class': {'name': 'Class 5'},
              'section': {'name': 'A'},
              'parentLinks': [
                {
                  'relation': 'FATHER',
                  'parent': {
                    'user': {'id': 'u2', 'uniqueId': 'PRT-LHR001-0001', 'firstName': 'Raza', 'lastName': 'Ahmed'}
                  }
                }
              ],
            },
          })
        );
      }
      final q = '${r.queryParameters['q'] ?? ''}';
      return (
        200,
        ok(q == 'zzz'
            ? <Object>[]
            : [
                {'id': 'u1', 'uniqueId': 'STD-LHR001-0001', 'role': 'STUDENT', 'firstName': 'Ali', 'lastName': 'Raza', 'isActive': false, 'tenant': {'name': 'Noor School'}},
              ], meta: {'page': 1, 'total': q == 'zzz' ? 0 : 1, 'totalPages': 1})
      );
    });
    await tester.pumpWidget(testApp(const AllUsersScreen(), adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.text('1 person on Acadivo'), findsOneWidget);
    expect(find.text('Switched off'), findsOneWidget);

    await tester.tap(find.text('Ali Raza'));
    await tester.pumpAndSettle();
    expect(find.text('About this person'), findsOneWidget);
    expect(find.text('Linked accounts'), findsOneWidget);
    expect(find.text('Raza Ahmed'), findsOneWidget);
    expect(find.text('Has not signed in yet'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pageBack();
    await tester.pumpAndSettle();

    await tester.enterText(find.byKey(const Key('users-search')), 'zzz');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    expect(adapter.requests.any((r) => r.queryParameters['q'] == 'zzz'), isTrue);
    expect(find.text('No one found'), findsOneWidget);
  });

  testWidgets('school details: accounts, usage, and a new account is handed over with its password', (tester) async {
    final adapter = FakeAdapter((r) {
      if (r.method == 'POST' && r.path.endsWith('/accounts')) {
        return (201, ok({'uniqueId': 'ADM-SKT001-0002', 'firstName': 'Sana', 'lastName': 'Mir', 'temporaryPassword': 'Tmp-12345'}));
      }
      return (
        200,
        ok({
          'id': 's1',
          'name': 'App Staff Check School',
          'code': 'SKT001',
          'type': 'SCHOOL',
          'city': 'Sialkot',
          'province': 'Punjab',
          'address': '12 Kashmir Road',
          'phone': '0523251001',
          'email': 'office@example.com',
          'status': 'ACTIVE',
          'subscriptionPlan': 'FREE',
          'createdAt': '2026-12-31T12:00:00.000Z',
          '_count': {'students': 0, 'teachers': 0, 'classes': 0},
          'accounts': [
            {'id': 'p1', 'uniqueId': 'PRN-SKT001-0001', 'role': 'PRINCIPAL', 'firstName': 'Rabia', 'lastName': 'Chaudhry', 'isActive': true, 'lastLoginAt': null},
          ],
          'limits': {
            'limits': {'students': 100000, 'teachers': 10000, 'storageMb': 5120, 'smsPerMonth': 0},
            'usage': {'students': 0, 'teachers': 0, 'storageMb': 0, 'smsThisMonth': 0},
          },
          'activeUsers30d': 1,
        })
      );
    });
    tester.view.physicalSize = const Size(500, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(testApp(const SchoolDetailScreen(schoolId: 's1', name: 'App Staff Check School'), adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.text('Rabia Chaudhry'), findsOneWidget);
    expect(find.text('Not signed in yet'), findsOneWidget);
    expect(find.text('0 of 100,000'), findsOneWidget);

    await tester.tap(find.byKey(const Key('school-add-account')));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField, 'First name'), 'Sana');
    await tester.enterText(find.widgetWithText(TextFormField, 'Last name'), 'Mir');
    await tester.enterText(find.widgetWithText(TextFormField, 'Email'), 'sana@example.com');
    await tester.enterText(find.widgetWithText(TextFormField, 'Mobile number'), '03001234567');
    await tester.tap(find.text('Create account'));
    await tester.pumpAndSettle();
    final sent = adapter.requests.lastWhere((r) => r.method == 'POST');
    expect(sent.path, endsWith('/super-admin/schools/s1/accounts'));
    expect((sent.data as Map)['role'], 'ADMIN');
    expect(find.text('ADM-SKT001-0002'), findsOneWidget);
    expect(find.text('Tmp-12345'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
