import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The child a parent is currently looking at (student user id).
/// `null` = first child.
final selectedChildProvider = StateProvider<String?>((ref) => null);
