// Not a test of anything: walks every role through every screen and writes down what is on it
// (texts, buttons, fields, tabs), the inventory the feature tests are written from.
//
//   flutter test integration_test/discover_test.dart -d flutter-tester --dart-define=E2E_DEVICE=false \
//     --dart-define=API_BASE_URL=http://localhost:5000/api/v1 --dart-define=E2E_ROLES=teacher --dart-define=E2E_OUT=/tmp/screens
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';

const _only = String.fromEnvironment('E2E_ROLES');
const _out = String.fromEnvironment('E2E_OUT', defaultValue: 'build/e2e-screens');

String? _keyOf(Widget w) => w.key is ValueKey<String> ? (w.key! as ValueKey<String>).value : null;

/// One line per thing a person can read or press, in screen order.
List<String> describe(WidgetTester t) {
  final out = <String>[];
  bool wanted(Widget w) =>
      w is RichText || w is IconButton || w is ButtonStyleButton || w is FloatingActionButton || w is TextField || w is Tab || w is ChoiceChip || w is FilterChip || w is ActionChip || w is InputChip ||
      w is Switch || w is Checkbox || w is PopupMenuButton || w is DropdownButton || w is Slider || w is InkWell && _keyOf(w) != null || (_keyOf(w) != null && w is! RichText);
  for (final e in find.byWidgetPredicate(wanted).evaluate()) {
    final w = e.widget;
    final k = _keyOf(w) == null ? '' : ' #${_keyOf(w)}';
    if (w is RichText) {
      final s = w.text.toPlainText().trim().replaceAll('\n', ' ⏎ ');
      if (s.isNotEmpty && s.runes.any((r) => r < 0xE000 || (r > 0xF8FF && r < 0xF0000))) out.add('"$s"');
    } else if (w is IconButton) {
      out.add('<icon-button${w.onPressed == null ? ' off' : ''} tip="${w.tooltip ?? ''}"$k>');
    } else if (w is ButtonStyleButton) {
      out.add('<${w.runtimeType}${w.onPressed == null ? ' off' : ''}$k>');
    } else if (w is FloatingActionButton) {
      out.add('<fab tip="${w.tooltip ?? ''}"$k>');
    } else if (w is TextField) {
      out.add('<input label="${w.decoration?.labelText ?? ''}" hint="${w.decoration?.hintText ?? ''}"$k>');
    } else if (w is Tab) {
      out.add('<tab "${w.text ?? ''}">');
    } else if (w is ChoiceChip) {
      out.add('<choice${w.selected ? ' on' : ''}$k>');
    } else if (w is FilterChip) {
      out.add('<filter${w.selected ? ' on' : ''}$k>');
    } else if (w is Switch) {
      out.add('<switch ${w.value ? 'on' : 'off'}$k>');
    } else if (w is Checkbox) {
      out.add('<checkbox ${w.value}$k>');
    } else if (k.isNotEmpty) {
      out.add('<${w.runtimeType}$k>');
    } else {
      out.add('<${w.runtimeType}>');
    }
  }
  return out;
}

/// The whole screen: what is visible, then what scrolling down adds.
Future<List<String>> whole(WidgetTester t) async {
  final lines = describe(t);
  final seen = lines.toSet();
  for (var i = 0; i < 8; i++) {
    final lists = find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).hitTestable();
    if (lists.evaluate().isEmpty) break;
    await t.drag(lists.last, const Offset(0, -520), warnIfMissed: false);
    await t.wait(250);
    final more = describe(t).where((l) => !seen.contains(l)).toList();
    if (more.isEmpty) break;
    lines.addAll(more);
    seen.addAll(more);
  }
  return lines;
}

void main() {
  e2eSetup();
  for (final role in ids.keys.where((r) => _only.isEmpty ? !r.endsWith('2') : _only.split(',').contains(r))) {
    testWidgets('screens of $role', (t) async {
      final sink = StringBuffer();
      void section(String title, List<String> lines) {
        say('E2E ▶ $title (${lines.length} lines)');
        sink.writeln('\n=== $title ===\n${lines.join('\n')}');
        Directory(_out).createSync(recursive: true);
        File('$_out/$role.$lang.txt').writeAsStringSync(sink.toString());
      }
      await start(t, file: 'discover');
      section('sign-in screen', await whole(t));
      await signIn(t, role);
      section('$role > Home', await whole(t));
      final tabs = find.byType(NavigationDestination).evaluate().length;
      if (tabs == 4) {
        await tab(t, 'messages');
        await t.loaded();
        section('$role > Messages', await whole(t));
      }
      await tab(t, 'alerts');
      await t.loaded();
      section('$role > Alerts', await whole(t));
      await tab(t, 'more');
      final more = await whole(t);
      section('$role > More', more);
      final features = [for (final l in more) if (l.contains('#more-feature-')) l.split('#more-feature-')[1].replaceAll('>', '')];
      for (final id in [...features, if (more.any((l) => l.contains('#more-offers'))) '_offers']) {
        if (id == '_offers') {
          await t.home();
          await tab(t, 'more');
          await t.scrollTo(find.byKey(const Key('more-offers')));
          await t.tapKey('more-offers');
          await t.loaded();
        } else {
          say('opening $id');
          await openFeature(t, id);
          say('opened $id');
        }
        section('$role > $id', await whole(t));
        final n = find.byType(Tab).evaluate().length;
        for (var i = 1; i < n; i++) {
          final tabF = find.byType(Tab).at(i);
          await t.ensureVisible(tabF);
          await t.tap(tabF, warnIfMissed: false);
          await t.loaded();
          section('$role > $id > tab ${i + 1}', await whole(t));
        }
        await t.home();
      }
      await signOut(t);
      Directory(_out).createSync(recursive: true);
      File('$_out/$role.$lang.txt').writeAsStringSync(sink.toString());
    }, timeout: const Timeout(Duration(minutes: 15)));
  }
}
