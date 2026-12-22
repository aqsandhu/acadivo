import 'package:flutter/material.dart';

/// Brand colours + Material 3 themes (light/dark, English/Urdu).
class AppTheme {
  AppTheme._();

  static const Color seed = Color(0xFF0E7C66); // deep emerald
  static const Color success = Color(0xFF1E9E61);
  static const Color warning = Color(0xFFE08A00);
  static const Color danger = Color(0xFFD64545);
  static const Color info = Color(0xFF2F6FDE);
  static const String urduFont = 'NotoNastaliqUrdu';

  /// Line height for Urdu (Nastaliq) text.
  static const double urduLineHeight = 1.9;

  static ThemeData light(Locale locale) => _build(Brightness.light, locale);
  static ThemeData dark(Locale locale) => _build(Brightness.dark, locale);

  static ThemeData _build(Brightness b, Locale locale) {
    final scheme = ColorScheme.fromSeed(seedColor: seed, brightness: b);
    final urdu = locale.languageCode == 'ur';
    final base = ThemeData(useMaterial3: true, colorScheme: scheme, brightness: b);

    // Urdu: names, IDs, numbers and times stay in the clean Latin system font;
    // Urdu words fall back to Noto Nastaliq. Nastaliq needs much more vertical
    // room than Latin text, so lines are taller and the extra space is split
    // evenly above and below (deep Nastaliq descenders are not clipped).
    TextStyle? f(TextStyle? s) => urdu
        ? s?.copyWith(
            fontFamilyFallback: const [urduFont],
            height: urduLineHeight,
            letterSpacing: 0,
            leadingDistribution: TextLeadingDistribution.even,
          )
        : s;
    final t = base.textTheme;
    final text = TextTheme(
      displayLarge: f(t.displayLarge),
      displayMedium: f(t.displayMedium),
      displaySmall: f(t.displaySmall),
      headlineLarge: f(t.headlineLarge),
      headlineMedium: f(t.headlineMedium),
      headlineSmall: f(t.headlineSmall?.copyWith(fontWeight: FontWeight.w700)),
      titleLarge: f(t.titleLarge?.copyWith(fontWeight: FontWeight.w700)),
      titleMedium: f(t.titleMedium?.copyWith(fontWeight: FontWeight.w600)),
      titleSmall: f(t.titleSmall?.copyWith(fontWeight: FontWeight.w600)),
      bodyLarge: f(t.bodyLarge),
      bodyMedium: f(t.bodyMedium),
      bodySmall: f(t.bodySmall),
      labelLarge: f(t.labelLarge?.copyWith(fontWeight: FontWeight.w600)),
      labelMedium: f(t.labelMedium),
      labelSmall: f(t.labelSmall),
    );

    final radius = BorderRadius.circular(16);
    final fieldRadius = BorderRadius.circular(14);
    return base.copyWith(
      textTheme: text,
      scaffoldBackgroundColor: scheme.surface,
      appBarTheme: AppBarTheme(
        centerTitle: false,
        elevation: 0,
        scrolledUnderElevation: 1,
        backgroundColor: scheme.surface,
        foregroundColor: scheme.onSurface,
        titleTextStyle: text.titleLarge?.copyWith(color: scheme.onSurface, fontSize: urdu ? 18 : 20),
      ),
      cardTheme: CardThemeData(
        elevation: 0,
        margin: EdgeInsets.zero,
        color: scheme.surfaceContainerLow,
        shape: RoundedRectangleBorder(borderRadius: radius),
        clipBehavior: Clip.antiAlias,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: scheme.surfaceContainerHighest.withValues(alpha: 0.45),
        contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: urdu ? 16 : 14),
        // Field labels are placed by Latin metrics: a compact line box keeps
        // the small floating Urdu label inside the field instead of on its edge.
        labelStyle: urdu ? text.bodyLarge?.copyWith(height: 1.35, color: scheme.onSurfaceVariant) : null,
        floatingLabelStyle: urdu ? text.bodyLarge?.copyWith(height: 1.35, color: scheme.primary) : null,
        hintStyle: urdu ? text.bodyLarge?.copyWith(height: 1.35, color: scheme.onSurfaceVariant) : null,
        // Filled fields (Material 3): the label floats *inside* the field and
        // the focus line is drawn along the bottom edge.
        border: UnderlineInputBorder(borderRadius: fieldRadius, borderSide: BorderSide.none),
        enabledBorder: UnderlineInputBorder(borderRadius: fieldRadius, borderSide: BorderSide.none),
        disabledBorder: UnderlineInputBorder(borderRadius: fieldRadius, borderSide: BorderSide.none),
        focusedBorder: UnderlineInputBorder(
          borderRadius: fieldRadius,
          borderSide: BorderSide(color: scheme.primary, width: 2),
        ),
        errorBorder: UnderlineInputBorder(
          borderRadius: fieldRadius,
          borderSide: BorderSide(color: scheme.error, width: 1.5),
        ),
        focusedErrorBorder: UnderlineInputBorder(
          borderRadius: fieldRadius,
          borderSide: BorderSide(color: scheme.error, width: 2),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size.fromHeight(52),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: text.labelLarge?.copyWith(fontSize: 16),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size.fromHeight(48),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: text.labelLarge,
        ),
      ),
      textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(textStyle: text.labelLarge)),
      chipTheme: base.chipTheme.copyWith(
        labelStyle: text.labelMedium,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
      ),
      navigationBarTheme: NavigationBarThemeData(
        height: urdu ? 76 : 68,
        elevation: 2,
        backgroundColor: scheme.surfaceContainer,
        labelTextStyle: WidgetStatePropertyAll(text.labelSmall?.copyWith(fontSize: urdu ? 10.5 : 12)),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      dividerTheme: DividerThemeData(color: scheme.outlineVariant.withValues(alpha: 0.5), space: 1),
      listTileTheme: ListTileThemeData(
        shape: RoundedRectangleBorder(borderRadius: radius),
        titleTextStyle: text.titleSmall?.copyWith(color: scheme.onSurface, fontSize: 15),
        subtitleTextStyle: text.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        showDragHandle: true,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      ),
      dialogTheme: DialogThemeData(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22))),
      pageTransitionsTheme: const PageTransitionsTheme(builders: {
        TargetPlatform.android: FadeUpwardsPageTransitionsBuilder(), // cheap on old phones
        TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
      }),
    );
  }
}

/// Semantic tone used by chips and badges.
enum Tone { neutral, good, warn, bad, info }

extension ToneColor on Tone {
  Color color(ColorScheme s) => switch (this) {
        Tone.good => AppTheme.success,
        Tone.warn => AppTheme.warning,
        Tone.bad => AppTheme.danger,
        Tone.info => AppTheme.info,
        Tone.neutral => s.onSurfaceVariant,
      };
}

/// Maps API status strings (PRESENT, PAID, OVERDUE, PENDING…) to a tone.
Tone toneForStatus(String status) {
  switch (status.toUpperCase()) {
    case 'PRESENT' || 'PAID' || 'COMPLETED' || 'GRADED' || 'ACTIVE' || 'PASS' || 'ANSWERED' || 'SUBMITTED' || 'APPROVED':
      return Tone.good;
    case 'LATE' || 'PARTIAL' || 'PENDING' || 'IN_PROGRESS' || 'HALF_DAY' || 'LEAVE' || 'OPEN' || 'PAUSED' || 'TRIAL':
      return Tone.warn;
    case 'ABSENT' || 'UNPAID' || 'OVERDUE' || 'REJECTED' || 'FAIL' || 'SUSPENDED' || 'EXPIRED' || 'INACTIVE' || 'MISSING':
      return Tone.bad;
    default:
      return Tone.neutral;
  }
}
