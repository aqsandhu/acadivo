import 'dart:async';

import 'package:acadivo/core/motion.dart';

/// Runs before every test file: looping animations (sky kites, skeleton shimmer)
/// are switched off so `pumpAndSettle` can finish.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  Motion.ambient = false;
  await testMain();
}
