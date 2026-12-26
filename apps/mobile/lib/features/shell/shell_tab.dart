import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Tabs of the signed-in shell.
class ShellTab {
  ShellTab._();
  static const home = 0;
  static const messages = 1;
  static const alerts = 2;
  static const more = 3;
}

/// The tab the shell shows. Any screen may switch it
/// (`ref.read(shellTabProvider.notifier).state = ShellTab.more`).
final shellTabProvider = StateProvider.autoDispose<int>((ref) => ShellTab.home);
