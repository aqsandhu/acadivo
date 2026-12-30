/// The "School day" look (docs/DESIGN_SYSTEM.md): restful pine-tinted neutrals,
/// one pine main action, white cards on mist, Lexend + Figtree, Noto Nastaliq
/// for Urdu. Colours are the same tokens as the website's `globals.css`.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'areas.dart';
import 'motion.dart';

export 'areas.dart';
export 'motion.dart';

/// Brand colours + Material 3 themes (light/dark, English/Urdu).
class AppTheme {
  AppTheme._();

  /// Pine: the one main action per screen.
  static const Color seed = Color(0xFF106A52);

  /// Brand accent (logo stroke, small highlights). Never body text.
  static const Color marigold = Color(0xFFF8A71B);

  // State colours that read on both mist and night cards. For text prefer
  // `Tone.x.color(scheme)`, which picks the AA "ink" shade of the brightness.
  static const Color success = Color(0xFF1F8F52);
  static const Color warning = Color(0xFFDF870C);
  static const Color danger = Color(0xFFD2443A);
  static const Color info = Color(0xFF2F7FD6);

  static const String headingFont = 'Lexend';
  static const String bodyFont = 'Figtree';
  static const String urduFont = 'NotoNastaliqUrdu';

  /// Line height for Urdu (Nastaliq) text.
  static const double urduLineHeight = 1.9;

  // Shape scale.
  static const double cardRadius = 20;
  static const double fieldRadius = 14;
  static const double tileRadius = 14;

  static ThemeData light(Locale locale) => _build(Brightness.light, locale);
  static ThemeData dark(Locale locale) => _build(Brightness.dark, locale);

  static const ColorScheme _lightScheme = ColorScheme(
    brightness: Brightness.light,
    primary: Color(0xFF106A52),
    onPrimary: Colors.white,
    primaryContainer: Color(0xFFDFF1E9),
    onPrimaryContainer: Color(0xFF0D5441),
    secondary: Color(0xFF3F6B5E),
    onSecondary: Colors.white,
    secondaryContainer: Color(0xFFDCEEE6),
    onSecondaryContainer: Color(0xFF173F33),
    tertiary: Color(0xFFB4650A),
    onTertiary: Colors.white,
    tertiaryContainer: Color(0xFFFCEBCB),
    onTertiaryContainer: Color(0xFF5C3A05),
    error: Color(0xFFC73329),
    onError: Colors.white,
    errorContainer: Color(0xFFFBE4E1),
    onErrorContainer: Color(0xFF8E1F17),
    surface: Color(0xFFF4F8F6), // mist
    onSurface: Color(0xFF132522), // ink
    onSurfaceVariant: Color(0xFF566763),
    surfaceDim: Color(0xFFE3EAE7),
    surfaceBright: Color(0xFFFFFFFF),
    surfaceContainerLowest: Color(0xFFFFFFFF), // card
    surfaceContainerLow: Color(0xFFFFFFFF),
    surfaceContainer: Color(0xFFFFFFFF),
    surfaceContainerHigh: Color(0xFFFFFFFF), // popover
    surfaceContainerHighest: Color(0xFFEBF1EE), // muted
    outline: Color(0xFF8A9D97),
    outlineVariant: Color(0xFFDCE5E1), // hairline
    shadow: Color(0xFF0B3B2E),
    scrim: Color(0xFF0A1C18),
    inverseSurface: Color(0xFF1B2F2B),
    onInverseSurface: Color(0xFFEAF0ED),
    inversePrimary: Color(0xFF4FC495),
    surfaceTint: Colors.transparent,
  );

  static const ColorScheme _darkScheme = ColorScheme(
    brightness: Brightness.dark,
    primary: Color(0xFF4FC495),
    onPrimary: Color(0xFF071D17),
    primaryContainer: Color(0xFF17382E),
    onPrimaryContainer: Color(0xFFBFEBD8),
    secondary: Color(0xFF8FBFAE),
    onSecondary: Color(0xFF0C1D19),
    secondaryContainer: Color(0xFF1F3A33),
    onSecondaryContainer: Color(0xFFCFE8DE),
    tertiary: Color(0xFFF3B13F),
    onTertiary: Color(0xFF2B1A02),
    tertiaryContainer: Color(0xFF3D2E12),
    onTertiaryContainer: Color(0xFFF9DDA6),
    error: Color(0xFFE76D5F),
    onError: Color(0xFF2A0906),
    errorContainer: Color(0xFF4A1C17),
    onErrorContainer: Color(0xFFF9C9C3),
    surface: Color(0xFF0E1614),
    onSurface: Color(0xFFEAF0ED),
    onSurfaceVariant: Color(0xFFA0B0AA),
    surfaceDim: Color(0xFF0A110F),
    surfaceBright: Color(0xFF222D2B),
    surfaceContainerLowest: Color(0xFF0A110F),
    surfaceContainerLow: Color(0xFF15201E), // card
    surfaceContainer: Color(0xFF15201E),
    surfaceContainerHigh: Color(0xFF1B2725), // popover
    surfaceContainerHighest: Color(0xFF222D2B), // muted
    outline: Color(0xFF5A6B66),
    outlineVariant: Color(0xFF2A3734),
    shadow: Colors.black,
    scrim: Colors.black,
    inverseSurface: Color(0xFFEAF0ED),
    onInverseSurface: Color(0xFF132522),
    inversePrimary: Color(0xFF106A52),
    surfaceTint: Colors.transparent,
  );

  /// Card colour of [scheme] (white on mist; a step above the page at night).
  static Color cardColor(ColorScheme scheme) =>
      scheme.brightness == Brightness.dark ? scheme.surfaceContainerLow : scheme.surfaceContainerLowest;

  /// The one soft pine-tinted card shadow (none at night: hairline only).
  static List<BoxShadow> cardShadow(ColorScheme scheme) => scheme.brightness == Brightness.dark
      ? const []
      : const [BoxShadow(color: Color(0x120B3B2E), blurRadius: 14, offset: Offset(0, 3))];

  static ThemeData _build(Brightness b, Locale locale) {
    final dark = b == Brightness.dark;
    final scheme = dark ? _darkScheme : _lightScheme;
    final urdu = locale.languageCode == 'ur';
    final base = ThemeData(useMaterial3: true, colorScheme: scheme, brightness: b, fontFamily: bodyFont);
    final card = cardColor(scheme);

    // Urdu: names, IDs, numbers and times stay in the Latin faces (Figtree /
    // Lexend); Urdu words fall back to Noto Nastaliq. Nastaliq needs much more
    // vertical room than Latin text, so lines are taller and the extra space is
    // split evenly above and below (deep descenders are not clipped), and small
    // sizes go one step up.
    TextStyle s(String family, double size, FontWeight w, {double height = 1.4}) {
      final st = TextStyle(
        fontFamily: family,
        fontSize: urdu && size <= 16 ? size + 1 : size,
        fontWeight: w,
        height: height,
        letterSpacing: 0,
        color: scheme.onSurface,
        // English app too: an Urdu name, subject or message is drawn in Nastaliq like everywhere
        // else in the product, not in whatever Arabic face the phone happens to have.
        fontFamilyFallback: const [urduFont],
      );
      return urdu ? st.copyWith(height: urduLineHeight, leadingDistribution: TextLeadingDistribution.even) : st;
    }

    const semi = FontWeight.w600;
    final text = TextTheme(
      displayLarge: s(headingFont, 40, semi, height: 1.15),
      displayMedium: s(headingFont, 34, semi, height: 1.15),
      displaySmall: s(headingFont, 28, semi, height: 1.2),
      headlineLarge: s(headingFont, 28, semi, height: 1.2),
      headlineMedium: s(headingFont, 26, semi, height: 1.2),
      headlineSmall: s(headingFont, 22, semi, height: 1.25),
      titleLarge: s(headingFont, 20, semi, height: 1.25),
      titleMedium: s(headingFont, 16, semi, height: 1.3),
      titleSmall: s(bodyFont, 15, semi, height: 1.35),
      bodyLarge: s(bodyFont, 16, FontWeight.w400, height: 1.45),
      bodyMedium: s(bodyFont, 15, FontWeight.w400, height: 1.45),
      bodySmall: s(bodyFont, 13, FontWeight.w400).copyWith(color: scheme.onSurfaceVariant),
      labelLarge: s(headingFont, 15, semi, height: 1.25),
      labelMedium: s(bodyFont, 13, semi, height: 1.3),
      labelSmall: s(bodyFont, 12, semi, height: 1.3),
    );

    final cardShape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(cardRadius),
      side: BorderSide(color: scheme.outlineVariant),
    );
    final field = BorderRadius.circular(fieldRadius);
    OutlineInputBorder border(Color c, [double w = 1]) =>
        OutlineInputBorder(borderRadius: field, borderSide: BorderSide(color: c, width: w));
    // Field labels are placed by Latin metrics: a compact line box keeps the
    // small floating Urdu label on the field's edge instead of across it.
    TextStyle labelStyle(Color c) => text.bodyLarge!.copyWith(height: urdu ? 1.35 : null, color: c);
    final buttonShape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(fieldRadius));
    final buttonText = text.labelLarge!.copyWith(fontSize: urdu ? 17 : 16, height: urdu ? 1.7 : 1.25);
    final areas = dark ? AreaColors.dark : AreaColors.light;

    return base.copyWith(
      textTheme: text,
      primaryTextTheme: text,
      extensions: [areas],
      scaffoldBackgroundColor: scheme.surface,
      canvasColor: scheme.surface,
      splashFactory: InkSparkle.splashFactory,
      splashColor: scheme.primary.withValues(alpha: 0.08),
      highlightColor: scheme.primary.withValues(alpha: 0.05),
      appBarTheme: AppBarTheme(
        centerTitle: false,
        elevation: 0,
        scrolledUnderElevation: 0,
        backgroundColor: scheme.surface,
        surfaceTintColor: Colors.transparent,
        foregroundColor: scheme.onSurface,
        systemOverlayStyle: dark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark,
        shape: Border(bottom: BorderSide(color: scheme.outlineVariant.withValues(alpha: 0))),
        titleTextStyle: text.titleLarge?.copyWith(fontSize: urdu ? 19 : 20),
      ),
      cardTheme: CardThemeData(
        elevation: dark ? 0 : 1.5,
        shadowColor: const Color(0x330B3B2E),
        surfaceTintColor: Colors.transparent,
        margin: EdgeInsets.zero,
        color: card,
        shape: cardShape,
        clipBehavior: Clip.antiAlias,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: card,
        isDense: false,
        // Urdu: more room on top, so the floating label on the border and the tall
        // Nastaliq letters of the value do not touch.
        contentPadding: urdu ? const EdgeInsets.fromLTRB(16, 22, 16, 12) : const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
        labelStyle: labelStyle(scheme.onSurfaceVariant),
        floatingLabelStyle: labelStyle(scheme.primary).copyWith(fontWeight: FontWeight.w600),
        hintStyle: labelStyle(scheme.onSurfaceVariant.withValues(alpha: 0.75)),
        helperStyle: text.bodySmall,
        errorStyle: text.bodySmall?.copyWith(color: scheme.error),
        errorMaxLines: 3,
        helperMaxLines: 3,
        prefixIconColor: scheme.onSurfaceVariant,
        suffixIconColor: scheme.onSurfaceVariant,
        border: border(scheme.outline.withValues(alpha: 0.55)),
        enabledBorder: border(scheme.outline.withValues(alpha: 0.55)),
        disabledBorder: border(scheme.outlineVariant),
        focusedBorder: border(scheme.primary, 2),
        errorBorder: border(scheme.error, 1.5),
        focusedErrorBorder: border(scheme.error, 2),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size.fromHeight(52),
          padding: const EdgeInsets.symmetric(horizontal: 20),
          shape: buttonShape,
          textStyle: buttonText,
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          minimumSize: const Size.fromHeight(52),
          elevation: 0,
          backgroundColor: scheme.primary,
          foregroundColor: scheme.onPrimary,
          shape: buttonShape,
          textStyle: buttonText,
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size.fromHeight(48),
          padding: const EdgeInsets.symmetric(horizontal: 18),
          foregroundColor: scheme.primary,
          backgroundColor: card,
          side: BorderSide(color: scheme.outline.withValues(alpha: 0.6)),
          shape: buttonShape,
          textStyle: buttonText.copyWith(fontSize: urdu ? 16 : 15),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          minimumSize: const Size(44, 44),
          shape: buttonShape,
          textStyle: buttonText.copyWith(fontSize: urdu ? 15 : 14),
        ),
      ),
      iconButtonTheme: IconButtonThemeData(style: IconButton.styleFrom(minimumSize: const Size(44, 44))),
      floatingActionButtonTheme: FloatingActionButtonThemeData(
        backgroundColor: scheme.primary,
        foregroundColor: scheme.onPrimary,
        elevation: 3,
        highlightElevation: 4,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        extendedTextStyle: buttonText.copyWith(fontSize: urdu ? 16 : 15),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: card,
        selectedColor: scheme.primary,
        disabledColor: scheme.surfaceContainerHighest,
        checkmarkColor: scheme.onPrimary,
        deleteIconColor: scheme.onSurfaceVariant,
        surfaceTintColor: Colors.transparent,
        side: WidgetStateBorderSide.resolveWith((st) => BorderSide(
            color: st.contains(WidgetState.selected) ? scheme.primary : scheme.outline.withValues(alpha: 0.5))),
        shape: const StadiumBorder(),
        padding: EdgeInsets.symmetric(horizontal: 6, vertical: urdu ? 2 : 6),
        // The colour follows the chip's state (selected chips are solid pine).
        labelStyle: text.labelMedium!.copyWith(
          fontSize: urdu ? 14 : 13.5,
          height: urdu ? 1.7 : 1.3,
          color: WidgetStateColor.resolveWith((st) => st.contains(WidgetState.selected)
              ? scheme.onPrimary
              : st.contains(WidgetState.disabled)
                  ? scheme.onSurfaceVariant
                  : scheme.onSurface),
        ),
        secondaryLabelStyle: text.labelMedium?.copyWith(fontSize: urdu ? 14 : 13.5, height: urdu ? 1.7 : 1.3, color: scheme.onPrimary),
        showCheckmark: false,
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: ButtonStyle(
          minimumSize: const WidgetStatePropertyAll(Size(56, 44)),
          shape: const WidgetStatePropertyAll(StadiumBorder()),
          side: WidgetStatePropertyAll(BorderSide(color: scheme.outline.withValues(alpha: 0.5))),
          backgroundColor: WidgetStateProperty.resolveWith(
              (st) => st.contains(WidgetState.selected) ? scheme.primary : card),
          foregroundColor: WidgetStateProperty.resolveWith(
              (st) => st.contains(WidgetState.selected) ? scheme.onPrimary : scheme.onSurface),
          textStyle: WidgetStatePropertyAll(text.labelMedium?.copyWith(fontSize: urdu ? 14 : 13.5, height: urdu ? 1.7 : 1.3)),
        ),
      ),
      tabBarTheme: TabBarThemeData(
        // Pill tabs: the chosen tab is a soft pine capsule.
        indicatorSize: TabBarIndicatorSize.tab,
        dividerColor: Colors.transparent,
        indicator: BoxDecoration(color: scheme.primaryContainer, borderRadius: BorderRadius.circular(999)),
        indicatorColor: Colors.transparent,
        labelColor: scheme.onPrimaryContainer,
        unselectedLabelColor: scheme.onSurfaceVariant,
        labelStyle: text.labelLarge?.copyWith(fontSize: urdu ? 15 : 14, height: urdu ? 1.7 : 1.25),
        unselectedLabelStyle:
            text.labelLarge?.copyWith(fontSize: urdu ? 15 : 14, height: urdu ? 1.7 : 1.25, fontWeight: FontWeight.w500),
        labelPadding: const EdgeInsets.symmetric(horizontal: 14),
        splashFactory: NoSplash.splashFactory,
        overlayColor: const WidgetStatePropertyAll(Colors.transparent),
      ),
      navigationBarTheme: NavigationBarThemeData(
        height: urdu ? 80 : 68,
        elevation: 0,
        backgroundColor: card,
        surfaceTintColor: Colors.transparent,
        shadowColor: Colors.transparent,
        indicatorColor: areas.of(Area.pine).soft,
        indicatorShape: const StadiumBorder(),
        iconTheme: WidgetStateProperty.resolveWith((st) => IconThemeData(
            size: 24, color: st.contains(WidgetState.selected) ? scheme.primary : scheme.onSurfaceVariant)),
        labelTextStyle: WidgetStateProperty.resolveWith((st) => text.labelSmall!.copyWith(
              fontSize: urdu ? 13 : 12,
              height: urdu ? 1.6 : 1.2,
              fontWeight: st.contains(WidgetState.selected) ? FontWeight.w700 : FontWeight.w500,
              color: st.contains(WidgetState.selected) ? scheme.onSurface : scheme.onSurfaceVariant,
            )),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: scheme.inverseSurface,
        contentTextStyle: text.bodyMedium?.copyWith(color: scheme.onInverseSurface, fontWeight: FontWeight.w500),
        actionTextColor: scheme.inversePrimary,
        elevation: 3,
        insetPadding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
      dividerTheme: DividerThemeData(color: scheme.outlineVariant, space: 1, thickness: 1),
      listTileTheme: ListTileThemeData(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(fieldRadius)),
        iconColor: scheme.onSurfaceVariant,
        minVerticalPadding: 10,
        titleTextStyle: text.titleSmall,
        subtitleTextStyle: text.bodySmall,
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith(
            (st) => st.contains(WidgetState.selected) ? scheme.onPrimary : scheme.outline),
        trackColor: WidgetStateProperty.resolveWith(
            (st) => st.contains(WidgetState.selected) ? scheme.primary : scheme.surfaceContainerHighest),
        trackOutlineColor: WidgetStateProperty.resolveWith(
            (st) => st.contains(WidgetState.selected) ? Colors.transparent : scheme.outline.withValues(alpha: 0.6)),
      ),
      checkboxTheme: CheckboxThemeData(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)),
        side: BorderSide(color: scheme.outline, width: 1.6),
      ),
      radioTheme: RadioThemeData(
        fillColor: WidgetStateProperty.resolveWith(
            (st) => st.contains(WidgetState.selected) ? scheme.primary : scheme.outline),
      ),
      progressIndicatorTheme: ProgressIndicatorThemeData(
        color: scheme.primary,
        linearTrackColor: scheme.surfaceContainerHighest,
        circularTrackColor: Colors.transparent,
      ),
      badgeTheme: BadgeThemeData(
        backgroundColor: areas.of(Area.coral).solid,
        textColor: dark ? const Color(0xFF2A0D04) : Colors.white,
        textStyle: const TextStyle(fontFamily: headingFont, fontSize: 11, fontWeight: FontWeight.w600, height: 1.2),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        showDragHandle: true,
        backgroundColor: dark ? scheme.surfaceContainerHigh : card,
        modalBackgroundColor: dark ? scheme.surfaceContainerHigh : card,
        surfaceTintColor: Colors.transparent,
        dragHandleColor: scheme.outline.withValues(alpha: 0.5),
        modalBarrierColor: scheme.scrim.withValues(alpha: 0.45),
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: dark ? scheme.surfaceContainerHigh : card,
        surfaceTintColor: Colors.transparent,
        barrierColor: scheme.scrim.withValues(alpha: 0.45),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
        titleTextStyle: text.titleLarge,
        contentTextStyle: text.bodyMedium?.copyWith(color: scheme.onSurfaceVariant),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: dark ? scheme.surfaceContainerHigh : card,
        surfaceTintColor: Colors.transparent,
        elevation: 4,
        shadowColor: const Color(0x400B3B2E),
        shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(fieldRadius), side: BorderSide(color: scheme.outlineVariant)),
        textStyle: text.bodyMedium,
      ),
      dropdownMenuTheme: DropdownMenuThemeData(textStyle: text.bodyMedium),
      datePickerTheme: DatePickerThemeData(
        backgroundColor: dark ? scheme.surfaceContainerHigh : card,
        surfaceTintColor: Colors.transparent,
        headerBackgroundColor: scheme.primary,
        headerForegroundColor: scheme.onPrimary,
        headerHeadlineStyle: text.headlineSmall,
        headerHelpStyle: text.labelMedium,
        weekdayStyle: text.labelMedium?.copyWith(color: scheme.onSurfaceVariant),
        dayStyle: text.bodyMedium?.copyWith(height: 1.2),
        yearStyle: text.bodyMedium?.copyWith(height: 1.2),
        todayBorder: BorderSide(color: scheme.primary, width: 1.5),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
        dividerColor: Colors.transparent,
        confirmButtonStyle: TextButton.styleFrom(minimumSize: const Size(72, 44)),
        cancelButtonStyle: TextButton.styleFrom(minimumSize: const Size(72, 44), foregroundColor: scheme.onSurfaceVariant),
      ),
      timePickerTheme: TimePickerThemeData(
        backgroundColor: dark ? scheme.surfaceContainerHigh : card,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
        hourMinuteShape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(fieldRadius)),
        dialBackgroundColor: scheme.surfaceContainerHighest,
      ),
      tooltipTheme: TooltipThemeData(
        decoration: BoxDecoration(color: scheme.inverseSurface, borderRadius: BorderRadius.circular(8)),
        textStyle: text.labelSmall?.copyWith(color: scheme.onInverseSurface),
      ),
      pageTransitionsTheme: const PageTransitionsTheme(builders: {
        TargetPlatform.android: SoftPageTransitionsBuilder(),
        TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
        TargetPlatform.linux: SoftPageTransitionsBuilder(),
        TargetPlatform.macOS: SoftPageTransitionsBuilder(),
        TargetPlatform.windows: SoftPageTransitionsBuilder(),
        TargetPlatform.fuchsia: SoftPageTransitionsBuilder(),
      }),
    );
  }
}

/// Semantic tone used by chips and badges.
enum Tone { neutral, good, warn, bad, info }

extension ToneColor on Tone {
  /// Readable (AA) text / icon colour of the tone on a card of [s].
  Color color(ColorScheme s) {
    final dark = s.brightness == Brightness.dark;
    return switch (this) {
      Tone.good => dark ? const Color(0xFF6AC893) : const Color(0xFF17693A),
      Tone.warn => dark ? const Color(0xFFF2BE54) : const Color(0xFF894C06),
      Tone.bad => dark ? const Color(0xFFF18A7E) : const Color(0xFFB62A20),
      Tone.info => dark ? const Color(0xFF80BAF4) : const Color(0xFF1B63B6),
      Tone.neutral => s.onSurfaceVariant,
    };
  }

  /// Quiet fill behind [color].
  Color soft(ColorScheme s) => switch (this) {
        Tone.neutral => s.surfaceContainerHighest,
        _ => color(s).withValues(alpha: s.brightness == Brightness.dark ? 0.16 : 0.11),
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
