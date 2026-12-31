import 'dart:io';

import 'package:acadivo/constants/shared_contract.dart';
import 'package:acadivo/features/cash/cash_common.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/notifications/notifications_screen.dart';
import 'package:acadivo/l10n/l10n.dart';
import 'package:acadivo/l10n/ur.dart';
import 'package:acadivo/models/user.dart';
import 'package:flutter_test/flutter_test.dart';

// A Dart string literal: '...' or "...".
final _string = RegExp(r"'((?:[^'\\\n]|\\.)*)'" '|' r'"((?:[^"\\\n]|\\.)*)"');

Iterable<String> _literals(String code) => _string.allMatches(code).map((m) {
      final s = m.group(1) ?? m.group(2)!;
      return s.replaceAll(r"\'", "'").replaceAll(r'\"', '"');
    });

/// First argument of the call that starts at [start] (just after the `(`).
String _firstArg(String src, int start) {
  var depth = 0;
  String? quote;
  for (var i = start; i < src.length; i++) {
    final c = src[i];
    if (quote != null) {
      if (c == r'\') {
        i++;
      } else if (c == quote) {
        quote = null;
      }
    } else if (c == "'" || c == '"') {
      quote = c;
    } else if ('([{'.contains(c)) {
      depth++;
    } else if (')]}'.contains(c)) {
      if (depth == 0) return src.substring(start, i);
      depth--;
    } else if (c == ',' && depth == 0) {
      return src.substring(start, i);
    }
  }
  return src.substring(start);
}

bool _isUiText(String k) {
  if (k == 'optional') return true;
  if (!RegExp('[A-Za-z]').hasMatch(k) || k.contains(r'$') || k.startsWith('http')) return false;
  if (RegExp(r'^([a-z][A-Za-z0-9._]*|[A-Z_]+|\{\w+\})$').hasMatch(k)) return false; // json keys / enum values
  if (RegExp(r'^([A-Z]{3}-[A-Z0-9-]+|0\d+|[A-Z][a-z]+, [A-Z][a-z]+)$').hasMatch(k)) return false; // sample values
  return true;
}

/// Every English string the app shows (same rules as tool/extract_strings.py).
Set<String> collectUiStrings() {
  final keys = <String>{};
  final lit = _string.pattern;
  final patterns = [
    RegExp('${r"\bFieldSpec\(\s*'[^']*',\s*("}$lit)'),
    RegExp('${r"\bChoice\(\s*(?:'[^']*'|[A-Za-z_.]+),\s*("}$lit)'),
    RegExp('${r'\b(?:submitLabel|hint|label):\s*('}$lit)'),
    RegExp('${r'\bStatusChip\(\s*('}$lit)'),
  ];
  for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
    if (!f.path.endsWith('.dart') || f.path.endsWith('ur.dart')) continue;
    final src = f.readAsStringSync();
    for (final m in RegExp(r'\b(?:tr|trKey)\(').allMatches(src)) {
      if (src.substring(0, m.start).endsWith('String ')) continue; // the declarations
      keys.addAll(_literals(_firstArg(src, m.end)));
    }
    for (final p in patterns) {
      for (final m in p.allMatches(src)) {
        keys.addAll(_literals(m.group(1)!));
      }
    }
  }
  return keys.where(_isUiText).toSet();
}

void main() {
  test('every string used in the app has an Urdu translation', () {
    final used = collectUiStrings();
    expect(used.length, greaterThan(300), reason: 'string scan looks broken');
    final missing = used.where((k) => !urduStrings.containsKey(k)).toList()..sort();
    expect(missing, isEmpty, reason: 'Add these to lib/l10n/ur.dart:\n${missing.join('\n')}');
  });

  test('strings shown through variables are translated too', () {
    final dynamicKeys = <String>{
      for (final r in UserRole.values) r.label,
      for (final t in NotificationTypes.all) notificationStyle(t).label,
      // API enum values shown as chips.
      for (final s in [
        'PRESENT', 'ABSENT', 'LATE', 'LEAVE', 'HALF_DAY', 'EXCUSED', 'PAID', 'UNPAID', 'PARTIAL', 'OVERDUE', 'WAIVED',
        'PENDING', 'SUBMITTED', 'GRADED', 'MISSING', 'OPEN', 'ANSWERED', 'CLOSED', 'COMPLETED', 'REJECTED', 'ACTIVE',
        'INACTIVE', 'SUSPENDED', 'PAUSED', 'DRAFT', 'ARCHIVED', 'EXPIRED', 'PASS', 'FAIL', 'HIGH', 'URGENT', 'ALL',
        'FIRST', 'SECOND', 'THIRD', 'FINAL', 'MIDTERM', 'QUIZ', 'ASSIGNMENT', 'PROJECT', 'PRACTICAL', 'ORAL',
        'SCHOOL', 'COLLEGE', 'UNIVERSITY', 'EXAM', 'HOLIDAY', 'EVENT', 'FATHER', 'MOTHER', 'GUARDIAN', 'PARENT',
        'STUDENT', 'TEACHER', 'PRINCIPAL', 'ADMIN', 'CASH', 'CHEQUE', 'JAZZCASH', 'EASYPAYSA',
      ])
        statusLabel(s),
      'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
      'Sending', 'Sent', 'Seen', 'Not marked',
      'Whole school', 'All teachers', 'All students', 'All parents', 'One class', 'One person',
      'Needs improvement', 'Satisfactory', 'Good', 'Very good', 'Excellent',
      'Use at least 8 characters', 'Add at least one letter', 'Add a number (0-9)',
      'No internet connection.', 'The connection is too slow. Please try again.', 'Please sign in again.',
      'Student ID', 'Parent ID', 'Teacher ID',
      // Cash office: words that reach the screen through a function or a table.
      for (final m in [...feePayMethods, ...planPayMethods]) m.$2,
      for (final m in ['CASH', 'BANK_TRANSFER', 'JAZZCASH', 'EASYPAYSA', 'EASYPAISA', 'CHEQUE', 'CARD', 'ONLINE', 'OTHER']) payMethodLabel(m),
      for (final s in ['FEE', 'CANTEEN_TOPUP', 'LIBRARY_FINE', 'PLAN_PAYMENT', 'OTHER_INCOME', 'EXPENSE', 'BANK_DEPOSIT', 'REFUND', 'REVERSAL']) cashSourceLabel(s),
      for (final s in ['OPEN', 'CLOSED', 'CONFIRMED']) drawerStatus(s).$1,
      for (final s in ['PENDING', 'APPROVED', 'REJECTED']) reversalStatus(s).$1,
      for (final d in [-5, -1, 0, 1, 12, null]) planEndWords(d).$1,
      for (final d in [-50, 0, 50]) differenceWords(d).$1,
      counterPaymentProblem(method: 'CASH', reference: '', drawerOpen: false)!,
      counterPaymentProblem(method: 'CHEQUE', reference: '', drawerOpen: true)!,
      notificationStyleFor({'data': {'kind': 'cash-session'}}).label,
      notificationStyleFor({'data': {'kind': 'cash-reversal'}}).label,
      'Cashiers', 'Super cashiers', 'Free', 'Basic', 'Standard', 'Premium',
      'All', 'Schools', 'Students', 'Ending soon', 'Ended', 'Paid', 'Expense', 'Bank deposit', 'Refund', 'Monthly', 'Yearly',
      'First name', 'Last name', 'Mobile number', 'Email', 'Temporary password', 'Create account', 'Waiting for you to confirm', 'Open now', 'Confirmed',
    };
    final missing = dynamicKeys.where((k) => !urduStrings.containsKey(k)).toList()..sort();
    expect(missing, isEmpty, reason: 'Add these to lib/l10n/ur.dart:\n${missing.join('\n')}');
  });

  test('translations keep their {placeholders} and are really Urdu', () {
    final placeholder = RegExp(r'\{\w+\}');
    final urduLetters = RegExp(r'[\u0600-\u06FF]');
    urduStrings.forEach((en, ur) {
      final a = placeholder.allMatches(en).map((m) => m.group(0)).toSet();
      final b = placeholder.allMatches(ur).map((m) => m.group(0)).toSet();
      expect(b, a, reason: 'placeholders differ for "$en"');
      expect(urduLetters.hasMatch(ur), isTrue, reason: '"$en" is not translated');
    });
  });

  test('translate() fills placeholders and falls back to English', () {
    expect(translate('en', 'Roll no. {n}', {'n': 12}), 'Roll no. 12');
    expect(translate('ur', 'Roll no. {n}', {'n': 12}), 'رول نمبر 12');
    expect(translate('ur', 'A sentence that is not in the dictionary'), 'A sentence that is not in the dictionary');
  });

  test('a count of one reads "1 student", not "1 students" (English); Urdu keeps its one form', () {
    expect(translate('en', '{n} students', {'n': 1}), '1 student');
    expect(translate('en', '{n} students', {'n': 5}), '5 students');
    expect(translate('en', '{n} days absent', {'n': 1}), '1 day absent');
    expect(translate('en', '{n} comments', {'n': 1}), '1 comment');
    expect(translate('en', 'received in {n} payments', {'n': 1}), 'received in 1 payment');
    expect(translate('en', '{s} schools · {u} people', {'s': '1', 'u': '68'}), '1 school · 68 people');
    expect(translate('en', '{s} schools · {u} people', {'s': '3', 'u': '68'}), '3 schools · 68 people');
    expect(translate('ur', '{n} students', {'n': 1}), translate('ur', '{n} students', {'n': 2}).replaceAll('2', '1'));
    for (final one in englishOne.values) {
      expect(one, isNot(contains('{n}')), reason: one);
    }
  });
}
