/// Small drawn pictures for empty screens, one per area of school life, in
/// that area's colour. Drawn in code: no image files, sharp on every screen,
/// right in light and dark.
library;

import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../core/theme.dart';

/// The spot picture of [area] (a calendar for attendance, a wallet for fees …).
/// What a [SpotIllustration] shows: the picture of its area, or one of the few pictures a
/// feature needs of its own (the school van shares the money colour but is not a wallet).
enum SpotPicture { ofArea, van, restDay }

class SpotIllustration extends StatelessWidget {
  const SpotIllustration(this.area, {super.key, this.size = 132, this.picture = SpotPicture.ofArea});
  final Area area;
  final SpotPicture picture;
  final double size;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final tone = context.area(area);
    return ExcludeSemantics(
      child: RepaintBoundary(
        child: CustomPaint(
          size: Size.square(size),
          painter: _SpotPainter(
            area,
            picture,
            solid: tone.solid,
            soft: tone.soft,
            paper: AppTheme.cardColor(t.colorScheme),
            line: t.colorScheme.outlineVariant,
            accent: AppTheme.marigold,
            dark: t.brightness == Brightness.dark,
          ),
        ),
      ),
    );
  }
}

class _SpotPainter extends CustomPainter {
  _SpotPainter(this.area, this.picture, {required this.solid, required this.soft, required this.paper, required this.line, required this.accent, required this.dark});
  final Area area;
  final SpotPicture picture;
  final Color solid, soft, paper, line, accent;
  final bool dark;

  late Canvas _c;
  final _fill = Paint()..isAntiAlias = true;
  final _stroke = Paint()
    ..isAntiAlias = true
    ..style = PaintingStyle.stroke
    ..strokeCap = StrokeCap.round
    ..strokeJoin = StrokeJoin.round;

  Color get _light => Color.lerp(solid, paper, 0.55)!;
  Color get _deep => Color.lerp(solid, Colors.black, dark ? 0.0 : 0.18)!;

  void _rr(double x, double y, double w, double h, double r, Color c) =>
      _c.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(x, y, w, h), Radius.circular(r)), _fill..color = c);
  void _circle(double x, double y, double r, Color c) => _c.drawCircle(Offset(x, y), r, _fill..color = c);
  void _line(List<double> p, Color c, [double w = 3]) {
    final path = Path()..moveTo(p[0], p[1]);
    for (var i = 2; i < p.length; i += 2) {
      path.lineTo(p[i], p[i + 1]);
    }
    _c.drawPath(path, _stroke..color = c..strokeWidth = w);
  }

  void _shadow(double cx, double y, double w) =>
      _c.drawOval(Rect.fromCenter(center: Offset(cx, y), width: w, height: 7), _fill..color = solid.withValues(alpha: dark ? 0.18 : 0.14));

  void _sparkle(double x, double y, double r, Color c) {
    final p = Path()
      ..moveTo(x, y - r)
      ..quadraticBezierTo(x, y, x + r, y)
      ..quadraticBezierTo(x, y, x, y + r)
      ..quadraticBezierTo(x, y, x - r, y)
      ..quadraticBezierTo(x, y, x, y - r);
    _c.drawPath(p, _fill..color = c);
  }

  @override
  void paint(Canvas canvas, Size size) {
    _c = canvas;
    canvas.save();
    canvas.scale(size.width / 120); // drawn on a 120 × 120 board
    // Soft blob behind everything + two sparkles.
    final blob = Path()
      ..moveTo(60, 8)
      ..cubicTo(92, 6, 114, 30, 110, 62)
      ..cubicTo(107, 92, 84, 110, 56, 108)
      ..cubicTo(26, 106, 8, 86, 10, 56)
      ..cubicTo(12, 28, 32, 10, 60, 8)
      ..close();
    canvas.drawPath(blob, _fill..color = soft);
    _sparkle(100, 22, 6, accent);
    _sparkle(18, 88, 4, _light);
    _circle(22, 30, 2.5, _light);

    if (picture == SpotPicture.van) {
      // A school van on its road: body, windows, door, two wheels.
      _shadow(60, 98, 84);
      _line([14, 92, 106, 92], line, 3);
      _rr(18, 38, 84, 44, 12, solid);
      _rr(18, 62, 84, 20, 8, _deep);
      for (final x in const [26.0, 46.0, 66.0]) {
        _rr(x, 46, 15, 13, 4, paper);
      }
      _rr(85, 46, 11, 13, 4, Color.lerp(paper, accent, 0.25)!);
      _rr(97, 68, 6, 6, 3, accent);
      _circle(38, 84, 9, _deep);
      _circle(38, 84, 4, paper);
      _circle(82, 84, 9, _deep);
      _circle(82, 84, 4, paper);
      _line([24, 68, 78, 68], Colors.white.withValues(alpha: 0.35), 3);
      canvas.restore();
      return;
    }
    if (picture == SpotPicture.restDay) {
      // A rest day: the sun up over the closed school gate.
      _circle(60, 40, 17, accent);
      for (var i = 0; i < 8; i++) {
        final a = math.pi * (1 + i / 7); // rays over the upper half only
        _line([60 + 22 * math.cos(a), 40 + 22 * math.sin(a), 60 + 28 * math.cos(a), 40 + 28 * math.sin(a)], accent, 3);
      }
      _shadow(60, 100, 86);
      _line([14, 97, 106, 97], line, 3);
      // Two gate leaves with rounded tops, bars, and the bolt across the middle.
      for (final x in const [31.0, 61.0]) {
        _c.drawRRect(
            RRect.fromRectAndCorners(Rect.fromLTWH(x, 56, 28, 41),
                topLeft: Radius.circular(x < 60 ? 6 : 14), topRight: Radius.circular(x < 60 ? 14 : 6)),
            _fill..color = solid);
        for (final dx in const [7.0, 14.0, 21.0]) {
          _line([x + dx, 64, x + dx, 91], Colors.white.withValues(alpha: 0.38), 2.4);
        }
      }
      _rr(22, 50, 9, 47, 3, _deep);
      _rr(89, 50, 9, 47, 3, _deep);
      _circle(26.5, 48, 5, _light);
      _circle(93.5, 48, 5, _light);
      _rr(48, 73, 24, 7, 3.5, _deep);
      _circle(60, 76.5, 5.5, paper);
      _circle(60, 76.5, 2.2, _deep);
      canvas.restore();
      return;
    }
    switch (area) {
      case Area.leaf: // calendar page with a tick
        _shadow(60, 100, 62);
        _rr(28, 30, 64, 64, 10, paper);
        _c.drawRRect(RRect.fromRectAndCorners(const Rect.fromLTWH(28, 30, 64, 18), topLeft: const Radius.circular(10), topRight: const Radius.circular(10)), _fill..color = solid);
        _rr(40, 24, 5, 13, 2.5, _deep);
        _rr(75, 24, 5, 13, 2.5, _deep);
        for (var r = 0; r < 2; r++) {
          for (var i = 0; i < 4; i++) {
            _rr(36 + i * 13.0, 56 + r * 13.0, 9, 9, 2.5, r == 1 && i == 2 ? solid : line);
          }
        }
        _circle(84, 84, 15, solid);
        _line([77, 84, 82.5, 89.5, 91.5, 79], paper, 3.4);
      case Area.sky: // open book and a pencil
        _shadow(60, 100, 70);
        final left = Path()
          ..moveTo(60, 42)
          ..quadraticBezierTo(42, 32, 22, 38)
          ..lineTo(22, 88)
          ..quadraticBezierTo(42, 82, 60, 92)
          ..close();
        final right = Path()
          ..moveTo(60, 42)
          ..quadraticBezierTo(78, 32, 98, 38)
          ..lineTo(98, 88)
          ..quadraticBezierTo(78, 82, 60, 92)
          ..close();
        _c.drawPath(left.shift(const Offset(0, 4)), _fill..color = solid);
        _c.drawPath(right.shift(const Offset(0, 4)), _fill..color = _deep);
        _c.drawPath(left, _fill..color = paper);
        _c.drawPath(right, _fill..color = paper);
        _line([30, 50, 52, 47], line);
        _line([30, 60, 52, 57], line);
        _line([30, 70, 46, 68], line);
        _line([68, 47, 90, 50], line);
        _line([68, 57, 90, 60], line);
        _c.save();
        _c.translate(86, 30);
        _c.rotate(0.6);
        _rr(-4, -18, 8, 30, 2, accent);
        _c.drawPath(Path()..addPolygon(const [Offset(-4, 12), Offset(4, 12), Offset(0, 20)], true), _fill..color = _light);
        _rr(-4, -22, 8, 6, 2, solid);
        _c.restore();
      case Area.violet: // trophy with a star
        _shadow(60, 102, 50);
        _rr(44, 90, 32, 8, 3, _deep);
        _rr(54, 76, 12, 16, 2, solid);
        _c.drawArc(const Rect.fromLTWH(22, 30, 28, 30), math.pi / 2, math.pi, false, _stroke..color = solid..strokeWidth = 5);
        _c.drawArc(const Rect.fromLTWH(70, 30, 28, 30), -math.pi / 2, math.pi, false, _stroke..color = solid..strokeWidth = 5);
        final cup = Path()
          ..moveTo(36, 26)
          ..lineTo(84, 26)
          ..quadraticBezierTo(84, 76, 60, 80)
          ..quadraticBezierTo(36, 76, 36, 26)
          ..close();
        _c.drawPath(cup, _fill..color = solid);
        _c.drawPath(
            Path()
              ..moveTo(36, 26)
              ..lineTo(50, 26)
              ..quadraticBezierTo(48, 66, 60, 80)
              ..quadraticBezierTo(36, 76, 36, 26),
            _fill..color = Colors.white.withValues(alpha: 0.16));
        _star(60, 48, 11, accent);
      case Area.marigold: // wallet and coins
        _shadow(60, 100, 72);
        _circle(84, 34, 12, accent);
        _circle(84, 34, 7.5, Color.lerp(accent, Colors.white, 0.35)!);
        _circle(66, 28, 9, Color.lerp(accent, solid, 0.5)!);
        _rr(22, 40, 76, 52, 12, _deep);
        _rr(22, 46, 76, 46, 12, solid);
        _rr(70, 58, 30, 22, 8, paper);
        _circle(81, 69, 4, solid);
        _line([32, 58, 58, 58], Colors.white.withValues(alpha: 0.35), 3);
      case Area.teal: // two chat bubbles
        _shadow(60, 102, 66);
        _bubble(20, 28, 58, 40, solid, tailLeft: true);
        _circle(38, 48, 3.2, paper);
        _circle(49, 48, 3.2, paper);
        _circle(60, 48, 3.2, paper);
        _bubble(48, 58, 54, 36, paper, tailLeft: false, border: line);
        _line([60, 72, 90, 72], _light);
        _line([60, 82, 80, 82], _light);
      case Area.indigo: // week grid with a clock
        _shadow(60, 102, 68);
        _rr(22, 28, 68, 62, 10, paper);
        _c.drawRRect(RRect.fromRectAndCorners(const Rect.fromLTWH(22, 28, 68, 14), topLeft: const Radius.circular(10), topRight: const Radius.circular(10)), _fill..color = solid);
        const cols = [0, 1, 2, 3];
        for (final i in cols) {
          for (var r = 0; r < 3; r++) {
            final on = (i + r * 2) % 3 == 0;
            _rr(29 + i * 14.5, 49 + r * 12.0, 11, 8, 2.5, on ? _light : line);
          }
        }
        _circle(86, 82, 17, solid);
        _circle(86, 82, 12.5, paper);
        _line([86, 82, 86, 74], _deep, 2.6);
        _line([86, 82, 92, 85], _deep, 2.6);
      case Area.coral: // megaphone
        _shadow(56, 102, 60);
        final horn = Path()
          ..moveTo(34, 52)
          ..lineTo(78, 30)
          ..lineTo(78, 86)
          ..lineTo(34, 68)
          ..close();
        _c.drawPath(horn, _fill..color = solid);
        _rr(22, 50, 16, 20, 6, _deep);
        _rr(76, 26, 8, 64, 4, _deep);
        _rr(36, 68, 10, 22, 4, _light);
        _line([92, 46, 100, 40], accent, 3.4);
        _line([94, 58, 104, 58], accent, 3.4);
        _line([92, 70, 100, 76], accent, 3.4);
      case Area.rose: // pinned note
        _shadow(60, 102, 62);
        _c.save();
        _c.translate(60, 62);
        _c.rotate(-0.07);
        _rr(-30, -30, 60, 64, 8, paper);
        _c.drawPath(Path()..addPolygon(const [Offset(30, 18), Offset(30, 34), Offset(14, 34)], true), _fill..color = line);
        _line([-20, -6, 18, -6], line);
        _line([-20, 6, 18, 6], line);
        _line([-20, 18, 4, 18], line);
        _c.restore();
        _circle(60, 30, 9, solid);
        _circle(57.5, 27.5, 3, Colors.white.withValues(alpha: 0.45));
        _line([60, 38, 60, 46], _deep, 2.6);
      case Area.clay: // a stack of books and a cup
        _shadow(56, 102, 70);
        _rr(22, 80, 58, 14, 4, solid);
        _rr(26, 83, 50, 3, 1.5, paper.withValues(alpha: 0.7));
        _rr(28, 64, 54, 14, 4, _light);
        _rr(32, 67, 6, 8, 2, solid);
        _rr(24, 48, 52, 14, 4, _deep);
        _rr(64, 48, 6, 14, 0, accent);
        _rr(78, 60, 22, 26, 6, paper);
        _c.drawArc(const Rect.fromLTWH(94, 64, 12, 14), -math.pi / 2, math.pi, false, _stroke..color = paper..strokeWidth = 3.4);
        _rr(78, 60, 22, 7, 3, solid);
        _line([84, 52, 86, 46, 83, 40], _light, 2.4);
        _line([93, 52, 95, 46, 92, 40], _light, 2.4);
      case Area.slate: // two people
        _shadow(60, 102, 70);
        _circle(78, 46, 12, _light);
        _c.drawRRect(RRect.fromRectAndCorners(const Rect.fromLTWH(60, 62, 38, 34), topLeft: const Radius.circular(18), topRight: const Radius.circular(18)), _fill..color = _light);
        _circle(46, 42, 15, solid);
        _c.drawRRect(RRect.fromRectAndCorners(const Rect.fromLTWH(22, 62, 48, 36), topLeft: const Radius.circular(22), topRight: const Radius.circular(22)), _fill..color = solid);
        _circle(41, 37, 4.5, Colors.white.withValues(alpha: 0.25));
      case Area.pine: // a little school
        _shadow(60, 102, 78);
        _rr(20, 58, 80, 38, 3, paper);
        _rr(18, 54, 84, 6, 2, solid);
        _rr(44, 38, 32, 58, 3, paper);
        _c.drawPath(Path()..addPolygon(const [Offset(40, 40), Offset(80, 40), Offset(60, 20)], true), _fill..color = solid);
        _circle(60, 50, 6, solid);
        _circle(60, 50, 4, paper);
        _line([60, 50, 60, 47], _deep, 1.6);
        _line([60, 50, 62.5, 51], _deep, 1.6);
        _c.drawRRect(RRect.fromRectAndCorners(const Rect.fromLTWH(53, 72, 14, 24), topLeft: const Radius.circular(7), topRight: const Radius.circular(7)), _fill..color = _deep);
        for (final x in [26.0, 84.0]) {
          _c.drawRRect(RRect.fromRectAndCorners(Rect.fromLTWH(x, 68, 10, 16), topLeft: const Radius.circular(5), topRight: const Radius.circular(5)), _fill..color = _light);
        }
        _line([60, 20, 60, 10], _deep, 1.8);
        _c.drawPath(Path()..addPolygon(const [Offset(60, 10), Offset(72, 13.5), Offset(60, 17)], true), _fill..color = accent);
    }
    canvas.restore();
  }

  void _star(double cx, double cy, double r, Color c) {
    final p = Path();
    for (var i = 0; i < 10; i++) {
      final a = -math.pi / 2 + i * math.pi / 5;
      final rr = i.isEven ? r : r * 0.45;
      final o = Offset(cx + math.cos(a) * rr, cy + math.sin(a) * rr);
      i == 0 ? p.moveTo(o.dx, o.dy) : p.lineTo(o.dx, o.dy);
    }
    _c.drawPath(p..close(), _fill..color = c);
  }

  void _bubble(double x, double y, double w, double h, Color c, {required bool tailLeft, Color? border}) {
    final body = Path()..addRRect(RRect.fromRectAndRadius(Rect.fromLTWH(x, y, w, h), const Radius.circular(14)));
    final tx = tailLeft ? x + 14 : x + w - 14;
    final tail = Path()
      ..moveTo(tx - 7, y + h - 2)
      ..lineTo(tx + (tailLeft ? -8 : 8), y + h + 10)
      ..lineTo(tx + 7, y + h - 2)
      ..close();
    final all = Path.combine(PathOperation.union, body, tail);
    _c.drawPath(all, _fill..color = c);
    if (border != null) _c.drawPath(all, _stroke..color = border..strokeWidth = 1.5);
  }

  @override
  bool shouldRepaint(_SpotPainter o) => o.area != area || o.picture != picture || o.solid != solid || o.paper != paper || o.dark != dark;
}
