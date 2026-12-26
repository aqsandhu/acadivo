/// The top of every inner screen: a quiet band in the colour of the screen's
/// area with the area's icon beside the title and the school's arcade drawn
/// faintly behind it, like `PageHeader` on the website.
///
/// A screen never chooses this itself. The feature that opens it puts an
/// [AreaScope] around it ([Feature.open]); [push] hands the scope on to the
/// screens opened from there, so a whole journey keeps one colour.
library;

import 'package:flutter/material.dart';

import '../../core/areas.dart';
import 'area_widgets.dart';

/// The area (colour + icon) of the feature a screen belongs to.
class AreaScope extends StatefulWidget {
  const AreaScope({super.key, required this.area, this.icon, required this.child});
  final Area area;
  final IconData? icon;
  final Widget child;

  static AreaScopeData? maybeOf(BuildContext context) => context.dependOnInheritedWidgetOfExactType<AreaScopeData>();

  /// [page] inside the scope of [context], if there is one (used by `push`).
  static Widget carry(BuildContext context, Widget page) {
    final s = context.getInheritedWidgetOfExactType<AreaScopeData>();
    return s == null || page is AreaScope ? page : AreaScope(area: s.area, icon: s.icon, child: page);
  }

  @override
  State<AreaScope> createState() => _AreaScopeState();
}

class _AreaScopeState extends State<AreaScope> {
  final _hasBanner = ValueNotifier(false);

  @override
  void dispose() {
    _hasBanner.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      AreaScopeData(area: widget.area, icon: widget.icon, hasBanner: _hasBanner, child: widget.child);
}

class AreaScopeData extends InheritedWidget {
  const AreaScopeData({super.key, required this.area, required this.icon, required this.hasBanner, required super.child});
  final Area area;
  final IconData? icon;

  /// True once the screen shows its own banner with the area icon: the app bar
  /// then keeps the band but leaves the icon to the banner (never two of them).
  final ValueNotifier<bool> hasBanner;

  /// Called by a banner while it builds.
  void announceBanner() {
    if (hasBanner.value) return;
    WidgetsBinding.instance.addPostFrameCallback((_) => hasBanner.value = true);
  }

  @override
  bool updateShouldNotify(AreaScopeData oldWidget) => area != oldWidget.area || icon != oldWidget.icon;
}

/// Drop-in for [AppBar] on inner screens. Six pixels taller than the plain bar;
/// opaque, so a list scrolling beneath never shows through.
class AreaAppBar extends StatelessWidget implements PreferredSizeWidget {
  const AreaAppBar({super.key, this.title, this.actions, this.bottom, this.leading, this.titleSpacing, this.automaticallyImplyLeading = true, this.area, this.icon});
  final Widget? title;
  final List<Widget>? actions;
  final PreferredSizeWidget? bottom;
  final Widget? leading;
  final double? titleSpacing;
  final bool automaticallyImplyLeading;

  /// Given only by a screen outside every feature; otherwise the [AreaScope] decides.
  final Area? area;
  final IconData? icon;

  static const double _height = kToolbarHeight + 6;

  @override
  Size get preferredSize => Size.fromHeight(_height + (bottom?.preferredSize.height ?? 0));

  @override
  Widget build(BuildContext context) {
    final scope = AreaScope.maybeOf(context);
    final a = area ?? scope?.area ?? Area.pine;
    final glyph = icon ?? scope?.icon;
    final t = Theme.of(context);
    final dark = t.brightness == Brightness.dark;
    final tone = context.area(a);
    final rtl = Directionality.of(context) == TextDirection.rtl;
    // Opaque tints of the page colour: the bar is solid, the text keeps its AA contrast.
    Color tint(double alpha) => Color.alphaBlend(tone.solid.withValues(alpha: alpha), t.colorScheme.surface);
    final strong = tint(dark ? 0.20 : 0.15), faint = tint(dark ? 0.08 : 0.05);
    Widget bar(bool banner) => AppBar(
          toolbarHeight: _height,
          backgroundColor: faint,
          leading: leading,
          automaticallyImplyLeading: automaticallyImplyLeading,
          titleSpacing: titleSpacing,
          actions: actions,
          bottom: bottom,
          title: title == null || glyph == null || banner
              ? title
              : Row(mainAxisSize: MainAxisSize.min, children: [
                  ExcludeSemantics(child: AreaIcon(a, glyph, size: 34)),
                  const SizedBox(width: 10),
                  Flexible(child: title!),
                ]),
          flexibleSpace: ExcludeSemantics(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: AlignmentDirectional.centerStart.resolve(Directionality.of(context)),
                  end: AlignmentDirectional.centerEnd.resolve(Directionality.of(context)),
                  colors: [strong, faint],
                ),
                border: Border(bottom: BorderSide(color: tone.solid.withValues(alpha: dark ? 0.26 : 0.18))),
              ),
              child: CustomPaint(painter: _ArcadePainter(tone.solid.withValues(alpha: dark ? 0.16 : 0.13), rtl), child: const SizedBox.expand()),
            ),
          ),
        );
    return scope == null ? bar(false) : ValueListenableBuilder<bool>(valueListenable: scope.hasBanner, builder: (_, banner, __) => bar(banner));
  }
}

/// The arched doors of the school in the home screen's skyline, at the end edge, fading upwards.
class _ArcadePainter extends CustomPainter {
  const _ArcadePainter(this.color, this.rtl);
  final Color color;
  final bool rtl;

  static Path _arch(double x, double w, double h) {
    final top = 96 - h + w / 2;
    return Path()
      ..moveTo(x, 96)
      ..lineTo(x, top)
      ..arcToPoint(Offset(x + w, top), radius: Radius.circular(w / 2))
      ..lineTo(x + w, 96)
      ..close();
  }

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    // Drawn on the website's 320 × 96 sheet, bottom end corner pinned.
    final k = size.height / 96 * 0.92;
    canvas.save();
    if (rtl) {
      canvas.translate(320 * k, size.height - 96 * k);
      canvas.scale(-k, k);
    } else {
      canvas.translate(size.width - 320 * k, size.height - 96 * k);
      canvas.scale(k, k);
    }
    Paint fill(double strength) => Paint()
      ..shader = LinearGradient(
        begin: Alignment.bottomCenter,
        end: Alignment.topCenter,
        colors: [color.withValues(alpha: color.a * strength), color.withValues(alpha: 0)],
        stops: const [0.2, 1],
      ).createShader(const Rect.fromLTWH(0, 0, 320, 96));
    final back = Path();
    for (final x in const [0.0, 46.0, 92.0, 138.0]) {
      back.addPath(_arch(x, 34, 58), Offset.zero);
    }
    back
      ..addRect(const Rect.fromLTWH(0, 30, 178, 5))
      ..addRect(const Rect.fromLTWH(248, 30, 72, 5));
    canvas.drawPath(back, fill(0.5));
    final front = Path()
      ..addPath(_arch(190, 52, 88), Offset.zero)
      ..addPath(_arch(254, 34, 58), Offset.zero)
      ..addPath(_arch(298, 34, 58), Offset.zero);
    canvas.drawPath(front, fill(1));
    canvas.restore();
  }

  @override
  bool shouldRepaint(_ArcadePainter old) => old.color != color || old.rtl != rtl;
}
