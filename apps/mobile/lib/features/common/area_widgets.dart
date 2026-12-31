/// Building blocks that carry the area colours: icon tiles, the home grid,
/// list rows and people rows. Every colour comes from [AreaColors].
library;

import 'package:flutter/material.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import 'feedback.dart';

/// The icon of an area on a rounded square (radius 28 % of [size]).
///
/// *solid*: area colour with a soft light from the top-start corner and the
/// icon in white: tiles and the home grid. *soft* (`solid: false`): area
/// colour at 12 % with the icon in the area colour: lists, menus, headers.
class AreaIcon extends StatelessWidget {
  const AreaIcon(this.area, this.icon, {super.key, this.size = 56, this.solid = true});

  /// 40 px soft icon for list rows.
  const AreaIcon.soft(this.area, this.icon, {super.key, this.size = 40}) : solid = false;

  final Area area;
  final IconData icon;
  final double size;
  final bool solid;

  @override
  Widget build(BuildContext context) {
    final tone = context.area(area);
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: solid ? null : tone.soft,
        gradient: solid ? tone.gradient : null,
        borderRadius: BorderRadius.circular(size * 0.28),
        boxShadow: solid && !dark
            ? [BoxShadow(color: tone.solid.withValues(alpha: 0.28), blurRadius: size * 0.2, offset: Offset(0, size * 0.07))]
            : null,
      ),
      child: Icon(icon, size: size * (solid ? 0.5 : 0.55), color: solid ? tone.on : tone.solid),
    );
  }
}

/// Small number bubble on a tile or row ("3 waiting"). Hidden for 0.
class CountBubble extends StatelessWidget {
  const CountBubble(this.count, {super.key, this.area = Area.coral});
  final int count;
  final Area area;
  @override
  Widget build(BuildContext context) {
    if (count <= 0) return const SizedBox.shrink();
    final t = Theme.of(context);
    final tone = context.area(area);
    return Container(
      constraints: const BoxConstraints(minWidth: 22),
      height: 22,
      padding: const EdgeInsets.symmetric(horizontal: 6),
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: tone.solid,
        borderRadius: BorderRadius.circular(11),
        border: Border.all(color: AppTheme.cardColor(t.colorScheme), width: 2),
      ),
      child: Text(count > 99 ? '99+' : '$count',
          textDirection: TextDirection.ltr,
          style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 11, height: 1.1, fontWeight: FontWeight.w600, color: tone.on)),
    );
  }
}

/// One job on a home screen: a 56 px area icon, a label of up to two lines and
/// an optional count bubble, on a white card. Three per row in a [FeatureTileGrid].
class FeatureTile extends StatelessWidget {
  const FeatureTile({
    super.key,
    required this.label,
    required this.icon,
    required this.area,
    required this.onTap,
    this.count = 0,
    this.solid = true,
  });
  final String label;
  final IconData icon;
  final Area area;
  final VoidCallback onTap;

  /// Things waiting inside (shown as a bubble on the icon).
  final int count;

  /// `false`: quieter soft icon, for the groups after the daily jobs.
  final bool solid;

  /// Height of a tile for the current language and font size.
  static double extentOf(BuildContext context, {bool solid = true}) {
    final scale = MediaQuery.textScalerOf(context).scale(13) / 13;
    final line = context.isUrdu ? 14 * 1.75 : 13 * 1.25;
    // Larger text: Nastaliq needs a little more than its line box, or the second line is cut.
    // Even at the normal size a deep tail (the «ں» of «ادائیگیاں») reaches below the second line.
    final slack = context.isUrdu ? 4 + (scale - 1).clamp(0.0, 1.0) * 28 : 0.0;
    return 14 + (solid ? 56 : 48) + 8 + 2 * line * scale + 10 + slack;
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final size = solid ? 56.0 : 48.0;
    return Semantics(
      button: true,
      label: count > 0 ? '$label, $count' : label,
      excludeSemantics: true,
      child: PressScale(
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: AppTheme.cardColor(s),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: s.outlineVariant),
            boxShadow: AppTheme.cardShadow(s),
          ),
          child: Material(
            type: MaterialType.transparency,
            child: InkWell(
              onTap: onTap,
              borderRadius: BorderRadius.circular(18),
              splashColor: context.area(area).soft,
              child: Padding(
                padding: EdgeInsets.fromLTRB(6, 14, 6, context.isUrdu ? 1 : 8),
                child: Column(children: [
                  Stack(clipBehavior: Clip.none, children: [
                    AreaIcon(area, icon, size: size, solid: solid),
                    PositionedDirectional(top: -7, end: -9, child: CountBubble(count)),
                  ]),
                  const SizedBox(height: 8),
                  Expanded(
                    child: Center(
                      child: Text(
                        label,
                        maxLines: 2,
                        textAlign: TextAlign.center,
                        overflow: TextOverflow.ellipsis,
                        style: t.textTheme.labelLarge?.copyWith(
                          fontSize: context.isUrdu ? 14 : 13,
                          fontWeight: FontWeight.w500,
                          height: context.isUrdu ? 1.75 : 1.25,
                        ),
                      ),
                    ),
                  ),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Grid of [FeatureTile]s: three per row on a phone, more on a tablet. Does
/// not scroll (it lives inside the page's scroll view).
class FeatureTileGrid extends StatelessWidget {
  const FeatureTileGrid({super.key, required this.children, this.solid = true});
  final List<Widget> children;

  /// Must match the tiles' `solid` (it sets the row height).
  final bool solid;
  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (context, c) {
        // A narrow phone with large text: two wider tiles instead of three whose labels would
        // break in the middle of a word ("Homewo-rk").
        final scale = MediaQuery.textScalerOf(context).scale(13) / 13;
        final cramped = (c.maxWidth - 20) / 3 / scale < 84;
        final cols = cramped ? 2 : (c.maxWidth < 440 ? 3 : (c.maxWidth / 132).floor().clamp(3, 8));
        return GridView(
          gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: cols,
            mainAxisSpacing: 10,
            crossAxisSpacing: 10,
            mainAxisExtent: FeatureTile.extentOf(context, solid: solid),
          ),
          shrinkWrap: true,
          padding: EdgeInsets.zero,
          physics: const NeverScrollableScrollPhysics(),
          children: children,
        );
      });
}

/// Chevron that points "forward" in the reading direction.
/// Flutter mirrors this icon by itself in right-to-left text
/// (`matchTextDirection`), so it must never be swapped by hand.
class Chevron extends StatelessWidget {
  const Chevron({super.key, this.color, this.size = 22});
  final Color? color;
  final double size;
  @override
  Widget build(BuildContext context) => Icon(
        Icons.chevron_right_rounded,
        size: size,
        color: color ?? Theme.of(context).colorScheme.onSurfaceVariant.withValues(alpha: 0.7),
      );
}

/// A whole-row tap target: soft area icon (or any [leading]), title, optional
/// subtitle, then [trailing] or a chevron. At least 56 px tall.
/// Put several in a [RowGroup] to get one card with hairlines between rows.
class ListRow extends StatelessWidget {
  const ListRow({
    super.key,
    required this.title,
    this.subtitle,
    this.area,
    this.icon,
    this.leading,
    this.trailing,
    this.onTap,
    this.count = 0,
    this.danger = false,
    this.chevron,
    this.subtitleLines = 2,
  });
  final String title;
  final String? subtitle;

  /// How many lines the second line may take before it is cut (money rows allow three, so
  /// the time is not lost on a small phone with large text).
  final int subtitleLines;

  /// With [icon]: a soft area icon in front.
  final Area? area;
  final IconData? icon;

  /// Replaces the area icon (an avatar, a number …).
  final Widget? leading;
  final Widget? trailing;
  final VoidCallback? onTap;
  final int count;

  /// Red title and icon: sign out, delete.
  final bool danger;

  /// Show the forward chevron (default: when tappable and no [trailing]).
  final bool? chevron;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final lead = leading ??
        (icon == null
            ? null
            : danger
                ? Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(color: Tone.bad.soft(s), borderRadius: BorderRadius.circular(11)),
                    child: Icon(icon, size: 22, color: Tone.bad.color(s)),
                  )
                : AreaIcon.soft(area ?? Area.slate, icon!));
    final row = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 56),
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(14, 8, 10, 8),
        child: Row(children: [
          if (lead != null) ...[lead, const SizedBox(width: 12)],
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: t.textTheme.titleSmall?.copyWith(color: danger ? Tone.bad.color(s) : null)),
              if (subtitle != null && subtitle!.isNotEmpty)
                Text(subtitle!, maxLines: subtitleLines, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
            ]),
          ),
          if (count > 0) ...[const SizedBox(width: 8), CountBubble(count)],
          if (trailing != null) ...[const SizedBox(width: 8), trailing!],
          if (chevron ?? (onTap != null && trailing == null)) ...[const SizedBox(width: 4), const Chevron()],
        ]),
      ),
    );
    return onTap == null ? row : InkWell(onTap: onTap, child: row);
  }
}

/// A person: avatar, name, a quiet second line (class, ID, role) and a
/// trailing widget (status chip, button). The ID stays left-to-right.
class PersonRow extends StatelessWidget {
  const PersonRow({
    super.key,
    required this.name,
    this.subtitle,
    this.uniqueId,
    this.avatar,
    this.trailing,
    this.onTap,
  });
  final String name;
  final String? subtitle;

  /// Shown after [subtitle] as an LTR island ("STD-LHR001-0123").
  final String? uniqueId;

  /// Usually `Avatar(name: …, url: …)` from widgets.dart.
  final Widget? avatar;
  final Widget? trailing;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final second = context.dotThenId([subtitle], uniqueId ?? '');
    return ListRow(
      title: name,
      subtitle: second.isEmpty ? null : second,
      leading: avatar,
      trailing: trailing,
      onTap: onTap,
    );
  }
}
