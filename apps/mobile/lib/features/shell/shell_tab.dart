import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../models/user.dart';

/// Tabs of the signed-in shell.
class ShellTab {
  ShellTab._();
  static const home = 0;
  static const messages = 1;
  static const alerts = 2;
  static const more = 3;

  /// An everyday job of the role that has its own place in the bottom bar (see [shellJobs]).
  static int job(int i) => 10 + i;
  static bool isJob(int tab) => tab >= 10;
}

/// The everyday jobs in the bottom bar of a role, by feature id. They are the same pages, in the
/// same order, as the phone tab bar of the website (`mobile: true` in the web menu), so a person
/// who knows one knows the other.
const Map<UserRole, List<String>> shellJobs = {
  UserRole.superAdmin: ['schools', 'analytics'],
  UserRole.principal: ['notify', 'attendance', 'fee-collection'],
  UserRole.admin: ['people', 'fee-collection', 'notices'],
  UserRole.teacher: ['attendance', 'homework'],
  UserRole.student: ['homework', 'qa', 'results'],
  UserRole.parent: ['attendance', 'homework', 'fees'],
  UserRole.cashier: ['cash-collect', 'cash-receipts', 'cash-drawer'],
  UserRole.superCashier: ['plan-receive', 'plan-payments', 'plan-schools'],
  UserRole.alumni: ['alumni-directory', 'alumni-jobs', 'alumni-profile'],
};

/// Short words for the bottom bar (five narrow cells), by feature id. English; translated when shown.
const Map<String, String> shellJobLabels = {
  'attendance': 'Attendance',
  'homework': 'Homework',
  'qa': 'Ask',
  'results': 'Results',
  'fees': 'Fees',
  'schools': 'Schools',
  'analytics': 'Analytics',
  'notify': 'Send',
  'fee-collection': 'Fees',
  'people': 'People',
  'notices': 'Notices',
  'cash-collect': 'Take a fee',
  'cash-receipts': 'Receipts',
  'cash-drawer': 'Drawer',
  'plan-receive': 'Receive',
  'plan-payments': 'Payments',
  'plan-schools': 'Schools',
  'alumni-directory': 'Directory',
  'alumni-jobs': 'Jobs',
  'alumni-profile': 'Profile',
};

/// The bottom bar of [role], first to last. Five cells at most; the last is always More.
///
/// Roles with everyday jobs get them next to Home, like on the website. Their notifications are
/// then behind the bell on the home screen and (with Messages, when it is not in the bar) on top
/// of More. Chat is for class life: not for the platform owner, a van driver or an alumnus.
List<int> shellBar(UserRole role) {
  final jobs = shellJobs[role];
  if (jobs == null) {
    return [ShellTab.home, if (role.hasChat) ShellTab.messages, ShellTab.alerts, ShellTab.more];
  }
  return [
    ShellTab.home,
    for (var i = 0; i < jobs.length; i++) ShellTab.job(i),
    // A teacher talks to parents all day: Messages keeps its place (the website's bar has it too).
    if (role == UserRole.teacher) ShellTab.messages,
    // The platform owner has only two everyday jobs: room for Alerts (as on the website).
    if (role == UserRole.superAdmin) ShellTab.alerts,
    ShellTab.more,
  ];
}

/// The tab the shell shows. Any screen may switch it
/// (`ref.read(shellTabProvider.notifier).state = ShellTab.more`).
final shellTabProvider = StateProvider.autoDispose<int>((ref) => ShellTab.home);
