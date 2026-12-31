// Design review pictures of the cash office (school cashier, super cashier, the office's side),
// with the real fonts, without a phone:
//   ACADIVO_SCREENSHOTS=/some/folder flutter test test/cash_gallery_test.dart
// Optional: ACADIVO_ONLY=<regex on the picture name>, ACADIVO_VARIANTS=en-light,ur-light,ur-dark,en-dark
// Skipped unless ACADIVO_SCREENSHOTS is set.
@Tags(['screenshots'])
library;

import 'dart:io';
import 'dart:ui' as ui;

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/theme.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'cash_fixtures.dart';
import 'helpers.dart';

final _out = Platform.environment['ACADIVO_SCREENSHOTS'] ?? '';
final _only = Platform.environment['ACADIVO_ONLY'] ?? '';
final _variants = (Platform.environment['ACADIVO_VARIANTS'] ?? 'en-light,ur-light,ur-dark').split(',');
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

const _ids = {
  'CASHIER': ('CSH-LHR001-0001', 'Nadia', 'Hussain'),
  'SUPER_CASHIER': ('SC-0001', 'Imran', 'Qureshi'),
  'PRINCIPAL': ('PRN-LHR001-0001', 'Farooq', 'Ahmad'),
  'ADMIN': ('ADM-LHR001-0001', 'Rashid', 'Mahmood'),
  'SUPER_ADMIN': ('SA-0001', 'Abdul', 'Qadir'),
};

void main() {
  final skip = _out.isEmpty;

  setUpAll(() async {
    if (skip) return;
    TestWidgetsFlutterBinding.ensureInitialized();
    await _loadFonts();
    Directory(_out).createSync(recursive: true);
  });

  for (final shot in cashShots) {
    for (final v in _variants) {
      final name = '${shot.name}-$v';
      testWidgets(name, (tester) async {
        if (_only.isNotEmpty && !RegExp(_only).hasMatch(name)) return;
        final lang = v.split('-').first;
        final dark = v.endsWith('dark');
        debugDisableShadows = false;
        _smallPhone(tester, Size(390, shot.height));
        tester.view.devicePixelRatio = 2;
        tester.view.padding = const FakeViewPadding(top: 2 * 44);
        addTearDown(tester.view.reset);
        final adapter = FakeAdapter((RequestOptions q) {
          if (q.path == ApiConstants.login) {
            return (200, ok({
              'user': {
                'id': 'me', 'uniqueId': _ids[shot.role]!.$1, 'role': shot.role, 'tenantId': 't-1', 'firstName': _ids[shot.role]!.$2, 'lastName': _ids[shot.role]!.$3,
                'tenant': {'name': shot.role.startsWith('SUPER') ? '' : 'Allama Iqbal Public School'},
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
        await tester.pumpWidget(RepaintBoundary(
          key: _shot,
          child: testApp(_SignedIn(child: shot.screen), adapter: adapter, locale: Locale(lang), themeMode: dark ? ThemeMode.dark : ThemeMode.light),
        ));
        for (var i = 0; i < 12; i++) {
          await tester.pump(const Duration(milliseconds: 60));
        }
        await tester.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 5));
        if (shot.act != null) {
          await shot.act!(tester);
          await tester.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 5));
        }
        expect(tester.takeException(), isNull, reason: '$name: nothing may overflow or throw');
        final boundary = _shot.currentContext!.findRenderObject()! as RenderRepaintBoundary;
        await tester.runAsync(() async {
          final image = await boundary.toImage(pixelRatio: 2);
          final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
          File('$_out/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
        });
        debugDisableShadows = true;
      }, skip: skip);
    }
  }
}
