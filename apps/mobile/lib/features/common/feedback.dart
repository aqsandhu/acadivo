/// Motion and feedback pieces: press scale, staggered entrance, skeleton
/// shimmer, progress ring, the drawn tick and the "saved" sheet.
/// All of them stand still when the phone asks for reduced motion.
library;

import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';

/// Shrinks its child to 97 % while pressed. Wrap anything tappable that is not
/// a Material button (tiles, cards). Does not take the tap itself.
class PressScale extends StatefulWidget {
  const PressScale({super.key, required this.child, this.scale = 0.97, this.enabled = true});
  final Widget child;
  final double scale;
  final bool enabled;
  @override
  State<PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<PressScale> {
  bool _down = false;
  void _set(bool v) {
    if (widget.enabled && _down != v && mounted) setState(() => _down = v);
  }

  @override
  Widget build(BuildContext context) => Listener(
        onPointerDown: (_) => _set(true),
        onPointerUp: (_) => _set(false),
        onPointerCancel: (_) => _set(false),
        child: AnimatedScale(
          scale: _down && !Motion.reduced(context) ? widget.scale : 1,
          duration: _down ? const Duration(milliseconds: 90) : Motion.fast,
          curve: Curves.easeOut,
          child: widget.child,
        ),
      );
}

/// Children of a home screen rise 8 px and fade in, 40 ms apart, once.
/// Give each block its [index]. With reduced motion (or in the tests) the
/// child is simply there.
class Entrance extends StatefulWidget {
  const Entrance({super.key, required this.child, this.index = 0});
  final Widget child;
  final int index;
  @override
  State<Entrance> createState() => _EntranceState();
}

class _EntranceState extends State<Entrance> with SingleTickerProviderStateMixin {
  AnimationController? _c;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_c != null || !Motion.loops(context)) return;
    final delay = 40 * widget.index.clamp(0, 10);
    _c = AnimationController(vsync: this, duration: Duration(milliseconds: 240 + delay))..forward();
  }

  @override
  void dispose() {
    _c?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    if (c == null) return widget.child;
    final delay = 40 * widget.index.clamp(0, 10);
    final curve = CurvedAnimation(parent: c, curve: Interval(delay / (240 + delay), 1, curve: Motion.curve));
    return AnimatedBuilder(
      animation: curve,
      child: widget.child,
      builder: (_, child) => Opacity(
        opacity: curve.value,
        child: Transform.translate(offset: Offset(0, 8 * (1 - curve.value)), child: child),
      ),
    );
  }
}

/// Wraps each of [children] in an [Entrance] with a rising index.
List<Widget> staggered(List<Widget> children, {int from = 0}) =>
    [for (var i = 0; i < children.length; i++) Entrance(index: from + i, child: children[i])];

/// A soft light sweeping over skeleton shapes below it.
class Shimmer extends StatefulWidget {
  const Shimmer({super.key, required this.child});
  final Widget child;
  @override
  State<Shimmer> createState() => _ShimmerState();
}

class _ShimmerState extends State<Shimmer> with SingleTickerProviderStateMixin {
  AnimationController? _c;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final run = Motion.loops(context);
    if (run && _c == null) {
      _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400))..repeat();
    } else if (!run && _c != null) {
      _c!.dispose();
      _c = null;
    }
  }

  @override
  void dispose() {
    _c?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    if (c == null) return widget.child;
    final s = Theme.of(context).colorScheme;
    final glow = s.brightness == Brightness.dark ? Colors.white.withValues(alpha: 0.07) : Colors.white.withValues(alpha: 0.75);
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return AnimatedBuilder(
      animation: c,
      child: widget.child,
      builder: (_, child) => ShaderMask(
        blendMode: BlendMode.srcATop,
        shaderCallback: (r) {
          final x = (rtl ? 1 - c.value : c.value) * 3 - 1.5;
          return LinearGradient(
            begin: Alignment(x - 0.6, -0.3),
            end: Alignment(x + 0.6, 0.3),
            colors: [glow.withValues(alpha: 0), glow, glow.withValues(alpha: 0)],
          ).createShader(r);
        },
        child: child,
      ),
    );
  }
}

/// One grey placeholder shape.
class SkeletonBox extends StatelessWidget {
  const SkeletonBox({super.key, this.width, this.height = 14, this.radius = 8, this.circle = false});
  final double? width;
  final double height;
  final double radius;
  final bool circle;
  @override
  Widget build(BuildContext context) => Container(
        width: circle ? height : width,
        height: height,
        decoration: BoxDecoration(
          color: Theme.of(context).colorScheme.surfaceContainerHighest,
          shape: circle ? BoxShape.circle : BoxShape.rectangle,
          borderRadius: circle ? null : BorderRadius.circular(radius),
        ),
      );
}

/// Placeholder for a home screen while its first data loads: a "needs you"
/// card, a tile grid and two stat tiles. Not scrollable; put it in a sliver.
class SkeletonHome extends StatelessWidget {
  const SkeletonHome({super.key});
  @override
  Widget build(BuildContext context) {
    Widget tile() => const Expanded(child: SkeletonBox(height: 104, radius: 18));
    return Semantics(
      label: context.tr('Loading'),
      child: ExcludeSemantics(
        child: Shimmer(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const SkeletonBox(height: 132, radius: 20),
            const SizedBox(height: 20),
            const Align(alignment: AlignmentDirectional.centerStart, child: SkeletonBox(width: 140, height: 16)),
            const SizedBox(height: 12),
            for (var r = 0; r < 2; r++) ...[
              Row(children: [tile(), const SizedBox(width: 12), tile(), const SizedBox(width: 12), tile()]),
              const SizedBox(height: 12),
            ],
            const SizedBox(height: 8),
            const Row(children: [
              Expanded(child: SkeletonBox(height: 72, radius: 18)),
              SizedBox(width: 12),
              Expanded(child: SkeletonBox(height: 72, radius: 18)),
            ]),
          ]),
        ),
      ),
    );
  }
}

/// Ring that fills to [percent] (0–100) with its number in the middle.
class ProgressRing extends StatelessWidget {
  const ProgressRing({
    super.key,
    required this.percent,
    this.size = 64,
    this.stroke = 7,
    this.color,
    this.label,
    this.center,
  });
  final num percent;
  final double size;
  final double stroke;

  /// Defaults to green / amber / red by value.
  final Color? color;

  /// Text in the middle (defaults to "92%"). Ignored when [center] is given.
  final String? label;
  final Widget? center;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final p = (percent / 100).clamp(0.0, 1.0).toDouble();
    final tone = p >= 0.75 ? Tone.good : p >= 0.5 ? Tone.warn : Tone.bad;
    final c = color ?? (tone == Tone.good ? AppTheme.success : tone == Tone.warn ? AppTheme.warning : AppTheme.danger);
    final text = label ?? '${percent.round()}%';
    return Semantics(
      label: text,
      excludeSemantics: true,
      child: TweenAnimationBuilder<double>(
        tween: Tween(begin: Motion.loops(context) ? 0 : p, end: p),
        duration: const Duration(milliseconds: 700),
        curve: Motion.curve,
        builder: (_, v, child) => CustomPaint(
          painter: _RingPainter(v, c, t.colorScheme.surfaceContainerHighest, stroke),
          child: SizedBox(width: size, height: size, child: Center(child: child)),
        ),
        child: center ??
            // The number always stays inside the ring, also with the phone's large text.
            Padding(
              padding: EdgeInsets.symmetric(horizontal: stroke + 1),
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(text,
                    maxLines: 1,
                    textDirection: TextDirection.ltr,
                    style: TextStyle(
                        fontFamily: AppTheme.headingFont,
                        fontWeight: FontWeight.w600,
                        fontSize: size * 0.24,
                        height: 1.1,
                        color: t.colorScheme.onSurface)),
              ),
            ),
      ),
    );
  }
}

class _RingPainter extends CustomPainter {
  _RingPainter(this.value, this.color, this.track, this.stroke);
  final double value;
  final Color color;
  final Color track;
  final double stroke;
  @override
  void paint(Canvas canvas, Size size) {
    final r = Rect.fromLTWH(stroke / 2, stroke / 2, size.width - stroke, size.height - stroke);
    final p = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(r, 0, math.pi * 2, false, p..color = track);
    if (value > 0) canvas.drawArc(r, -math.pi / 2, math.pi * 2 * value, false, p..color = color);
  }

  @override
  bool shouldRepaint(_RingPainter o) => o.value != value || o.color != color || o.track != track;
}

/// A tick that draws itself inside a soft circle: "done", "saved", "all clear".
class DrawnTick extends StatelessWidget {
  const DrawnTick({super.key, this.size = 56, this.color});
  final double size;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final c = color ?? context.area(Area.leaf).solid;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: Motion.loops(context) ? 0 : 1, end: 1),
      duration: const Duration(milliseconds: 520),
      curve: Curves.easeOutCubic,
      builder: (_, v, __) => CustomPaint(size: Size.square(size), painter: _TickPainter(v, c)),
    );
  }
}

class _TickPainter extends CustomPainter {
  _TickPainter(this.t, this.color);
  final double t;
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final s = size.width;
    final ring = math.min(1.0, t / 0.55);
    canvas.drawCircle(Offset(s / 2, s / 2), s / 2 * (0.86 + 0.14 * ring), Paint()..color = color.withValues(alpha: 0.14 * ring));
    final path = Path()
      ..moveTo(s * 0.29, s * 0.52)
      ..lineTo(s * 0.44, s * 0.66)
      ..lineTo(s * 0.72, s * 0.36);
    final draw = ((t - 0.25) / 0.75).clamp(0.0, 1.0);
    if (draw <= 0) return;
    final metric = path.computeMetrics().first;
    canvas.drawPath(
      metric.extractPath(0, metric.length * draw),
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = s * 0.085
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(_TickPainter o) => o.t != t || o.color != color;
}

/// Bottom sheet after a job is done: a drawn tick, what was saved and the next
/// step. Vibrates lightly. Returns true when the next-step button was tapped.
///
/// ```dart
/// if (await showSuccessSheet(context, title: savedText, message: summary, nextLabel: nextText)) { … }
/// ```
Future<bool> showSuccessSheet(
  BuildContext context, {
  required String title,
  String? message,
  String? nextLabel,
  IconData? nextIcon,
  String? doneLabel,
  Area area = Area.leaf,
}) async {
  Haptics.saved();
  final r = await showModalBottomSheet<bool>(
    context: context,
    showDragHandle: true,
    // As high as its words need (a long name, Urdu, big letters), not cut at half the screen.
    isScrollControlled: true,
    useSafeArea: true,
    builder: (c) => SuccessSheet(
      title: title,
      message: message,
      nextLabel: nextLabel,
      nextIcon: nextIcon,
      doneLabel: doneLabel,
      area: area,
      onNext: () => Navigator.pop(c, true),
      onDone: () => Navigator.pop(c, false),
    ),
  );
  return r ?? false;
}

/// The body of [showSuccessSheet]; can also sit on a page of its own.
class SuccessSheet extends StatelessWidget {
  const SuccessSheet({
    super.key,
    required this.title,
    this.message,
    this.nextLabel,
    this.nextIcon,
    this.doneLabel,
    this.area = Area.leaf,
    this.onNext,
    this.onDone,
  });
  final String title;
  final String? message;

  /// Main button: the next sensible step ("Mark another class"). Optional.
  final String? nextLabel;
  final IconData? nextIcon;

  /// Quiet button (defaults to "Done").
  final String? doneLabel;
  final Area area;
  final VoidCallback? onNext;
  final VoidCallback? onDone;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(24, 4, 24, 20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Center(child: DrawnTick(size: 72, color: context.area(area).solid)),
          const SizedBox(height: 14),
          Semantics(
            liveRegion: true,
            child: Text(title, key: const Key('success-title'), textAlign: TextAlign.center, style: t.textTheme.titleLarge),
          ),
          if (message != null) ...[
            const SizedBox(height: 6),
            Text(message!,
                textAlign: TextAlign.center,
                style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
          ],
          const SizedBox(height: 20),
          if (nextLabel != null) ...[
            FilledButton.icon(
              key: const Key('success-next'),
              onPressed: onNext,
              icon: Icon(nextIcon ?? Icons.arrow_forward_rounded, size: 20),
              label: Text(nextLabel!),
            ),
            const SizedBox(height: 8),
            TextButton(key: const Key('success-done'), onPressed: onDone, child: Text(doneLabel ?? context.tr('Done'))),
          ] else
            FilledButton(key: const Key('success-done'), onPressed: onDone, child: Text(doneLabel ?? context.tr('Done'))),
        ]),
      ),
    );
  }
}
