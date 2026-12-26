/// Small chart pieces for the report screens: a headline card with a ring,
/// a split bar with its legend, labelled bars and day/month columns.
/// Colours carry meaning (good / watch / problem) or the area of the page;
/// numbers stay left-to-right and everything mirrors in Urdu.
library;

import 'package:flutter/material.dart';
import 'package:intl/intl.dart' show DateFormat;

import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import 'widgets.dart';

/// "27 Nov" / "27 نومبر".
String fmtDayMonth(DateTime? d, [String locale = 'en']) => d == null ? '' : DateFormat('d MMM', locale == 'ur' ? 'ur' : 'en').format(d);

/// "2026-11" → "Nov" / "نومبر".
String fmtMonthShort(String yearMonth, [String locale = 'en']) {
  final p = yearMonth.split('-');
  final y = p.isEmpty ? null : int.tryParse(p[0]);
  final m = p.length < 2 ? null : int.tryParse(p[1]);
  if (y == null || m == null || m < 1 || m > 12) return yearMonth;
  return DateFormat('MMM', locale == 'ur' ? 'ur' : 'en').format(DateTime(y, m));
}

/// An amount inside a sentence: kept together on one line and left-to-right,
/// so an Urdu sentence can wrap around it ("Rs 47,300 آنا باقی").
String moneyInText(num? v) => ltrIsolate(fmtMoney(v).replaceAll(' ', '\u00A0'));

/// A percentage inside a sentence ("68.1%" must not turn into "%68.1" in Urdu).
String percentInText(num? v) => ltrIsolate(fmtPercent(v));

/// Solid fill of a [tone] for bars and segments (text uses `tone.color`).
Color toneFill(Tone tone, ColorScheme s) {
  if (s.brightness == Brightness.dark) return tone.color(s);
  return switch (tone) {
    Tone.good => AppTheme.success,
    Tone.warn => AppTheme.warning,
    Tone.bad => AppTheme.danger,
    Tone.info => AppTheme.info,
    Tone.neutral => s.outline,
  };
}

/// Good from [good] %, watch from [watch] %, problem below.
Tone toneForPercent(num percent, {num good = 75, num watch = 50}) =>
    percent >= good ? Tone.good : percent >= watch ? Tone.warn : Tone.bad;

/// The first card of a report: one sentence that says how things stand, a
/// quiet second line and, when there is a percentage, a ring.
class ReportHero extends StatelessWidget {
  const ReportHero({
    super.key,
    required this.headline,
    required this.area,
    this.detail,
    this.caption,
    this.percent,
    this.ringColor,
    this.icon,
    this.footer,
  });

  /// "95% of students came to school."
  final String headline;
  final String? detail;

  /// Small line above the headline (the date range).
  final String? caption;
  final Area area;

  /// Fills the ring; without it [icon] is shown on an area tile.
  final num? percent;
  final Color? ringColor;
  final IconData? icon;

  /// Anything under the sentence (a [SplitBar]).
  final Widget? footer;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(area);
    return Container(
      key: const Key('report-hero'),
      decoration: BoxDecoration(
        color: Color.alphaBlend(tone.soft, AppTheme.cardColor(s)),
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        border: Border.all(color: tone.solid.withValues(alpha: 0.18)),
      ),
      padding: const EdgeInsets.all(18),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
          if (percent != null)
            ProgressRing(percent: percent!, size: 84, stroke: 9, color: ringColor)
          else if (icon != null)
            AreaIcon(area, icon!, size: 60),
          if (percent != null || icon != null) const SizedBox(width: 16),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              if (caption != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 2),
                  child: Text(caption!, style: t.textTheme.labelMedium?.copyWith(color: tone.text)),
                ),
              Semantics(header: true, child: Text(headline, style: t.textTheme.titleMedium)),
              if (detail != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(detail!, style: t.textTheme.bodySmall),
                ),
            ]),
          ),
        ]),
        if (footer != null) ...[const SizedBox(height: 16), footer!],
      ]),
    );
  }
}

/// One share of a [SplitBar].
class Segment {
  const Segment(this.label, this.value, this.tone, {this.color});

  /// Already translated.
  final String label;
  final num value;
  final Tone tone;

  /// Overrides the tone's fill (area colour for neutral series).
  final Color? color;
}

/// One bar split into shares (present / late / absent) with a legend of
/// dots and counts below. Shares of 0 are left out.
class SplitBar extends StatelessWidget {
  const SplitBar(this.segments, {super.key, this.format});
  final List<Segment> segments;

  /// How a value is written in the legend (defaults to a plain count).
  final String Function(num value)? format;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final shown = segments.where((e) => e.value > 0).toList();
    final total = shown.fold<num>(0, (a, b) => a + b.value);
    if (total <= 0) return const SizedBox.shrink();
    Color fill(Segment e) => e.color ?? toneFill(e.tone, s);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
      ExcludeSemantics(
        child: ClipRRect(
          borderRadius: BorderRadius.circular(7),
          child: SizedBox(
            height: 14,
            child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              for (var i = 0; i < shown.length; i++) ...[
                if (i > 0) const SizedBox(width: 2),
                Expanded(
                  // At least a sliver, so a small share (2 late of 600) is still seen.
                  flex: (shown[i].value / total * 1000).round().clamp(18, 1000),
                  child: ColoredBox(color: fill(shown[i])),
                ),
              ],
            ]),
          ),
        ),
      ),
      const SizedBox(height: 10),
      Wrap(spacing: 14, runSpacing: 4, children: [
        for (final e in shown)
          Row(mainAxisSize: MainAxisSize.min, children: [
            Container(width: 10, height: 10, decoration: BoxDecoration(color: fill(e), borderRadius: BorderRadius.circular(3))),
            const SizedBox(width: 6),
            Text(e.label, style: t.textTheme.bodySmall),
            const SizedBox(width: 5),
            Text(format?.call(e.value) ?? fmtCount(e.value),
                textDirection: TextDirection.ltr,
                style: t.textTheme.labelMedium?.copyWith(fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w600, color: s.onSurface)),
          ]),
      ]),
    ]);
  }
}

/// One line of a [BarList].
class BarItem {
  const BarItem(this.label, this.fraction, this.value, {this.tone, this.caption, this.onTap});

  /// Already translated ("Class 8 - B").
  final String label;

  /// 0–1: how full the bar is.
  final double fraction;

  /// What is written at the end of the line ("92%", "Rs 71,100").
  final String value;

  /// Meaning colour; without it the bar takes the page's area colour.
  final Tone? tone;

  /// Quiet text under the label ("4 absences").
  final String? caption;
  final VoidCallback? onTap;
}

/// Labelled horizontal bars in one card: a bar per class, subject, plan …
class BarList extends StatelessWidget {
  const BarList(this.items, {super.key, required this.area});
  final List<BarItem> items;
  final Area area;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(area);
    return AppCard(
      padding: const EdgeInsets.fromLTRB(16, 6, 16, 10),
      child: Column(children: [
        for (var i = 0; i < items.length; i++) ...[
          if (i > 0) Divider(height: 1, color: s.outlineVariant.withValues(alpha: 0.6)),
          _bar(context, t, s, tone, items[i]),
        ],
      ]),
    );
  }

  Widget _bar(BuildContext context, ThemeData t, ColorScheme s, AreaTone tone, BarItem e) {
    final c = e.tone == null ? tone.solid : toneFill(e.tone!, s);
    final row = Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(e.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
              if (e.caption != null) Text(e.caption!, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
            ]),
          ),
          const SizedBox(width: 12),
          Text(e.value,
              textDirection: TextDirection.ltr,
              style: TextStyle(
                  fontFamily: AppTheme.headingFont,
                  fontSize: 15,
                  height: 1.3,
                  fontWeight: FontWeight.w600,
                  color: e.tone == null ? s.onSurface : e.tone!.color(s),
                  fontFeatures: const [FontFeature.tabularFigures()])),
        ]),
        const SizedBox(height: 7),
        ExcludeSemantics(
          child: ClipRRect(
            borderRadius: BorderRadius.circular(5),
            child: Stack(children: [
              Container(height: 8, color: c.withValues(alpha: s.brightness == Brightness.dark ? 0.2 : 0.13)),
              FractionallySizedBox(
                alignment: AlignmentDirectional.centerStart,
                widthFactor: e.fraction.clamp(0.0, 1.0).toDouble(),
                child: Container(height: 8, decoration: BoxDecoration(color: c, borderRadius: BorderRadius.circular(5))),
              ),
            ]),
          ),
        ),
      ]),
    );
    return e.onTap == null ? row : InkWell(onTap: e.onTap, child: row);
  }
}

/// One column of a [ColumnChart].
class ColumnItem {
  const ColumnItem(this.fraction, {this.tone, this.label, this.top, this.semantics});

  /// 0–1: height of the column.
  final double fraction;
  final Tone? tone;

  /// Under the column ("Nov"); leave out for dense day charts.
  final String? label;

  /// Above the column ("158k").
  final String? top;
  final String? semantics;
}

/// Columns side by side: one per day or month. With many columns only the
/// [startLabel] and [endLabel] are written under the chart.
class ColumnChart extends StatelessWidget {
  const ColumnChart(this.items, {super.key, required this.area, this.height = 72, this.startLabel, this.endLabel, this.maxColumnWidth = 44});
  final List<ColumnItem> items;
  final Area area;
  final double height;
  final String? startLabel;
  final String? endLabel;
  final double maxColumnWidth;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(area);
    final small = t.textTheme.labelSmall;
    final hasTop = items.any((e) => e.top != null);
    final hasLabel = items.any((e) => e.label != null);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
      Row(crossAxisAlignment: CrossAxisAlignment.end, mainAxisAlignment: MainAxisAlignment.center, children: [
        for (final e in items)
          Flexible(
            child: ConstrainedBox(
              constraints: BoxConstraints(maxWidth: maxColumnWidth + 12),
              child: Semantics(
                label: e.semantics,
                excludeSemantics: true,
                child: Padding(
                  padding: EdgeInsets.symmetric(horizontal: items.length > 16 ? 1.5 : 4),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    if (hasTop)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Text(e.top ?? '', maxLines: 1, textDirection: TextDirection.ltr, style: small?.copyWith(color: s.onSurface, fontWeight: FontWeight.w600)),
                      ),
                    SizedBox(
                      height: height,
                      child: Align(
                        alignment: Alignment.bottomCenter,
                        child: FractionallySizedBox(
                          heightFactor: e.fraction.clamp(0.04, 1.0).toDouble(),
                          child: Container(
                            decoration: BoxDecoration(
                              color: e.tone == null ? tone.solid : toneFill(e.tone!, s),
                              borderRadius: BorderRadius.vertical(top: Radius.circular(items.length > 16 ? 3 : 6), bottom: const Radius.circular(2)),
                            ),
                          ),
                        ),
                      ),
                    ),
                    if (hasLabel)
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: Text(e.label ?? '', maxLines: 1, overflow: TextOverflow.clip, style: small),
                      ),
                  ]),
                ),
              ),
            ),
          ),
      ]),
      if (startLabel != null || endLabel != null)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Row(children: [
            Expanded(child: Text(startLabel ?? '', style: small)),
            Text(endLabel ?? '', style: small),
          ]),
        ),
    ]);
  }
}

/// A small fact with an icon: "115 attendance", "6 homework".
class FactPill extends StatelessWidget {
  const FactPill(this.icon, this.text, {super.key, this.area = Area.slate, this.tone});
  final IconData icon;
  final String text;
  final Area area;

  /// A state colour (waiting, late) instead of the area colour.
  final Tone? tone;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final c = tone?.color(s) ?? context.area(area).text;
    return Container(
      padding: EdgeInsetsDirectional.fromSTEB(8, context.isUrdu ? 0 : 4, 10, context.isUrdu ? 0 : 4),
      decoration: BoxDecoration(color: tone?.soft(s) ?? context.area(area).soft, borderRadius: BorderRadius.circular(20)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 15, color: c),
        const SizedBox(width: 5),
        Flexible(child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.labelMedium?.copyWith(color: c, fontWeight: FontWeight.w600))),
      ]),
    );
  }
}
