/// The signature picture of Acadivo: a school under a sky that follows the
/// time of day (docs/DESIGN_SYSTEM.md, "Skyline hero"). Drawn in code, so it
/// costs no download and stays sharp on every screen.
///
/// Layers, back to front: sky + sun / moon and stars (still) · clouds (slow) ·
/// far domes, trees, school, wall (still) · paper kites (slow). The two still
/// layers sit in their own [RepaintBoundary]; the moving ones repaint about 12
/// times a second, only while visible, and never with reduced motion.
library;

import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';

import '../../core/motion.dart';

enum SkyPhase {
  dawn([Color(0xFF2F5D73), Color(0xFFC98B79), Color(0xFFF6C995)]),
  day([Color(0xFF0E6B66), Color(0xFF2C9A8A), Color(0xFFA5DBBF)]),
  dusk([Color(0xFF343A6B), Color(0xFFA05A78), Color(0xFFF0A565)]),
  night([Color(0xFF0A1C28), Color(0xFF123A43), Color(0xFF1D5751)]);

  const SkyPhase(this.sky);

  /// Sky gradient, top → bottom.
  final List<Color> sky;

  /// dawn 5–8, day 8–16, dusk 16–19, night otherwise (local time).
  static SkyPhase forHour(int hour) {
    if (hour >= 5 && hour < 8) return SkyPhase.dawn;
    if (hour >= 8 && hour < 16) return SkyPhase.day;
    if (hour >= 16 && hour < 19) return SkyPhase.dusk;
    return SkyPhase.night;
  }

  /// Fixes the phase (design review screenshots and tests only).
  static SkyPhase? debugOverride;

  static SkyPhase now() => debugOverride ?? forHour(DateTime.now().hour);

  bool get lit => this == SkyPhase.dusk || this == SkyPhase.night;
}

/// The picture. Fills its box; put text above it in a [Stack].
class SchoolSky extends StatefulWidget {
  const SchoolSky({
    super.key,
    this.phase,
    this.animate = true,
    this.scrim = true,
    this.ground = 0,
    this.dim = 0,
  });

  /// Defaults to the phase of the current hour.
  final SkyPhase? phase;

  /// Kites and clouds move (still never with reduced motion or when the
  /// widget's tickers are muted, e.g. on a hidden tab or under another page).
  final bool animate;

  /// Darkens the start side so white text on it stays readable (AA).
  final bool scrim;

  /// Height at the bottom covered by the page (the school stands on its edge).
  final double ground;

  /// 0–1: extra darkening (dark theme by day).
  final double dim;

  @override
  State<SchoolSky> createState() => _SchoolSkyState();
}

class _SchoolSkyState extends State<SchoolSky> with TickerProviderStateMixin {
  final _time = ValueNotifier<double>(0);
  Ticker? _ticker;
  Duration _last = Duration.zero;
  double _base = 0;

  void _sync() {
    final run = widget.animate && Motion.loops(context);
    if (run && _ticker == null) {
      _ticker = createTicker((elapsed) {
        // ~12 frames a second is plenty for a drifting cloud.
        if ((elapsed - _last).inMilliseconds < 80) return;
        _last = elapsed;
        _time.value = _base + elapsed.inMilliseconds / 1000;
      })
        ..start();
    } else if (!run && _ticker != null) {
      _base = _time.value;
      _last = Duration.zero;
      _ticker!.dispose();
      _ticker = null;
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  @override
  void didUpdateWidget(SchoolSky old) {
    super.didUpdateWidget(old);
    _sync();
  }

  @override
  void dispose() {
    _ticker?.dispose();
    _time.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // The dark theme keeps the night sky (same rule as the website), so it stays restful.
    final phase = widget.phase ??
        SkyPhase.debugOverride ??
        (Theme.of(context).brightness == Brightness.dark ? SkyPhase.night : SkyPhase.now());
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return ExcludeSemantics(
      child: ClipRect(
        child: Stack(fit: StackFit.expand, children: [
          RepaintBoundary(child: CustomPaint(painter: _SkyPainter(phase, rtl), isComplex: true)),
          if (phase != SkyPhase.night) CustomPaint(painter: _CloudPainter(phase, rtl, _time)),
          RepaintBoundary(
            child: CustomPaint(painter: _SkylinePainter(phase, rtl, widget.ground), isComplex: true, willChange: false),
          ),
          if (phase == SkyPhase.day || phase == SkyPhase.dawn) CustomPaint(painter: _KitePainter(rtl, widget.ground, _time)),
          if (widget.scrim || widget.dim > 0)
            DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: AlignmentDirectional.centerStart,
                  end: AlignmentDirectional.centerEnd,
                  colors: [
                    Colors.black.withValues(alpha: (widget.scrim ? 0.34 : 0) + widget.dim * 0.5),
                    Colors.black.withValues(alpha: (widget.scrim ? 0.12 : 0) + widget.dim * 0.5),
                    Colors.black.withValues(alpha: widget.dim * 0.5),
                  ],
                  stops: const [0, 0.5, 0.78],
                ),
              ),
            ),
        ]),
      ),
    );
  }
}

// ───────────────────────────── sky, sun, moon ─────────────────────────────

class _SkyPainter extends CustomPainter {
  _SkyPainter(this.phase, this.rtl);
  final SkyPhase phase;
  final bool rtl;

  @override
  void paint(Canvas canvas, Size size) {
    final r = Offset.zero & size;
    canvas.drawRect(
      r,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: phase.sky,
          stops: const [0, 0.55, 1],
        ).createShader(r),
    );
    if (rtl) {
      canvas.translate(size.width, 0);
      canvas.scale(-1, 1);
    }
    final w = size.width, h = size.height;
    void glow(Offset c, double radius, Color color) => canvas.drawCircle(
        c, radius, Paint()..shader = RadialGradient(colors: [color, color.withValues(alpha: 0)]).createShader(Rect.fromCircle(center: c, radius: radius)));
    switch (phase) {
      case SkyPhase.day:
        final c = Offset(w * 0.30, h * 0.24);
        glow(c, h * 0.60, const Color(0x66FFF3BE));
        canvas.drawCircle(c, h * 0.058, Paint()..color = const Color(0xFFFFF1B8));
      case SkyPhase.dawn:
        final c = Offset(w * 0.30, h * 0.66);
        glow(c, h * 0.75, const Color(0x88FFE2A8));
        canvas.drawCircle(c, h * 0.085, Paint()..color = const Color(0xFFFFEFC4));
      case SkyPhase.dusk:
        final c = Offset(w * 0.28, h * 0.68);
        glow(c, h * 0.8, const Color(0x99FFC078));
        canvas.drawCircle(c, h * 0.09, Paint()..color = const Color(0xFFFFD9A0));
      case SkyPhase.night:
        final rnd = math.Random(7);
        final star = Paint();
        for (var i = 0; i < 34; i++) {
          final p = Offset(rnd.nextDouble() * w, rnd.nextDouble() * h * 0.62);
          final big = i % 6 == 0;
          star.color = Colors.white.withValues(alpha: 0.35 + rnd.nextDouble() * 0.55);
          canvas.drawCircle(p, big ? 1.5 : 0.9, star);
          if (big) glow(p, 5, const Color(0x44FFFFFF));
        }
        final c = Offset(w * 0.50, h * 0.24);
        final rad = h * 0.085;
        glow(c, rad * 4, const Color(0x33FFE9A8));
        final moon = Path.combine(
          PathOperation.difference,
          Path()..addOval(Rect.fromCircle(center: c, radius: rad)),
          Path()..addOval(Rect.fromCircle(center: c + Offset(rad * 0.45, -rad * 0.28), radius: rad * 0.86)),
        );
        canvas.drawPath(moon, Paint()..color = const Color(0xFFFFF1C2));
    }
  }

  @override
  bool shouldRepaint(_SkyPainter o) => o.phase != phase || o.rtl != rtl;
}

// ───────────────────────────── clouds ─────────────────────────────

class _CloudPainter extends CustomPainter {
  _CloudPainter(this.phase, this.rtl, this.time) : super(repaint: time);
  final SkyPhase phase;
  final bool rtl;
  final ValueNotifier<double> time;

  static const _clouds = [
    // start x (0–1), y (0–1 of height), scale, speed (widths per second)
    (0.10, 0.17, 0.80, 0.0060),
    (0.52, 0.40, 0.52, 0.0085),
    (0.80, 0.12, 0.62, 0.0045),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    final color = switch (phase) {
      SkyPhase.dawn => const Color(0xFFFFEADB).withValues(alpha: 0.50),
      SkyPhase.dusk => const Color(0xFFFFD2C0).withValues(alpha: 0.30),
      _ => Colors.white.withValues(alpha: 0.62),
    };
    final paint = Paint()..color = color;
    final w = size.width, h = size.height;
    for (final (x0, y, s, v) in _clouds) {
      final span = w + 160;
      var x = ((x0 * w + time.value * v * w) % span) - 80;
      if (rtl) x = w - x;
      final u = 22.0 * s * (h / 200).clamp(0.8, 1.3);
      final c = Offset(x, y * h);
      final path = Path()
        ..addRRect(RRect.fromRectAndRadius(Rect.fromLTWH(c.dx - 2.2 * u, c.dy - 0.2 * u, 4.4 * u, 0.9 * u), Radius.circular(0.45 * u)))
        ..addOval(Rect.fromCircle(center: c + Offset(-0.8 * u, -0.25 * u), radius: 0.75 * u))
        ..addOval(Rect.fromCircle(center: c + Offset(0.45 * u, -0.5 * u), radius: 1.0 * u))
        ..addOval(Rect.fromCircle(center: c + Offset(1.4 * u, -0.1 * u), radius: 0.6 * u));
      canvas.drawPath(path, paint);
    }
  }

  @override
  bool shouldRepaint(_CloudPainter o) => o.phase != phase || o.rtl != rtl;
}

// ───────────────────────────── school skyline ─────────────────────────────

class _Palette {
  const _Palette({
    required this.far,
    required this.mid,
    required this.wall,
    required this.wallShade,
    required this.roof,
    required this.door,
    required this.window,
    required this.windowGlow,
    required this.tree,
    required this.treeLight,
    required this.trunk,
    required this.fence,
    required this.grass,
    required this.clock,
    required this.flag,
  });
  final Color far, mid, wall, wallShade, roof, door, window, tree, treeLight, trunk, fence, grass, clock, flag;
  final Color? windowGlow;

  static const _Palette day = _Palette(
    far: Color(0x38FFFFFF),
    mid: Color(0x660B5A4C),
    wall: Color(0xFFFFF9EC),
    wallShade: Color(0xFFECE1C9),
    roof: Color(0xFF0C5952),
    door: Color(0xFF0B4F4A),
    window: Color(0xFF2B8375),
    windowGlow: null,
    tree: Color(0xFF0F6B50),
    treeLight: Color(0xFF2F9C72),
    trunk: Color(0xFF6E4A2E),
    fence: Color(0xFFF6EDD8),
    grass: Color(0xFF1B7A5A),
    clock: Color(0xFFFFFFFF),
    flag: Color(0xFFF8A71B),
  );
  static const _Palette dawn = _Palette(
    far: Color(0x4D355B72),
    mid: Color(0x80305D66),
    wall: Color(0xFFFCE9D6),
    wallShade: Color(0xFFE6C7AE),
    roof: Color(0xFF35506A),
    door: Color(0xFF274B4F),
    window: Color(0xFF4A7A7C),
    windowGlow: null,
    tree: Color(0xFF265D55),
    treeLight: Color(0xFF4F8F78),
    trunk: Color(0xFF5E4230),
    fence: Color(0xFFF3DCC6),
    grass: Color(0xFF3B7262),
    clock: Color(0xFFFFF7EA),
    flag: Color(0xFFF8A71B),
  );
  static const _Palette dusk = _Palette(
    far: Color(0x593A2F5E),
    mid: Color(0x8C3B2F58),
    wall: Color(0xFFC9A3A0),
    wallShade: Color(0xFFA47F88),
    roof: Color(0xFF2B2D58),
    door: Color(0xFF2B2447),
    window: Color(0xFFFFD27A),
    windowGlow: Color(0x55FFC766),
    tree: Color(0xFF2E2B50),
    treeLight: Color(0xFF4A3F66),
    trunk: Color(0xFF2A2140),
    fence: Color(0xFFB48E94),
    grass: Color(0xFF3A3257),
    clock: Color(0xFFFFE9B8),
    flag: Color(0xFFF8A71B),
  );
  static const _Palette night = _Palette(
    far: Color(0x40081A22),
    mid: Color(0x80091D24),
    wall: Color(0xFF24505A),
    wallShade: Color(0xFF1A3F49),
    roof: Color(0xFF1B4852),
    door: Color(0xFF0B2229),
    window: Color(0xFFFFCB62),
    windowGlow: Color(0x66FFC04D),
    tree: Color(0xFF0C2A2B),
    treeLight: Color(0xFF14393A),
    trunk: Color(0xFF081C1F),
    fence: Color(0xFF1D4650),
    grass: Color(0xFF0F3032),
    clock: Color(0xFFFFE7A6),
    flag: Color(0xFFE0A030),
  );

  static _Palette of(SkyPhase p) => switch (p) {
        SkyPhase.dawn => dawn,
        SkyPhase.day => day,
        SkyPhase.dusk => dusk,
        SkyPhase.night => night,
      };
}

/// Scale of the scene: drawn for a ~205 px tall header, and the school never
/// takes more than about half of the width (the start side belongs to the text).
double _sceneScale(double w, double h) => math.min((h / 205).clamp(0.72, 1.2), w * 0.46 / 204);

/// Fraction of the width, from the start side, that stays free of the school
/// (text on the sky should end before it).
const double kSkyTextWidth = 0.47;

class _SkylinePainter extends CustomPainter {
  _SkylinePainter(this.phase, this.rtl, this.ground);
  final SkyPhase phase;
  final bool rtl;
  final double ground;

  @override
  void paint(Canvas canvas, Size size) {
    final pal = _Palette.of(phase);
    final w = size.width;
    final h = size.height - ground;
    // Drawn for a ~210 px tall header; scales gently with the box.
    final k = _sceneScale(w, h);
    canvas.save();
    if (rtl) {
      canvas.translate(w, 0);
      canvas.scale(-1, 1);
    }
    // From here: x grows to the right, y is measured UP from the ground line.
    canvas.translate(0, h);
    canvas.scale(k, -k);
    final ww = w / k;

    final fill = Paint()..isAntiAlias = true;
    void rect(double x, double y, double rw, double rh, Color c) => canvas.drawRect(Rect.fromLTWH(x, y, rw, rh), fill..color = c);
    Path arch(double cx, double y, double aw, double ah) {
      final r = aw / 2;
      return Path()
        ..moveTo(cx - r, y)
        ..lineTo(cx - r, y + ah - r)
        ..arcToPoint(Offset(cx + r, y + ah - r), radius: Radius.circular(r), clockwise: false)
        ..lineTo(cx + r, y)
        ..close();
    }

    // ── far: domes, a minaret and roofs (translucent) ──
    final far = Path();
    void block(double x, double bw, double bh) => far.addRect(Rect.fromLTWH(x, 0, bw, bh));
    void dome(double cx, double base, double r) {
      far.addRect(Rect.fromLTWH(cx - r, 0, r * 2, base));
      far.addOval(Rect.fromCircle(center: Offset(cx, base), radius: r));
      far.addRect(Rect.fromLTWH(cx - 0.8, base + r, 1.6, r * 0.5));
    }

    block(-4, 40, 30);
    block(30, 26, 44);
    dome(84, 40, 20);
    far.addRect(const Rect.fromLTWH(112, 0, 6, 82)); // minaret
    far.addOval(Rect.fromCircle(center: const Offset(115, 82), radius: 5));
    far.addRect(const Rect.fromLTWH(110, 60, 10, 3));
    block(124, 34, 34);
    block(150, 22, 52);
    dome(ww * 0.52, 30, 13);
    block(ww * 0.52 + 16, 60, 26);
    block(ww - 70, 50, 38);
    block(ww - 26, 40, 58);
    canvas.drawPath(far, fill..color = pal.far);

    // ── mid: soft tree line behind the school ──
    final mid = Path();
    for (var x = -10.0; x < ww + 30; x += 34) {
      final r = 17 + ((x * 7) % 9);
      mid.addOval(Rect.fromCircle(center: Offset(x, 16 + (x % 11)), radius: r));
    }
    mid.addRect(Rect.fromLTWH(0, 0, ww, 16));
    canvas.drawPath(mid, fill..color = pal.mid);

    // ── the school, on the end side ──
    const sw = 204.0; // school width
    final sx = ww - sw - 8;

    void tree(double x, double height, double r) {
      rect(x - 2, 0, 4, height - r * 0.6, pal.trunk);
      canvas.drawCircle(Offset(x, height - r * 0.2), r, fill..color = pal.tree);
      canvas.drawCircle(Offset(x - r * 0.42, height - r * 0.62), r * 0.62, fill..color = pal.tree);
      canvas.drawCircle(Offset(x + r * 0.46, height - r * 0.7), r * 0.55, fill..color = pal.tree);
      canvas.drawCircle(Offset(x - r * 0.25, height + r * 0.12), r * 0.5, fill..color = pal.treeLight);
    }

    void cypress(double x, double height, double cw) {
      rect(x - 1.5, 0, 3, 10, pal.trunk);
      final p = Path()
        ..moveTo(x, height)
        ..quadraticBezierTo(x + cw, height * 0.45, x + cw * 0.55, 8)
        ..lineTo(x - cw * 0.55, 8)
        ..quadraticBezierTo(x - cw, height * 0.45, x, height)
        ..close();
      canvas.drawPath(p, fill..color = pal.tree);
    }

    // Trees beside and behind the building.
    tree(sx - 20, 50, 18);
    cypress(sx - 2, 60, 8);
    tree(sx + sw + 14, 46, 18);

    canvas.save();
    canvas.translate(sx, 0);

    // Wings.
    rect(0, 0, sw, 60, pal.wall);
    rect(0, 0, sw, 9, pal.wallShade); // plinth
    rect(-3, 58, sw + 6, 6, pal.roof); // roof line
    rect(-3, 56, sw + 6, 2, pal.wallShade);

    // Centre block.
    const cx = sw / 2;
    rect(cx - 35, 0, 70, 86, pal.wall);
    rect(cx - 35, 0, 70, 9, pal.wallShade);
    rect(cx - 39, 84, 78, 6, pal.roof);
    rect(cx - 39, 82, 78, 2, pal.wallShade);
    // Low pediment over the centre block.
    canvas.drawPath(
        Path()
          ..moveTo(cx - 37, 90)
          ..lineTo(cx, 101)
          ..lineTo(cx + 37, 90)
          ..close(),
        fill..color = pal.roof);
    canvas.drawPath(
        Path()
          ..moveTo(cx - 29, 90)
          ..lineTo(cx, 98.5)
          ..lineTo(cx + 29, 90)
          ..close(),
        fill..color = pal.wall);
    // Side shade of the centre block for a little depth.
    rect(cx + 31, 9, 4, 73, pal.wallShade);

    // Clock tower.
    rect(cx - 16, 90, 32, 36, pal.wall);
    rect(cx + 12, 90, 4, 36, pal.wallShade);
    rect(cx - 19, 90, 38, 2.5, pal.roof);
    rect(cx - 19, 124, 38, 4, pal.roof);
    // Domed cap with a marigold finial (same as the website's school).
    final cap = Path()
      ..moveTo(cx - 15, 128)
      ..quadraticBezierTo(cx - 15, 146, cx, 152)
      ..quadraticBezierTo(cx + 15, 146, cx + 15, 128)
      ..close();
    canvas.drawPath(cap, fill..color = pal.roof);
    rect(cx - 0.9, 152, 1.8, 11, pal.roof);
    canvas.drawCircle(const Offset(cx, 164.5), 2.6, fill..color = pal.flag);
    // Clock.
    if (pal.windowGlow != null) canvas.drawCircle(const Offset(cx, 108), 14, fill..color = pal.windowGlow!);
    canvas.drawCircle(const Offset(cx, 108), 10, fill..color = pal.roof);
    canvas.drawCircle(const Offset(cx, 108), 8, fill..color = pal.clock);
    final hand = Paint()
      ..color = pal.door
      ..strokeWidth = 1.5
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(const Offset(cx, 108), const Offset(cx, 113.5), hand);
    canvas.drawLine(const Offset(cx, 108), const Offset(cx + 3.8, 106), hand);

    // Windows (arched). Lit ones glow at dusk and night.
    void window(double wx, double wy, double aw, double ah, {bool lit = true}) {
      final glow = pal.windowGlow;
      if (glow != null && lit) {
        canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(wx - aw / 2 - 3, wy - 3, aw + 6, ah + 6), const Radius.circular(8)), fill..color = glow);
      }
      final dark = glow != null && !lit;
      canvas.drawPath(arch(wx, wy, aw, ah), fill..color = dark ? pal.door : pal.window);
      // Sill and a mullion.
      rect(wx - aw / 2 - 1.5, wy - 2, aw + 3, 2, pal.wallShade);
      if (!dark) rect(wx - 0.5, wy, 1, ah - aw / 2, pal.wall.withValues(alpha: glow == null ? 0.55 : 0.35));
    }

    var i = 0;
    for (final wx in [14.0, 34.0, 54.0, sw - 54, sw - 34, sw - 14]) {
      window(wx, 20, 11, 25, lit: i++ % 3 != 1);
    }
    window(cx - 19, 52, 10, 22);
    window(cx + 19, 52, 10, 22, lit: false);
    window(cx, 56, 10, 20);

    // Door with steps.
    canvas.drawPath(arch(cx, 0, 30, 42), fill..color = pal.wallShade);
    canvas.drawPath(arch(cx, 0, 24, 38), fill..color = pal.door);
    canvas.drawArc(Rect.fromCircle(center: const Offset(cx, 26), radius: 9.5), 0, math.pi, true, fill..color = pal.windowGlow == null ? pal.flag : pal.window);
    rect(cx - 0.6, 0, 1.2, 26, pal.wall.withValues(alpha: 0.35));
    canvas.drawCircle(const Offset(cx + 4, 14), 1.1, fill..color = pal.flag);
    canvas.restore();

    // ── boundary wall with pillars, open at the gate ──
    final gateL = sx + cx - 26, gateR = sx + cx + 26;
    void wallRun(double from, double to) {
      if (to <= from) return;
      rect(from, 0, to - from, 13, pal.fence);
      rect(from, 11, to - from, 2.5, pal.wallShade);
      for (var x = from; x <= to - 5; x += 24) {
        rect(x, 0, 5, 18, pal.fence);
        rect(x - 1, 17, 7, 2.5, pal.wallShade);
      }
    }

    wallRun(sx - 22, gateL);
    wallRun(gateR, ww + 10);
    // Gate pillars with lamps.
    for (final gx in [gateL - 3, gateR - 3]) {
      rect(gx, 0, 7, 24, pal.fence);
      rect(gx - 1.5, 23, 10, 3, pal.wallShade);
      if (pal.windowGlow != null) canvas.drawCircle(Offset(gx + 3.5, 30), 7, fill..color = pal.windowGlow!);
      canvas.drawCircle(Offset(gx + 3.5, 29.5), 3, fill..color = phase.lit ? pal.window : pal.clock);
    }
    // Path to the door and grass.
    rect(-10, -2, ww + 20, 4, pal.grass);
    rect(gateL + 4, -2, gateR - gateL - 8, 4, pal.wallShade);

    canvas.restore();
  }

  @override
  bool shouldRepaint(_SkylinePainter o) => o.phase != phase || o.rtl != rtl || o.ground != ground;
}

// ───────────────────────────── kites ─────────────────────────────

class _KitePainter extends CustomPainter {
  _KitePainter(this.rtl, this.ground, this.time) : super(repaint: time);
  final bool rtl;
  final double ground;
  final ValueNotifier<double> time;

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height - ground;
    final k = _sceneScale(w, h);
    canvas.save();
    if (rtl) {
      canvas.translate(w, 0);
      canvas.scale(-1, 1);
    }
    final t = time.value;
    _kite(canvas, Offset(w * 0.44 + math.sin(t * 0.55) * 5 * k, h * 0.30 + math.cos(t * 0.4) * 3 * k), 12 * k,
        -0.30 + math.sin(t * 0.7) * 0.10, const Color(0xFFF8A71B), const Color(0xFFE2572B), Offset(w * 0.40, h * 0.97), t);
    _kite(canvas, Offset(w * 0.16 + math.sin(t * 0.45 + 2) * 4 * k, h * 0.50 + math.cos(t * 0.5 + 1) * 3 * k), 9 * k,
        0.28 + math.sin(t * 0.6 + 1) * 0.10, const Color(0xFFEF6F8E), const Color(0xFFFFF3D6), Offset(w * 0.34, h * 0.97), t + 3);
    canvas.restore();
  }

  void _kite(Canvas canvas, Offset c, double s, double angle, Color a, Color b, Offset anchor, double t) {
    // String down to the school yard.
    final line = Paint()
      ..color = Colors.white.withValues(alpha: 0.55)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.8;
    final mid = Offset((c.dx + anchor.dx) / 2 + 14, (c.dy + anchor.dy) / 2 + 18);
    canvas.drawPath(
        Path()
          ..moveTo(c.dx, c.dy)
          ..quadraticBezierTo(mid.dx, mid.dy, anchor.dx, anchor.dy),
        line);
    canvas.save();
    canvas.translate(c.dx, c.dy);
    canvas.rotate(angle);
    final top = Offset(0, -s), right = Offset(s * 0.72, -s * 0.12), bottom = Offset(0, s * 1.05), left = Offset(-s * 0.72, -s * 0.12);
    final fill = Paint()..color = a;
    canvas.drawPath(Path()..addPolygon([top, right, bottom, left], true), fill);
    canvas.drawPath(Path()..addPolygon([top, right, Offset(0, -s * 0.12)], true), fill..color = b.withValues(alpha: 0.9));
    canvas.drawPath(Path()..addPolygon([left, Offset(0, -s * 0.12), bottom], true), fill..color = Colors.black.withValues(alpha: 0.10));
    // Tail with two bows.
    final tail = Path()..moveTo(0, s * 1.05);
    final sway = math.sin(t * 1.3) * s * 0.35;
    tail.cubicTo(sway, s * 1.6, -sway, s * 2.1, sway * 0.6, s * 2.7);
    canvas.drawPath(tail, line..color = a.withValues(alpha: 0.9)..strokeWidth = 1.2);
    canvas.drawCircle(Offset(sway * 0.35, s * 1.75), s * 0.13, fill..color = b);
    canvas.drawCircle(Offset(-sway * 0.2, s * 2.25), s * 0.11, fill..color = a);
    canvas.restore();
  }

  @override
  bool shouldRepaint(_KitePainter o) => o.rtl != rtl || o.ground != ground;
}
