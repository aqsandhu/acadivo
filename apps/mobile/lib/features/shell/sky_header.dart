/// The home header: the school-day sky with the greeting on it. It collapses
/// to a slim bar with the name while the page scrolls, and the page's rounded
/// top edge is the ground the school stands on.
library;

import 'dart:ui' show lerpDouble;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/json.dart';
import '../../l10n/l10n.dart';
import '../common/school_sky.dart';

/// White text styles used on the sky.
class SkyText {
  SkyText._();
  static const _shadow = [Shadow(color: Color(0x59000000), blurRadius: 8, offset: Offset(0, 1))];

  static TextStyle greeting(BuildContext context) => Theme.of(context).textTheme.bodyMedium!.copyWith(
      color: Colors.white.withValues(alpha: 0.92), fontWeight: FontWeight.w500, shadows: _shadow);
  static TextStyle title(BuildContext context, [double size = 24]) => Theme.of(context).textTheme.headlineSmall!.copyWith(
      color: Colors.white, fontSize: size, height: context.isUrdu ? 1.7 : 1.2, shadows: _shadow);
  static TextStyle subtitle(BuildContext context) => Theme.of(context).textTheme.bodySmall!.copyWith(
      color: Colors.white.withValues(alpha: 0.92), fontWeight: FontWeight.w500, shadows: _shadow);
}

/// The small lines under the name. In Urdu each part (role, school) is a line of its own that
/// never wraps: a long one fades out at the end. A Latin school name inside the Urdu app gets
/// Latin line spacing and a slightly smaller size instead of Nastaliq's tall lines.
class SkySubtitle extends StatelessWidget {
  const SkySubtitle(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) {
    final base = SkyText.subtitle(context);
    if (!context.isUrdu) return Text(text, maxLines: 2, overflow: TextOverflow.ellipsis, style: base);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
      for (final line in text.split('\n').where((l) => l.trim().isNotEmpty))
        // A line too long for the sky (narrow phone, large text) shrinks a little; it is never
        // cut, because the class or the school's name would lose its end.
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: AlignmentDirectional.centerStart,
          child: Text(line,
              maxLines: 1,
              softWrap: false,
              style: startsRtl(line) == false ? base.copyWith(height: 1.3, fontSize: (base.fontSize ?? 13) - 1) : base),
        ),
    ]);
  }
}

/// Height of the soft shadow under the slim bar: the cards slide under it instead of being cut.
const double kSkyBarEdge = 12;

/// Sliver header for a home screen (use as the first sliver of a
/// [CustomScrollView]).
class SkyHeader extends StatelessWidget {
  const SkyHeader({super.key, required this.title, this.greeting, this.subtitle, this.trailing, this.phase});

  /// The person's name.
  final String title;

  /// Small line above the name ("Assalam-o-Alaikum").
  final String? greeting;

  /// Small line under the name (role · school, or class · roll number).
  final String? subtitle;

  /// Top end corner (the avatar).
  final Widget? trailing;
  final SkyPhase? phase;

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.paddingOf(context).top;
    final scale = MediaQuery.textScalerOf(context).scale(10) / 10;
    // About a fifth of a phone's height, so the first job below is on screen at once.
    final body = (context.isUrdu ? 178.0 : 160.0) + (scale - 1) * 60;
    return SliverPersistentHeader(
      pinned: true,
      delegate: _SkyDelegate(
        minExtent: top + 58 + kSkyBarEdge,
        maxExtent: top + body,
        top: top,
        title: title,
        greeting: greeting,
        subtitle: subtitle,
        trailing: trailing,
        phase: phase,
        urdu: context.isUrdu,
        brightness: Theme.of(context).brightness,
      ),
    );
  }
}

class _SkyDelegate extends SliverPersistentHeaderDelegate {
  _SkyDelegate({
    required this.minExtent,
    required this.maxExtent,
    required this.top,
    required this.title,
    required this.greeting,
    required this.subtitle,
    required this.trailing,
    required this.phase,
    required this.urdu,
    required this.brightness,
  });
  @override
  final double minExtent;
  @override
  final double maxExtent;
  final double top;
  final String title;
  final String? greeting;
  final String? subtitle;
  final Widget? trailing;
  final SkyPhase? phase;
  final bool urdu;
  final Brightness brightness;

  @override
  Widget build(BuildContext context, double shrinkOffset, bool overlapsContent) {
    final t = (shrinkOffset / (maxExtent - minExtent)).clamp(0.0, 1.0);
    final s = Theme.of(context).colorScheme;
    final ground = lerpDouble(20, 0, t)!;
    final open = (1 - t * 1.8).clamp(0.0, 1.0);
    final closed = ((t - 0.62) / 0.38).clamp(0.0, 1.0);
    // The slim bar is a solid surface with a hairline and a soft shadow below it.
    final edge = kSkyBarEdge * ((t - 0.7) / 0.3).clamp(0.0, 1.0);
    final barColor = (phase ?? SkyPhase.debugOverride ?? (brightness == Brightness.dark ? SkyPhase.night : SkyPhase.now())).sky.first;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Stack(fit: StackFit.expand, children: [
        if (edge > 0)
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            height: edge,
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [
                      Colors.black.withValues(alpha: (brightness == Brightness.dark ? 0.42 : 0.16) * edge / kSkyBarEdge),
                      Colors.black.withValues(alpha: 0),
                    ],
                  ),
                ),
              ),
            ),
          ),
        Positioned(
          left: 0,
          right: 0,
          top: 0,
          bottom: edge,
          child: Stack(fit: StackFit.expand, clipBehavior: Clip.hardEdge, children: [
        SchoolSky(
          phase: phase,
          animate: t < 0.8,
          ground: ground,
          dim: brightness == Brightness.dark ? 0.22 : 0,
        ),
        // Slim bar: the picture melts into the sky's own colour so the name stays readable.
        if (t > 0)
          ColoredBox(color: barColor.withValues(alpha: Curves.easeIn.transform(t))),
        if (edge > 0)
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            height: 1,
            child: ColoredBox(color: Colors.white.withValues(alpha: 0.14 * edge / kSkyBarEdge)),
          ),
        // The page's rounded top edge: the ground under the school.
        if (ground > 0.5)
          Positioned(
            left: 0,
            right: 0,
            bottom: -1,
            height: ground + 1,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: s.surface,
                borderRadius: BorderRadius.vertical(top: Radius.circular(ground * 1.1)),
              ),
            ),
          ),
        if (open > 0)
          PositionedDirectional(
            start: 20,
            // Leave the end side to the school.
            end: MediaQuery.sizeOf(context).width * (1 - kSkyTextWidth),
            bottom: ground + 18 - shrinkOffset * 0.25,
            child: Opacity(
              opacity: open,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                if (greeting != null)
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: AlignmentDirectional.centerStart,
                    child: Text(greeting!, maxLines: 1, style: SkyText.greeting(context)),
                  ),
                Semantics(
                  header: true,
                  // A long name shrinks a little instead of wrapping over the school.
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: AlignmentDirectional.centerStart,
                    child: Text(title, maxLines: 1, style: SkyText.title(context, urdu ? 22 : 24)),
                  ),
                ),
                if (subtitle != null && subtitle!.isNotEmpty)
                  Padding(
                    padding: EdgeInsets.only(top: urdu ? 0 : 3),
                    child: SkySubtitle(subtitle!),
                  ),
              ]),
            ),
          ),
        if (closed > 0)
          PositionedDirectional(
            start: 20,
            end: 76,
            top: top,
            height: 58,
            child: Opacity(
              opacity: closed,
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                child: ExcludeSemantics(
                  excluding: open > 0,
                  child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: SkyText.title(context, urdu ? 17 : 18)),
                ),
              ),
            ),
          ),
        if (trailing != null)
          PositionedDirectional(
            end: 16,
            top: top + lerpDouble(12, 9, t)!,
            child: Transform.scale(
              scale: lerpDouble(1, 0.84, t)!,
              alignment: AlignmentDirectional.topEnd.resolve(Directionality.of(context)),
              child: trailing,
            ),
          ),
          ]),
        ),
      ]),
    );
  }

  @override
  bool shouldRebuild(_SkyDelegate o) =>
      o.title != title ||
      o.greeting != greeting ||
      o.subtitle != subtitle ||
      o.trailing != trailing ||
      o.phase != phase ||
      o.top != top ||
      o.maxExtent != maxExtent ||
      o.urdu != urdu ||
      o.brightness != brightness;
}

/// A fixed sky banner (sign-in screen, the driver's home): the picture with
/// [child] laid over it and the page's rounded edge at the bottom.
class SkyBanner extends StatelessWidget {
  const SkyBanner({super.key, required this.height, this.child, this.phase, this.ground = 24, this.groundColor});
  final double height;
  final Widget? child;
  final SkyPhase? phase;
  final double ground;
  final Color? groundColor;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: SizedBox(
        height: height,
        child: Stack(fit: StackFit.expand, children: [
          SchoolSky(phase: phase, ground: ground, dim: s.brightness == Brightness.dark ? 0.22 : 0),
          Positioned(
            left: 0,
            right: 0,
            bottom: -1,
            height: ground + 1,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: groundColor ?? s.surface,
                borderRadius: BorderRadius.vertical(top: Radius.circular(ground * 1.1)),
              ),
            ),
          ),
          if (child != null) child!,
        ]),
      ),
    );
  }
}
