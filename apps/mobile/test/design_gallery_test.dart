// Design review pictures of the shared look (sky, home screens, sign-in, shared
// widgets) rendered with the real fonts, without a phone:
//   ACADIVO_SCREENSHOTS=/some/folder flutter test test/design_gallery_test.dart
// Optional: ACADIVO_FIXTURES=<folder with teacher.json, student.json … (API dashboard answers)>.
// Skipped unless ACADIVO_SCREENSHOTS is set.
@Tags(['screenshots'])
library;

import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/theme.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/auth/login_screen.dart';
import 'package:acadivo/features/auth/password_otp_screen.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:acadivo/features/shell/shell_tab.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

final _out = Platform.environment['ACADIVO_SCREENSHOTS'] ?? '';
final _fx = Platform.environment['ACADIVO_FIXTURES'] ?? '';
final _only = Platform.environment['ACADIVO_ONLY'] ?? '';
final _shot = GlobalKey();

/// Small-phone check: ACADIVO_WIDTH=320 and/or ACADIVO_TEXT_SCALE=1.3 render the same pictures
/// narrower / with larger text; any overflow then fails the test.
final _width = double.tryParse(Platform.environment['ACADIVO_WIDTH'] ?? '');
final _scale = double.tryParse(Platform.environment['ACADIVO_TEXT_SCALE'] ?? '');
void _smallPhone(WidgetTester tester, Size size) {
  tester.view.physicalSize = Size(_width ?? size.width, size.height) * 2;
  if (_scale != null) {
    tester.platformDispatcher.textScaleFactorTestValue = _scale!;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  }
}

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

class _SignedIn extends ConsumerStatefulWidget {
  const _SignedIn({required this.child, this.tab = 0});
  final Widget child;
  final int tab;
  @override
  ConsumerState<_SignedIn> createState() => _SignedInState();
}

class _SignedInState extends ConsumerState<_SignedIn> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() async {
      await ref.read(authProvider.notifier).login('X', 'Secret123');
      ref.read(shellTabProvider.notifier).state = widget.tab;
    });
  }

  @override
  Widget build(BuildContext context) {
    ref.watch(shellTabProvider);
    return ref.watch(authProvider).isSignedIn ? widget.child : const SizedBox.shrink();
  }
}

const _roles = {
  'student': ('STUDENT', 'Anaya', 'Iqbal', 'STD-LHR001-0001', ApiConstants.studentDashboard),
  'parent': ('PARENT', 'Khalid', 'Iqbal', 'PRT-LHR001-0001', ApiConstants.parentDashboard),
  'teacher': ('TEACHER', 'Sadia', 'Malik', 'TCH-LHR001-0001', ApiConstants.teacherDashboard),
  'principal': ('PRINCIPAL', 'Dr. Farooq', 'Ahmad', 'PRN-LHR001-0001', ApiConstants.principalDashboard),
  'admin': ('ADMIN', 'Rizwan', 'Akhtar', 'ADM-LHR001-0001', ApiConstants.adminDashboard),
  'super': ('SUPER_ADMIN', 'Abdul', 'Qadir', 'SA-0001', ApiConstants.superDashboard),
  'driver': ('DRIVER', 'Muhammad', 'Aslam', 'DRV-LHR001-0001', ''),
  'alumni': ('ALUMNI', 'Hira', 'Malik', 'ALM-LHR001-0031', ''),
};

Object? _fixture(String role) {
  final f = File('$_fx/$role.json');
  if (_fx.isEmpty || !f.existsSync()) return <String, dynamic>{};
  return (jsonDecode(f.readAsStringSync()) as Map)['data'] ?? <String, dynamic>{};
}

void main() {
  final skip = _out.isEmpty;

  setUpAll(() async {
    if (skip) return;
    TestWidgetsFlutterBinding.ensureInitialized();
    await _loadFonts();
    Directory(_out).createSync(recursive: true);
  });

  Future<void> shoot(
    WidgetTester tester,
    String name,
    Widget screen, {
    String? role,
    Locale locale = const Locale('en'),
    bool dark = false,
    int tab = 0,
    SkyPhase phase = SkyPhase.day,
    Size size = const Size(390, 844),
    Future<void> Function()? act,
  }) async {
    if (_only.isNotEmpty && !RegExp(_only).hasMatch(name)) return;
    debugDisableShadows = false;
    SkyPhase.debugOverride = phase;
    _smallPhone(tester, size);
    tester.view.devicePixelRatio = 2;
    tester.view.padding = const FakeViewPadding(top: 2 * 44);
    addTearDown(tester.view.reset);
    addTearDown(() => SkyPhase.debugOverride = null);
    final r = _roles[role ?? 'student']!;
    final adapter = FakeAdapter((RequestOptions q) {
      if (q.path == ApiConstants.login) {
        return (200, ok({
          'user': {
            'id': 'u-1', 'uniqueId': r.$4, 'role': r.$1, 'tenantId': 't-1', 'firstName': r.$2, 'lastName': r.$3,
            'tenant': {'name': 'Allama Iqbal Public School'},
          },
          'tokens': {'accessToken': 'a', 'refreshToken': 'r'},
        }));
      }
      if (q.path == ApiConstants.notificationsUnread) return (200, ok({'count': 4}));
      if (q.path == ApiConstants.messagesUnread) return (200, ok({'messages': 1, 'conversations': 1}));
      if (q.path == r.$5) return (200, ok(_fixture(role ?? 'student')));
      return (200, ok(<String, dynamic>{}));
    });
    await tester.pumpWidget(RepaintBoundary(
      key: _shot,
      child: testApp(
        role == null ? screen : _SignedIn(tab: tab, child: screen),
        adapter: adapter,
        locale: locale,
        themeMode: dark ? ThemeMode.dark : ThemeMode.light,
      ),
    ));
    await tester.pumpAndSettle();
    if (act != null) {
      await act();
      await tester.pumpAndSettle();
    }
    final boundary = _shot.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    await tester.runAsync(() async {
      final image = await boundary.toImage(pixelRatio: 2);
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      File('$_out/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
    });
    debugDisableShadows = true;
    // Let a request that started while the picture was taken finish, so no timer outlives the test.
    await tester.pump(const Duration(milliseconds: 50));
    await tester.pumpAndSettle();
  }

  for (final phase in SkyPhase.values) {
    testWidgets('sky ${phase.name}', (t) async {
      await shoot(t, 'sky-${phase.name}', const Scaffold(body: Column(children: [SizedBox(height: 240, child: SchoolSky(ground: 20)), Spacer()])),
          phase: phase, size: const Size(390, 260));
      await shoot(t, 'sky-${phase.name}-ur', const Scaffold(body: Column(children: [SizedBox(height: 240, child: SchoolSky(ground: 20)), Spacer()])),
          phase: phase, size: const Size(390, 260), locale: const Locale('ur'));
    }, skip: skip);
  }

  for (final (lang, dark, phase) in [('en', false, SkyPhase.day), ('ur', false, SkyPhase.dawn), ('en', true, SkyPhase.night), ('ur', true, SkyPhase.dusk)]) {
    final tag = '$lang-${dark ? 'dark' : 'light'}';
    testWidgets('login $tag', (t) => shoot(t, 'login-$tag', const LoginScreen(), locale: Locale(lang), dark: dark, phase: phase), skip: skip);
    testWidgets('otp $tag',
        (t) => shoot(t, 'otp-$tag', const PasswordOtpScreen(mode: OtpMode.firstLogin), locale: Locale(lang), dark: dark, phase: phase),
        skip: skip);
    for (final role in _roles.keys) {
      testWidgets('home $role $tag', (t) async {
        await shoot(t, 'home-$role-$tag', const HomeShell(), role: role, locale: Locale(lang), dark: dark, phase: phase, size: const Size(390, 1900));
      }, skip: skip);
      testWidgets('home $role $tag (phone)', (t) async {
        await shoot(t, 'phone-$role-$tag', const HomeShell(), role: role, locale: Locale(lang), dark: dark, phase: phase);
      }, skip: skip);
    }
    testWidgets('more $tag', (t) async {
      await shoot(t, 'more-teacher-$tag', const HomeShell(), role: 'teacher', tab: ShellTab.more, locale: Locale(lang), dark: dark, size: const Size(390, 1700));
    }, skip: skip);
    // Its own test: a second sign-in inside one test keeps the first test's session and paints nothing.
    testWidgets('more principal $tag', (t) async {
      await shoot(t, 'more-principal-$tag', const HomeShell(), role: 'principal', tab: ShellTab.more, locale: Locale(lang), dark: dark, size: const Size(390, 2600));
    }, skip: skip);
    testWidgets('widgets $tag', (t) async {
      await shoot(
        t,
        'widgets-$tag',
        Scaffold(
          appBar: AppBar(title: const Text('Shared widgets')),
          body: ListView(padding: kPagePadding, children: [
            Wrap(spacing: 8, runSpacing: 8, children: [for (final a in Area.values) SpotIllustration(a, size: 108)]),
            const SizedBox(height: 12),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final a in Area.values) AreaIcon(a, featureStyleFor(a), size: 48),
              for (final a in Area.values) AreaIcon.soft(a, featureStyleFor(a)),
            ]),
            const SizedBox(height: 12),
            const NeedsYouCard(items: []),
            const SizedBox(height: 12),
            const Wrap(spacing: 8, runSpacing: 8, children: [
              StatusChip('PRESENT'), StatusChip('LATE'), StatusChip('ABSENT'), StatusChip('DRAFT'), StatusChip('Live', tone: Tone.info),
              ProgressRing(percent: 92), ProgressRing(percent: 61), ProgressRing(percent: 30),
            ]),
            const SizedBox(height: 12),
            const TextField(decoration: InputDecoration(labelText: 'Homework title', hintText: 'Chapter 5 questions')),
            const SizedBox(height: 12),
            TextFormField(initialValue: 'باب 5 کے سوالات Chapter 5', decoration: const InputDecoration(labelText: 'ہوم ورک کا عنوان', helperText: 'مختصر عنوان لکھیں')),
            const SizedBox(height: 12),
            TextFormField(initialValue: 'Chapter 5', decoration: const InputDecoration(labelText: 'Homework title', errorText: 'Enter a title')),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(child: FilledButton(onPressed: () {}, child: const Text('Save attendance'))),
              const SizedBox(width: 10),
              Expanded(child: OutlinedButton(onPressed: () {}, child: const Text('Cancel'))),
            ]),
            const SizedBox(height: 12),
            Wrap(spacing: 8, children: [
              ChoiceChip(label: const Text('Tomorrow'), selected: true, onSelected: (_) {}),
              ChoiceChip(label: const Text('3 days'), selected: false, onSelected: (_) {}),
              FilterChip(label: const Text('Unpaid'), selected: false, onSelected: (_) {}),
              Switch(value: true, onChanged: (_) {}),
              Switch(value: false, onChanged: (_) {}),
            ]),
            const SizedBox(height: 12),
            SuccessSheet(title: 'Attendance saved', message: '28 present · 2 absent', nextLabel: 'Mark another class', onNext: () {}, onDone: () {}),
            const SizedBox(height: 300, child: FriendlyEmpty(area: Area.violet, title: 'No reports yet', message: 'Reports you ask for will appear here.', actionLabel: 'Request a report', onAction: _noop)),
            const SizedBox(height: 260, child: SkeletonList(rows: 3)),
          ]),
        ),
        locale: Locale(lang),
        dark: dark,
        size: const Size(390, 2100),
      );
    }, skip: skip);
  }
}

void _noop() {}

IconData featureStyleFor(Area a) => kFeatureStyles.values.firstWhere((s) => s.area == a).icon;
