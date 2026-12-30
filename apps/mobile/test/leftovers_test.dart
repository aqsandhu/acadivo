// Small faults found in the 30 December picture round, each pinned here:
//  - words a person wrote in English keep their own direction inside the Urdu app
//    (super admin's ads, alumni mentorship cards): the full stop stays at the end;
//  - "paid" on the subscriptions list is Urdu;
//  - every list under a floating "Add" button can be scrolled clear of the button,
//    also on a phone with a gesture bar;
//  - a long button label wraps on a narrow phone instead of being cut.
import 'dart:io';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/theme.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'admin_fixtures.dart';
import 'b3_fixtures.dart';
import 'c1_fixtures.dart';
import 'helpers.dart';

class _SignedIn extends ConsumerStatefulWidget {
  const _SignedIn({required this.child});
  final Widget child;
  @override
  ConsumerState<_SignedIn> createState() => _SignedInState();
}

class _SignedInState extends ConsumerState<_SignedIn> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(authProvider.notifier).login('X', 'Secret123'));
  }

  @override
  Widget build(BuildContext context) => ref.watch(authProvider).isSignedIn ? widget.child : const SizedBox.shrink();
}

/// The app's real fonts (the test font is far wider than Urdu Nastaliq and would report overflows
/// no phone has).
Future<void> _loadFonts() async {
  final flutterRoot = Platform.environment['FLUTTER_ROOT'] ?? File(Platform.resolvedExecutable).parent.parent.parent.parent.path;
  final dir = '$flutterRoot/bin/cache/artifacts/material_fonts';
  Future<ByteData> read(String p) async => ByteData.view(Uint8List.fromList(await File(p).readAsBytes()).buffer);
  await (FontLoader('MaterialIcons')..addFont(read('$dir/MaterialIcons-Regular.otf'))).load();
  final lexend = FontLoader(AppTheme.headingFont);
  for (final w in [500, 600, 700]) {
    lexend.addFont(rootBundle.load('assets/fonts/Lexend-$w.ttf'));
  }
  await lexend.load();
  final figtree = FontLoader(AppTheme.bodyFont);
  for (final w in [400, 500, 600, 700]) {
    figtree.addFont(rootBundle.load('assets/fonts/Figtree-$w.ttf'));
  }
  await figtree.load();
  await (FontLoader(AppTheme.urduFont)..addFont(rootBundle.load('assets/fonts/NotoNastaliqUrdu.ttf'))).load();
}

final _all = [...adminShots, ...b3Shots, ...c1Shots];
Shot _shot(String name) => _all.firstWhere((s) => s.name == name);

/// The screen of a gallery fixture on a phone, signed in, with the fixture's data.
Future<void> _open(WidgetTester tester, Shot shot, {String lang = 'ur', Size size = const Size(390, 844), double bottomBar = 0}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  tester.view.padding = FakeViewPadding(top: 2 * 44, bottom: 2 * bottomBar);
  tester.view.viewPadding = FakeViewPadding(top: 2 * 44, bottom: 2 * bottomBar);
  addTearDown(tester.view.reset);
  final adapter = FakeAdapter((RequestOptions q) {
    if (q.path == ApiConstants.login) {
      return (200, ok({
        'user': {
          'id': 'me', 'uniqueId': 'PRT-LHR001-0001', 'role': shot.role, 'tenantId': 't-1', 'firstName': 'Khalid', 'lastName': 'Iqbal',
          'tenant': {'name': 'Allama Iqbal Public School'},
        },
        'tokens': {'accessToken': 'a', 'refreshToken': 'r'},
      }));
    }
    final hit = shot.routes[q.path];
    if (hit != null) return (200, hit is Map && hit.containsKey('success') ? hit : ok(hit is Function ? hit(q) : hit));
    for (final e in shot.routes.entries) {
      if (e.key.endsWith('*') && q.path.startsWith(e.key.substring(0, e.key.length - 1))) return (200, ok(e.value));
    }
    return (200, ok(<String, dynamic>{}));
  });
  await tester.pumpWidget(testApp(_SignedIn(child: shot.screen), adapter: adapter, locale: Locale(lang)));
  for (var i = 0; i < 12; i++) {
    await tester.pump(const Duration(milliseconds: 60));
  }
  await tester.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 5));
  if (shot.act != null) {
    await shot.act!(tester);
    await tester.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 5));
  }
}

Text _text(WidgetTester tester, String data) => tester.widget<Text>(find.text(data).first);

void main() {
  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    await _loadFonts();
  });

  group('English words a person wrote, inside the Urdu app', () {
    testWidgets('super admin ads: title, body, advertiser and button keep left-to-right order', (tester) async {
      await _open(tester, _shot('ads'), size: const Size(390, 1000));
      for (final s in ['Winter uniform sale', '20% off on blazers and sweaters at Lahore Uniform House until 15 January.', 'Lahore Uniform House', 'See the offer']) {
        expect(_text(tester, s).textDirection, TextDirection.ltr, reason: s);
      }
      // …and the Urdu ad beside it stays right-to-left.
      expect(_text(tester, 'کتابوں پر رعایت').textDirection, TextDirection.rtl);
      // The block still starts on the reader's side.
      expect(_text(tester, 'Winter uniform sale').textAlign, TextAlign.right);
    });

    testWidgets('mentorship cards: topic and message left-to-right; note and reply sealed after their Urdu label', (tester) async {
      await _open(tester, _shot('alumni-mentor-inbox'), size: const Size(390, 1000));
      expect(_text(tester, 'How to prepare for the ECAT').textDirection, TextDirection.ltr);
      expect(_text(tester, 'I like biology but I am not sure about MBBS.').textDirection, TextDirection.ltr);
      final reply = tester.widget<Text>(find.byKey(const Key('mentor-reply'))).data!;
      expect(reply, endsWith('\u2066Happy to talk. Call me on Sunday afternoon.\u2069'));
      expect(find.textContaining('\u2066Approved by the office.\u2069'), findsOneWidget);
    });

    testWidgets('in English the same cards are plain (nothing forced)', (tester) async {
      await _open(tester, _shot('alumni-mentor-inbox'), lang: 'en', size: const Size(390, 1000));
      expect(_text(tester, 'How to prepare for the ECAT').textDirection, TextDirection.ltr);
      expect(find.textContaining('Approved by the office.'), findsOneWidget);
    });
  });

  testWidgets('subscriptions: "paid" under the amount is Urdu', (tester) async {
    await _open(tester, _shot('plans-subs'));
    expect(find.text('ادا شدہ'), findsWidgets);
    expect(find.text('paid'), findsNothing);
  });

  group('a list under a floating button scrolls clear of it', () {
    for (final name in ['team', 'ads', 'ptm-teacher', 'ptm-staff', 'live-teacher', 'notices', 'alumni-jobs']) {
      for (final lang in ['en', 'ur']) {
        testWidgets('$name ($lang), phone with a gesture bar', (tester) async {
          await _open(tester, _shot(name), lang: lang, size: const Size(390, 640), bottomBar: 34);
          final fab = find.byType(FloatingActionButton);
          expect(fab, findsOneWidget, reason: 'the fixture user can add');
          // To the very end of the list on screen.
          final lists = find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down);
          expect(lists, findsWidgets);
          for (var i = 0; i < 3; i++) {
            final p = tester.state<ScrollableState>(lists.first).position;
            p.jumpTo(p.maxScrollExtent);
            await tester.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 5));
          }
          final cards = find.descendant(of: lists.first, matching: find.byType(AppCard));
          expect(cards, findsWidgets);
          final lastBottom = cards.evaluate().map((e) => tester.getRect(find.byWidget(e.widget)).bottom).reduce((a, b) => a > b ? a : b);
          final top = tester.getRect(fab).top;
          expect(lastBottom, lessThanOrEqualTo(top), reason: 'last card ends at $lastBottom, the button starts at $top');
        });
      }
    }
  });

  testWidgets('fabClearance grows with the phone\'s bottom bar', (tester) async {
    late double plain, withBar;
    await tester.pumpWidget(MediaQuery(data: const MediaQueryData(), child: Builder(builder: (c) {
      plain = fabClearance(c);
      return const SizedBox();
    })));
    await tester.pumpWidget(MediaQuery(data: const MediaQueryData(viewPadding: EdgeInsets.only(bottom: 34)), child: Builder(builder: (c) {
      withBar = fabClearance(c);
      return const SizedBox();
    })));
    expect(plain, 96);
    expect(withBar, 130);
  });

  testWidgets('a long button label wraps on a 320 px phone with large text instead of being cut', (tester) async {
    tester.view.physicalSize = const Size(320, 640) * 2;
    tester.view.devicePixelRatio = 2;
    tester.platformDispatcher.textScaleFactorTestValue = 1.3;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: Padding(
          padding: const EdgeInsets.all(24),
          child: SizedBox(width: double.infinity, child: BusyButton(label: 'Send code to my phone', icon: Icons.sms_outlined, onPressed: () {})),
        ),
      ),
    ));
    final label = tester.renderObject<RenderParagraph>(find.text('Send code to my phone'));
    expect(label.didExceedMaxLines, isFalse);
    expect(tester.takeException(), isNull);
  });
}
