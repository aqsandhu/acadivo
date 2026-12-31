/// One colour and one icon per area of school life (docs/DESIGN_SYSTEM.md).
///
/// Attendance is always leaf green with the calendar-check, fees are always
/// marigold with the wallet: a parent who reads little still finds "fees" by
/// its colour. Nothing else in the app may pick a colour for a feature: tiles,
/// lists, headers and notifications all ask [featureStyle] / [AreaColors].
library;

import 'package:flutter/material.dart';

/// The eleven areas. Same keys as the website (`apps/web/src/lib/areas.ts`).
enum Area { pine, leaf, sky, violet, marigold, teal, indigo, coral, rose, clay, slate }

/// The colours of one area in the current brightness.
@immutable
class AreaTone {
  const AreaTone({required this.solid, required this.soft, required this.on, required this.text});

  /// The area colour itself: tile fill, bars, icon colour on [soft].
  final Color solid;

  /// The area colour at 12 % (16 % in dark): quiet fill behind an icon or a row.
  final Color soft;

  /// Icon / text colour on [solid] (white in light mode, deep pine in dark).
  final Color on;

  /// The area colour made readable as small text on a card (AA).
  final Color text;

  /// Solid fill with a soft light from the top-start corner (tiles, home grid).
  Gradient get gradient => LinearGradient(
        begin: AlignmentDirectional.topStart,
        end: AlignmentDirectional.bottomEnd,
        colors: [Color.lerp(solid, Colors.white, 0.20)!, solid, Color.lerp(solid, Colors.black, 0.06)!],
        stops: const [0, 0.55, 1],
      );

  static AreaTone lerp(AreaTone a, AreaTone b, double t) => AreaTone(
        solid: Color.lerp(a.solid, b.solid, t)!,
        soft: Color.lerp(a.soft, b.soft, t)!,
        on: Color.lerp(a.on, b.on, t)!,
        text: Color.lerp(a.text, b.text, t)!,
      );
}

/// Theme extension holding every area's tones: `context.area(Area.leaf).solid`.
@immutable
class AreaColors extends ThemeExtension<AreaColors> {
  const AreaColors(this.tones);
  final Map<Area, AreaTone> tones;

  AreaTone of(Area a) => tones[a]!;

  static const _lightSolid = <Area, Color>{
    Area.pine: Color(0xFF18775D),
    Area.leaf: Color(0xFF27864A),
    Area.sky: Color(0xFF2275D3),
    Area.violet: Color(0xFF7E55C3),
    Area.marigold: Color(0xFFC26F0A),
    Area.teal: Color(0xFF188191),
    Area.indigo: Color(0xFF5160C2),
    Area.coral: Color(0xFFD95026),
    Area.rose: Color(0xFFC93671),
    Area.clay: Color(0xFF985F3E),
    Area.slate: Color(0xFF4B6C6B),
  };
  static const _darkSolid = <Area, Color>{
    Area.pine: Color(0xFF4CBD94),
    Area.leaf: Color(0xFF59C580),
    Area.sky: Color(0xFF68ABEE),
    Area.violet: Color(0xFFB494EB),
    Area.marigold: Color(0xFFF3B13F),
    Area.teal: Color(0xFF4EC3D0),
    Area.indigo: Color(0xFF92A2F2),
    Area.coral: Color(0xFFEC8869),
    Area.rose: Color(0xFFEA8AB1),
    Area.clay: Color(0xFFCFA081),
    Area.slate: Color(0xFF9CB4B0),
  };

  static final AreaColors light = AreaColors({
    for (final a in Area.values)
      a: AreaTone(
        solid: _lightSolid[a]!,
        soft: _lightSolid[a]!.withValues(alpha: a == Area.marigold ? 0.14 : 0.12),
        on: Colors.white,
        // A little ink mixed in: small coloured text stays AA on white.
        text: Color.lerp(_lightSolid[a]!, const Color(0xFF132522), a == Area.marigold ? 0.30 : 0.16)!,
      ),
  });
  static final AreaColors dark = AreaColors({
    for (final a in Area.values)
      a: AreaTone(
        solid: _darkSolid[a]!,
        soft: _darkSolid[a]!.withValues(alpha: 0.16),
        on: const Color(0xFF0C1D19),
        text: _darkSolid[a]!,
      ),
  });

  @override
  AreaColors copyWith({Map<Area, AreaTone>? tones}) => AreaColors(tones ?? this.tones);

  @override
  AreaColors lerp(covariant AreaColors? other, double t) {
    if (other == null) return this;
    return AreaColors({for (final a in Area.values) a: AreaTone.lerp(of(a), other.of(a), t)});
  }
}

extension AreaContext on BuildContext {
  /// Tones of [a] in the current theme.
  AreaTone area(Area a) =>
      (Theme.of(this).extension<AreaColors>() ?? (Theme.of(this).brightness == Brightness.dark ? AreaColors.dark : AreaColors.light))
          .of(a);
}

/// Where a feature sits on the home screen of a management role.
enum FeatureGroup {
  daily('Daily work'),
  money('Money'),
  academics('Academics'),
  services('Services'),
  school('School');

  const FeatureGroup(this.title);

  /// English heading (translated with `context.tr`).
  final String title;
}

@immutable
class FeatureStyle {
  const FeatureStyle(this.area, this.icon, [this.group = FeatureGroup.daily]);
  final Area area;
  final IconData icon;
  final FeatureGroup group;
}

/// THE map: feature id → area, icon and home group. `features.dart` builds
/// every tile from it, so an id can never have two colours.
const Map<String, FeatureStyle> kFeatureStyles = {
  // Attendance: leaf
  'attendance': FeatureStyle(Area.leaf, Icons.event_available_rounded),
  // Homework, subjects: sky
  'homework': FeatureStyle(Area.sky, Icons.menu_book_rounded),
  'subjects': FeatureStyle(Area.sky, Icons.auto_stories_rounded, FeatureGroup.academics),
  // Marks, results, reports, grading, AI: violet
  'marks': FeatureStyle(Area.violet, Icons.edit_note_rounded),
  'results': FeatureStyle(Area.violet, Icons.emoji_events_rounded, FeatureGroup.academics),
  'result-scale': FeatureStyle(Area.violet, Icons.rule_rounded, FeatureGroup.academics),
  'reports': FeatureStyle(Area.violet, Icons.description_rounded),
  'ai-helper': FeatureStyle(Area.violet, Icons.auto_awesome_rounded),
  'student-ai': FeatureStyle(Area.violet, Icons.auto_awesome_rounded, FeatureGroup.money),
  'ai-pricing': FeatureStyle(Area.violet, Icons.smart_toy_rounded, FeatureGroup.money),
  // Fees, payments, plans, school van: marigold
  'fees': FeatureStyle(Area.marigold, Icons.account_balance_wallet_rounded, FeatureGroup.money),
  'fee-collection': FeatureStyle(Area.marigold, Icons.point_of_sale_rounded, FeatureGroup.money),
  'defaulters': FeatureStyle(Area.marigold, Icons.money_off_csred_rounded, FeatureGroup.money),
  'fee-structures': FeatureStyle(Area.marigold, Icons.request_quote_rounded, FeatureGroup.money),
  'discounts': FeatureStyle(Area.marigold, Icons.percent_rounded, FeatureGroup.money),
  'billing': FeatureStyle(Area.marigold, Icons.workspace_premium_rounded, FeatureGroup.school),
  'plans': FeatureStyle(Area.marigold, Icons.workspace_premium_rounded, FeatureGroup.money),
  'payments': FeatureStyle(Area.marigold, Icons.receipt_long_rounded, FeatureGroup.money),
  'transport': FeatureStyle(Area.marigold, Icons.directions_bus_rounded, FeatureGroup.services),
  'my-van': FeatureStyle(Area.marigold, Icons.directions_bus_rounded),
  // Cash office (school cashier, platform cashier, the office's side): marigold like all money
  'cash-collect': FeatureStyle(Area.marigold, Icons.payments_rounded),
  'cash-dues': FeatureStyle(Area.marigold, Icons.money_off_csred_rounded),
  'cash-receipts': FeatureStyle(Area.marigold, Icons.receipt_long_rounded),
  'cash-drawer': FeatureStyle(Area.marigold, Icons.point_of_sale_rounded),
  'cash-office': FeatureStyle(Area.marigold, Icons.account_balance_rounded, FeatureGroup.money),
  'plan-receive': FeatureStyle(Area.marigold, Icons.payments_rounded),
  'plan-payments': FeatureStyle(Area.marigold, Icons.receipt_long_rounded),
  'plan-schools': FeatureStyle(Area.marigold, Icons.workspace_premium_rounded),
  // Messages, online classes: teal
  'message-teacher': FeatureStyle(Area.teal, Icons.chat_bubble_rounded),
  'messages': FeatureStyle(Area.teal, Icons.chat_bubble_rounded),
  'live-classes': FeatureStyle(Area.teal, Icons.videocam_rounded, FeatureGroup.services),
  // Timetable, meetings, analytics: indigo
  'timetable': FeatureStyle(Area.indigo, Icons.calendar_view_week_rounded, FeatureGroup.academics),
  'ptm': FeatureStyle(Area.indigo, Icons.handshake_rounded, FeatureGroup.daily),
  'performance': FeatureStyle(Area.indigo, Icons.insights_rounded, FeatureGroup.academics),
  'teacher-activity': FeatureStyle(Area.indigo, Icons.co_present_rounded, FeatureGroup.daily),
  'analytics': FeatureStyle(Area.indigo, Icons.insights_rounded),
  'alumni': FeatureStyle(Area.indigo, Icons.diversity_3_rounded, FeatureGroup.services),
  'alumni-feed': FeatureStyle(Area.indigo, Icons.event_rounded),
  // Questions, sending to groups: coral
  'qa': FeatureStyle(Area.coral, Icons.forum_rounded),
  'class-qa': FeatureStyle(Area.coral, Icons.forum_rounded),
  'notify': FeatureStyle(Area.coral, Icons.campaign_rounded),
  'announcement': FeatureStyle(Area.coral, Icons.campaign_rounded),
  'alumni-mentorship': FeatureStyle(Area.coral, Icons.volunteer_activism_rounded),
  // Notices, notifications, offers, ads: rose
  'notices': FeatureStyle(Area.rose, Icons.push_pin_rounded),
  'notifications': FeatureStyle(Area.rose, Icons.notifications_rounded),
  'offers': FeatureStyle(Area.rose, Icons.local_offer_rounded),
  'ads': FeatureStyle(Area.rose, Icons.local_offer_rounded, FeatureGroup.school),
  // Library, canteen: clay
  'library': FeatureStyle(Area.clay, Icons.local_library_rounded, FeatureGroup.services),
  'canteen': FeatureStyle(Area.clay, Icons.restaurant_rounded, FeatureGroup.services),
  'alumni-jobs': FeatureStyle(Area.clay, Icons.work_rounded),
  'cash-other': FeatureStyle(Area.clay, Icons.restaurant_rounded),
  // People, settings: slate
  'people': FeatureStyle(Area.slate, Icons.groups_rounded),
  'students': FeatureStyle(Area.slate, Icons.groups_rounded),
  'new-student': FeatureStyle(Area.slate, Icons.person_add_alt_1_rounded),
  'team': FeatureStyle(Area.slate, Icons.admin_panel_settings_rounded, FeatureGroup.school),
  'all-users': FeatureStyle(Area.slate, Icons.person_search_rounded, FeatureGroup.school),
  'audit': FeatureStyle(Area.slate, Icons.receipt_long_rounded, FeatureGroup.school),
  'settings': FeatureStyle(Area.slate, Icons.tune_rounded, FeatureGroup.school),
  'alumni-directory': FeatureStyle(Area.slate, Icons.groups_rounded),
  'alumni-profile': FeatureStyle(Area.slate, Icons.badge_rounded),
  // Home, classes, schools: pine
  'home': FeatureStyle(Area.pine, Icons.home_rounded),
  'classes': FeatureStyle(Area.pine, Icons.class_rounded, FeatureGroup.academics),
  'schools': FeatureStyle(Area.pine, Icons.school_rounded),
};

const _fallbackStyle = FeatureStyle(Area.pine, Icons.widgets_rounded);

/// Area, icon and group of the feature [id] (pine for an unknown id).
FeatureStyle featureStyle(String id) => kFeatureStyles[id] ?? _fallbackStyle;

/// Area of a notification by its API type (`HOMEWORK`, `FEE_DUE`, …): the
/// alerts list and the "needs you" rows use the same colours as the tiles.
Area areaForNotificationType(String? type) {
  final t = (type ?? '').toUpperCase();
  if (t.contains('ATTENDANCE')) return Area.leaf;
  if (t.contains('HOMEWORK')) return Area.sky;
  if (t.contains('RESULT') || t.contains('MARK') || t.contains('REPORT') || t.contains('EXAM')) return Area.violet;
  if (t.contains('FEE') || t.contains('PAYMENT') || t.contains('CASH') || t.contains('TRANSPORT') || t.contains('VAN')) return Area.marigold;
  if (t.contains('MESSAGE') || t.contains('CHAT') || t.contains('LIVE')) return Area.teal;
  if (t.contains('TIMETABLE') || t.contains('MEETING') || t.contains('PTM')) return Area.indigo;
  if (t.contains('QUESTION') || t.contains('ANSWER') || t.contains('QA')) return Area.coral;
  if (t.contains('LIBRARY') || t.contains('CANTEEN')) return Area.clay;
  return Area.rose;
}
