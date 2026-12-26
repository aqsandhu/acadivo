/// Motion and touch feedback rules of the design system: short, quiet, and
/// silent for people who asked their phone for less motion.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

class Motion {
  Motion._();

  /// Master switch for the few looping animations (sky kites and clouds,
  /// skeleton shimmer). Widget tests switch it off (`test/flutter_test_config.dart`)
  /// so `pumpAndSettle` can finish.
  static bool ambient = true;

  static const Duration fast = Duration(milliseconds: 150);
  static const Duration normal = Duration(milliseconds: 220);
  static const Curve curve = Curves.easeOutCubic;

  /// True when the phone asks for reduced motion or a screen reader drives the app.
  static bool reduced(BuildContext context) {
    final mq = MediaQuery.maybeOf(context);
    return mq != null && (mq.disableAnimations || mq.accessibleNavigation);
  }

  /// May a looping animation run here?
  static bool loops(BuildContext context) => ambient && !reduced(context);
}

/// Small vibrations that confirm what just happened.
class Haptics {
  Haptics._();

  /// Something was saved or sent.
  static void saved() => HapticFeedback.lightImpact();

  /// A choice was made (chip, switch, tab).
  static void tick() => HapticFeedback.selectionClick();

  /// Something failed.
  static void error() => HapticFeedback.mediumImpact();
}

/// Page change: the new screen fades in and rises 12 px (cheap on old phones;
/// only a fade with reduced motion).
class SoftPageTransitionsBuilder extends PageTransitionsBuilder {
  const SoftPageTransitionsBuilder();

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    final fade = CurvedAnimation(parent: animation, curve: const Interval(0, 0.7, curve: Curves.easeOut));
    if (Motion.reduced(context)) return FadeTransition(opacity: fade, child: child);
    final slide = Tween<Offset>(begin: const Offset(0, 0.025), end: Offset.zero)
        .animate(CurvedAnimation(parent: animation, curve: Motion.curve, reverseCurve: Curves.easeIn));
    return FadeTransition(opacity: fade, child: SlideTransition(position: slide, child: child));
  }
}
