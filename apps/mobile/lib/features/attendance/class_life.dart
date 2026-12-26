/// Small pieces shared by the class-life screens (attendance, homework, Q&A,
/// reports, results, timetable, fees): big choice pills, the sticky action
/// bar, subject colours, grade badges and numbered steps.
library;

import 'package:flutter/material.dart';

import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../common/widgets.dart';

/// One steady colour per subject (from its name), so "Mathematics" looks the
/// same in the timetable, the homework list and the results.
Area subjectArea(String name) {
  const tints = [Area.sky, Area.violet, Area.teal, Area.coral, Area.indigo, Area.leaf, Area.rose, Area.clay, Area.marigold, Area.pine];
  final n = name.trim().toLowerCase();
  if (n.isEmpty) return Area.slate;
  return tints[n.codeUnits.fold<int>(7, (a, b) => (a * 31 + b) & 0x7fffffff) % tints.length];
}

/// A fitting icon for well-known subjects (book otherwise).
IconData subjectIcon(String name) {
  final n = name.toLowerCase();
  bool has(List<String> w) => w.any(n.contains);
  if (has(['math', 'ریاضی'])) return Icons.calculate_rounded;
  if (has(['computer', 'کمپیوٹر'])) return Icons.computer_rounded;
  if (has(['physic', 'chem', 'bio', 'science', 'سائنس'])) return Icons.science_rounded;
  if (has(['islam', 'quran', 'اسلام', 'قرآن'])) return Icons.mosque_rounded;
  if (has(['urdu', 'english', 'اردو', 'انگریزی', 'language'])) return Icons.translate_rounded;
  if (has(['social', 'history', 'geo', 'pakistan', 'معاشرتی', 'تاریخ'])) return Icons.public_rounded;
  if (has(['art', 'draw', 'آرٹ'])) return Icons.palette_rounded;
  if (has(['sport', 'physical', 'game', 'کھیل'])) return Icons.sports_soccer_rounded;
  return Icons.menu_book_rounded;
}

/// The soft icon tile of a subject.
class SubjectIcon extends StatelessWidget {
  const SubjectIcon(this.subject, {super.key, this.size = 40});
  final String subject;
  final double size;
  @override
  Widget build(BuildContext context) => AreaIcon(subjectArea(subject), subjectIcon(subject), size: size, solid: false);
}

/// A big choice (class, subject, day, deadline): at least 44 px tall, solid in
/// the area colour when chosen. [done] adds a small tick ("already marked").
class PickChip extends StatelessWidget {
  const PickChip({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.area = Area.pine,
    this.icon,
    this.done = false,
    this.caption,
    this.semanticsLabel,
  });
  final String label;
  final bool selected;
  final VoidCallback? onTap;
  final Area area;
  final IconData? icon;
  final bool done;

  /// Small second line ("Today", "9 students").
  final String? caption;
  final String? semanticsLabel;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(area);
    final fg = selected ? tone.on : s.onSurface;
    final sub = selected ? tone.on.withValues(alpha: 0.85) : s.onSurfaceVariant;
    return Semantics(
      button: true,
      selected: selected,
      label: semanticsLabel ?? [label, if (caption != null) caption!, if (done) context.tr('Done')].join(', '),
      excludeSemantics: true,
      child: PressScale(
        child: AnimatedContainer(
          duration: Motion.fast,
          curve: Motion.curve,
          constraints: const BoxConstraints(minHeight: 46, minWidth: 56),
          decoration: BoxDecoration(
            color: selected ? tone.solid : AppTheme.cardColor(s),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: selected ? tone.solid : s.outlineVariant),
            boxShadow: selected && s.brightness == Brightness.light
                ? [BoxShadow(color: tone.solid.withValues(alpha: 0.25), blurRadius: 10, offset: const Offset(0, 3))]
                : null,
          ),
          child: Material(
            type: MaterialType.transparency,
            child: InkWell(
              borderRadius: BorderRadius.circular(14),
              onTap: onTap == null
                  ? null
                  : () {
                      Haptics.tick();
                      onTap!();
                    },
              child: Padding(
                padding: EdgeInsets.symmetric(horizontal: 14, vertical: caption == null ? 4 : 5),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  if (done) ...[
                    Icon(Icons.check_circle_rounded, size: 18, color: selected ? tone.on : context.area(Area.leaf).solid),
                    const SizedBox(width: 6),
                  ] else if (icon != null) ...[
                    Icon(icon, size: 18, color: selected ? tone.on : tone.solid),
                    const SizedBox(width: 6),
                  ],
                  Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(label, maxLines: 1, style: t.textTheme.labelLarge?.copyWith(color: fg, fontSize: context.isUrdu ? 15 : 14)),
                    if (caption != null)
                      Text(caption!, maxLines: 1, style: t.textTheme.labelSmall?.copyWith(color: sub, fontWeight: FontWeight.w500, height: context.isUrdu ? 1.6 : 1.2)),
                  ]),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// [PickChip]s in one row that scrolls sideways (bleeds to the screen edge).
class PickChipRow extends StatelessWidget {
  const PickChipRow({super.key, required this.children, this.padding = const EdgeInsets.symmetric(horizontal: 16)});
  final List<Widget> children;
  final EdgeInsets padding;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: padding,
        clipBehavior: Clip.none,
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          for (var i = 0; i < children.length; i++) ...[if (i > 0) const SizedBox(width: 8), children[i]],
        ]),
      );
}

/// Small quiet heading above a group of fields or chips.
class FieldLabel extends StatelessWidget {
  const FieldLabel(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(children: [
        Expanded(child: Text(text, style: t.textTheme.labelMedium?.copyWith(color: t.colorScheme.onSurfaceVariant))),
        if (trailing != null) trailing!,
      ]),
    );
  }
}

/// The bar that keeps a screen's main action above the keyboard and the
/// phone's home line: card colour, a hairline on top.
class StickyActionBar extends StatelessWidget {
  const StickyActionBar({super.key, required this.child, this.summary});
  final Widget child;

  /// Optional line above the button ("8 present · 1 absent").
  final Widget? summary;
  @override
  Widget build(BuildContext context) => StickyBarMark(child: _bar(context));

  Widget _bar(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: AppTheme.cardColor(s),
        border: Border(top: BorderSide(color: s.outlineVariant)),
        boxShadow: s.brightness == Brightness.dark
            ? null
            : [BoxShadow(color: const Color(0xFF12332B).withValues(alpha: 0.06), blurRadius: 14, offset: const Offset(0, -4))],
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (summary != null) ...[summary!, const SizedBox(height: 8)],
            child,
          ]),
        ),
      ),
    );
  }
}

/// Grade in a rounded badge; the colour follows the percentage when known.
class GradeBadge extends StatelessWidget {
  const GradeBadge(this.grade, {super.key, this.percent, this.size = 44});
  final String grade;
  final num? percent;
  final double size;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final tone = percent == null
        ? Tone.info
        : percent! >= 75
            ? Tone.good
            : percent! >= 50
                ? Tone.warn
                : Tone.bad;
    final g = grade.isEmpty ? '—' : grade;
    return Semantics(
      label: '${context.tr('Grade')} $g',
      excludeSemantics: true,
      child: Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: tone.soft(s), borderRadius: BorderRadius.circular(size * 0.3)),
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: Text(g,
                textDirection: TextDirection.ltr,
                style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: size * 0.4, height: 1.1, fontWeight: FontWeight.w600, color: tone.color(s))),
          ),
        ),
      ),
    );
  }
}

/// Bar colour for a percentage: the state colours, softened for dark mode.
Color percentColor(BuildContext context, num percent) {
  final s = Theme.of(context).colorScheme;
  return (percent >= 75 ? Tone.good : percent >= 50 ? Tone.warn : Tone.bad).color(s);
}

/// "3" in a small filled circle followed by a title: one step of a short job.
class StepTitle extends StatelessWidget {
  const StepTitle(this.number, this.title, {super.key, this.area = Area.pine, this.caption});
  final int number;
  final String title;
  final String? caption;
  final Area area;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final tone = context.area(area);
    return Padding(
      padding: const EdgeInsets.only(top: 22, bottom: 10),
      child: Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
        Container(
          width: 28,
          height: 28,
          alignment: Alignment.center,
          decoration: BoxDecoration(color: tone.solid, shape: BoxShape.circle),
          child: Text('$number',
              textDirection: TextDirection.ltr,
              style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 14, height: 1.1, fontWeight: FontWeight.w600, color: tone.on)),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Semantics(header: true, child: Text(title, style: t.textTheme.titleMedium)),
            if (caption != null) Text(caption!, style: t.textTheme.bodySmall),
          ]),
        ),
      ]),
    );
  }
}

/// "More options" that stay folded until asked for (rare fields of a form).
class MoreOptions extends StatefulWidget {
  const MoreOptions({super.key, required this.children, this.label, this.initiallyOpen = false});
  final List<Widget> children;
  final String? label;
  final bool initiallyOpen;
  @override
  State<MoreOptions> createState() => _MoreOptionsState();
}

class _MoreOptionsState extends State<MoreOptions> {
  late bool _open = widget.initiallyOpen;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Align(
        alignment: AlignmentDirectional.centerStart,
        child: TextButton.icon(
          key: const Key('more-options'),
          style: TextButton.styleFrom(minimumSize: const Size(0, 44), padding: const EdgeInsets.symmetric(horizontal: 8)),
          onPressed: () => setState(() => _open = !_open),
          icon: Icon(_open ? Icons.expand_less_rounded : Icons.expand_more_rounded, size: 22),
          label: Text(widget.label ?? context.tr('More options'), style: t.textTheme.labelLarge?.copyWith(color: t.colorScheme.primary)),
        ),
      ),
      AnimatedSize(
        duration: Motion.reduced(context) ? Duration.zero : Motion.normal,
        curve: Motion.curve,
        alignment: Alignment.topCenter,
        child: _open
            ? Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: widget.children),
              )
            : const SizedBox(width: double.infinity),
      ),
    ]);
  }
}

/// "Class 5 - A" from a row with `class.name` / `section.name`.
String classLabelOf(dynamic row) => [jStr(row, ['class.name', 'className']), jStr(row, ['section.name', 'sectionName'])].where((e) => e.isNotEmpty).join(' - ');

/// Numbers and codes shown as one left-to-right unit on the start side.
class Ltr extends StatelessWidget {
  const Ltr(this.text, {super.key, this.style});
  final String text;
  final TextStyle? style;
  @override
  Widget build(BuildContext context) => Text(text, textDirection: TextDirection.ltr, style: style);
}

/// A section heading with a count pill ("Late · 2").
class GroupTitle extends StatelessWidget {
  const GroupTitle(this.text, {super.key, this.count, this.tone = Tone.neutral, this.icon});
  final String text;
  final int? count;
  final Tone tone;
  final IconData? icon;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    return Padding(
      padding: const EdgeInsets.only(top: 14, bottom: 8),
      child: Row(children: [
        if (icon != null) ...[Icon(icon, size: 18, color: tone.color(s)), const SizedBox(width: 6)],
        Semantics(header: true, child: Text(text, style: t.textTheme.titleMedium)),
        if (count != null) ...[
          const SizedBox(width: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 1),
            decoration: BoxDecoration(color: tone.soft(s), borderRadius: BorderRadius.circular(20)),
            child: Text('$count',
                textDirection: TextDirection.ltr,
                style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 12, height: 1.5, fontWeight: FontWeight.w600, color: tone.color(s))),
          ),
        ],
      ]),
    );
  }
}
