/// Dates and times said the way people say them ("Today", "due in 3 days",
/// "starts in 20 minutes"), plus the few small widgets that show them: a day
/// divider, a calendar tile, a tinted hint strip and the sticky bottom bar.
///
/// Every sentence is one translated string with `{n}` inside, so the Urdu
/// word order is right and the number can never be pulled out of place.
library;

import 'package:flutter/material.dart';
import 'package:intl/intl.dart' show DateFormat;

import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';

DateTime _midnight(DateTime d) => DateTime(d.year, d.month, d.day);

/// Whole days from [now] to [d] by the calendar (tomorrow = 1, yesterday = -1).
int daysFromToday(DateTime d, {DateTime? now}) => _midnight(d).difference(_midnight(now ?? DateTime.now())).inHours ~/ 20;

bool sameDay(DateTime a, DateTime b) => a.year == b.year && a.month == b.month && a.day == b.day;

String _intl(String lang) => lang == 'ur' ? 'ur' : 'en';

/// "Today", "Yesterday", "Tomorrow", a weekday inside the week ("Monday"),
/// else "12 December" (with the year when it is not this year).
String dayWordsFor(String lang, DateTime d, {DateTime? now}) {
  final n = now ?? DateTime.now();
  final diff = daysFromToday(d, now: n);
  if (diff == 0) return translate(lang, 'Today');
  if (diff == -1) return translate(lang, 'Yesterday');
  if (diff == 1) return translate(lang, 'Tomorrow');
  if (diff > 1 && diff < 7 || diff < -1 && diff > -7) return DateFormat('EEEE', _intl(lang)).format(d);
  return DateFormat(d.year == n.year ? 'd MMMM' : 'd MMMM yyyy', _intl(lang)).format(d);
}

/// "Saturday, 26 December" (Urdu: "ہفتہ، 26 دسمبر").
String fullDateWordsFor(String lang, DateTime d, {DateTime? now}) {
  final n = now ?? DateTime.now();
  final date = DateFormat(d.year == n.year ? 'd MMMM' : 'd MMMM yyyy', _intl(lang)).format(d);
  return '${DateFormat('EEEE', _intl(lang)).format(d)}${lang == 'ur' ? '،' : ','} $date';
}

/// "Today, 4:00 PM" · "Tomorrow, 9:00 AM" · "Monday, 4:00 PM" · "12 January, 4:00 PM".
/// The time is isolated, so the Urdu line keeps its order.
String dayTimeWordsFor(String lang, DateTime d, {DateTime? now}) =>
    '${dayWordsFor(lang, d, now: now)}${lang == 'ur' ? '،' : ','} ${ltrIsolate(DateFormat('h:mm a').format(d))}';

/// A loan, a homework, a fee: "Due today", "Due tomorrow", "Due in 3 days",
/// "1 day late", "4 days late".
String dueWordsFor(String lang, DateTime due, {DateTime? now}) {
  final diff = daysFromToday(due, now: now);
  if (diff == 0) return translate(lang, 'Due today');
  if (diff == 1) return translate(lang, 'Due tomorrow');
  if (diff > 1) return translate(lang, 'Due in {n} days', {'n': diff});
  if (diff == -1) return translate(lang, '1 day late');
  return translate(lang, '{n} days late', {'n': -diff});
}

/// How far away a class or meeting is: "Starting now", "Starts in 20 minutes",
/// "Starts in 1 hour", "Starts in about 3 hours", else the day and time.
String startsInWordsFor(String lang, DateTime at, {DateTime? now}) {
  final n = now ?? DateTime.now();
  final mins = (at.difference(n).inSeconds / 60).ceil();
  if (mins <= 0) return translate(lang, 'Starting now');
  if (mins == 1) return translate(lang, 'Starts in 1 minute');
  if (mins < 60) return translate(lang, 'Starts in {n} minutes', {'n': mins});
  if (mins < 90) return translate(lang, 'Starts in 1 hour');
  if (mins < 6 * 60) return translate(lang, 'Starts in about {n} hours', {'n': (mins / 60).round()});
  return dayTimeWordsFor(lang, at, now: n);
}

/// "8 minutes" in words for a headline ("About 8 minutes away").
String minutesWordsFor(String lang, int minutes) =>
    minutes <= 1 ? translate(lang, 'About 1 minute away') : translate(lang, 'About {n} minutes away', {'n': minutes});

extension MomentsX on BuildContext {
  String dayWords(DateTime? d) => d == null ? '—' : dayWordsFor(lang, d);
  String fullDateWords(DateTime? d) => d == null ? '—' : fullDateWordsFor(lang, d);
  String dayTimeWords(DateTime? d) => d == null ? '—' : dayTimeWordsFor(lang, d);
  String dueWords(DateTime? d) => d == null ? '—' : dueWordsFor(lang, d);
  String startsInWords(DateTime? d) => d == null ? '—' : startsInWordsFor(lang, d);
}

/// The day pill between groups of a list ("Today", "Yesterday", "Monday").
class DayDivider extends StatelessWidget {
  const DayDivider(this.label, {super.key});
  final String label;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Center(
        child: Container(
          padding: EdgeInsets.symmetric(horizontal: 12, vertical: context.isUrdu ? 0 : 4),
          decoration: BoxDecoration(
            color: t.colorScheme.surfaceContainerHighest,
            borderRadius: BorderRadius.circular(999),
          ),
          child: Text(label, style: t.textTheme.labelSmall?.copyWith(color: t.colorScheme.onSurfaceVariant, fontWeight: FontWeight.w600)),
        ),
      ),
    );
  }
}

/// A leaf of a wall calendar: the month on a strip of the area colour, the
/// day big under it. Read by screen readers as the full date.
class DateTile extends StatelessWidget {
  const DateTile(this.date, {super.key, this.area = Area.indigo, this.size = 56});
  final DateTime? date;
  final Area area;
  final double size;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final tone = context.area(area);
    final d = date;
    final urdu = context.isUrdu;
    return Semantics(
      label: d == null ? '' : context.fullDateWords(d),
      excludeSemantics: true,
      child: Container(
        width: size,
        height: size * 1.08,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: Color.alphaBlend(tone.soft, AppTheme.cardColor(t.colorScheme)),
          borderRadius: BorderRadius.circular(size * 0.26),
        ),
        child: Column(children: [
          Container(
            height: size * 0.36,
            width: double.infinity,
            alignment: Alignment.center,
            color: tone.solid,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: Text(
                  d == null ? '' : DateFormat('MMM', urdu ? 'ur' : 'en').format(d),
                  maxLines: 1,
                  style: TextStyle(
                    fontFamily: AppTheme.headingFont,
                    fontFamilyFallback: const [AppTheme.urduFont],
                    fontSize: urdu ? 11 : 11.5,
                    height: urdu ? 1.5 : 1.1,
                    fontWeight: FontWeight.w600,
                    color: tone.on,
                  ),
                ),
              ),
            ),
          ),
          Expanded(
            child: Center(
              child: Text(
                d == null ? '—' : '${d.day}',
                textDirection: TextDirection.ltr,
                style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: size * 0.4, height: 1, fontWeight: FontWeight.w600, color: tone.text),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}

/// A quiet tinted strip with an icon and one sentence (a hint, a state).
class HintStrip extends StatelessWidget {
  const HintStrip(this.text, {super.key, this.icon = Icons.info_outline_rounded, this.tone, this.area, this.trailing});
  final String text;
  final IconData icon;

  /// Meaning colour (good / warn / bad / info) …
  final Tone? tone;

  /// … or the area colour of the page.
  final Area? area;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final c = tone != null ? tone!.color(s) : context.area(area ?? Area.pine).text;
    final bg = tone != null ? tone!.soft(s) : context.area(area ?? Area.pine).soft;
    return Container(
      padding: const EdgeInsetsDirectional.fromSTEB(12, 8, 12, 8),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(14)),
      child: Row(children: [
        Icon(icon, size: 20, color: c),
        const SizedBox(width: 10),
        Expanded(child: Text(text, style: t.textTheme.bodyMedium?.copyWith(color: c, fontWeight: FontWeight.w600))),
        if (trailing != null) ...[const SizedBox(width: 8), trailing!],
      ]),
    );
  }
}

/// The bar that sticks above the bottom edge and holds the page's one main
/// action (and, when given, the total next to it).
/// Marks a bar that is fixed at the bottom of a page inside the page body (Save, Place order).
/// A toast asks [stickyBarHeight] how tall the bar of the page on top is and floats above it,
/// so a message never covers the button it talks about.
class StickyBarMark extends StatefulWidget {
  const StickyBarMark({super.key, required this.child});
  final Widget child;

  static final _live = <State<StickyBarMark>>{};

  /// Height of the tallest marked bar on the page currently on top (0 when there is none).
  static double stickyBarHeight() {
    var h = 0.0;
    for (final st in _live) {
      if (!st.mounted || !(st as _StickyBarMarkState)._active || ModalRoute.of(st.context)?.isCurrent == false) continue;
      final box = st.context.findRenderObject();
      if (box is! RenderBox || !box.hasSize || _inScaffoldSlot(st.context, box)) continue;
      if (box.size.height > h) h = box.size.height;
    }
    return h;
  }

  /// True when the bar is its page's `Scaffold.bottomNavigationBar`: the Scaffold itself already
  /// lifts a floating toast above that slot, so counting the bar again would push the toast into
  /// the middle of the page.
  static bool _inScaffoldSlot(BuildContext context, RenderBox bar) {
    final scaffold = Scaffold.maybeOf(context);
    final page = scaffold?.context.findRenderObject();
    if (scaffold?.widget.bottomNavigationBar == null || page is! RenderBox || !page.hasSize) return false;
    final gap = page.size.height - bar.localToGlobal(Offset(0, bar.size.height), ancestor: page).dy;
    return gap.abs() < 1 && bar.size.width == page.size.width;
  }

  @override
  State<StickyBarMark> createState() => _StickyBarMarkState();
}

class _StickyBarMarkState extends State<StickyBarMark> {
  bool _active = true;

  @override
  void activate() {
    super.activate();
    _active = true;
  }

  @override
  void deactivate() {
    _active = false;
    super.deactivate();
  }

  @override
  void initState() {
    super.initState();
    StickyBarMark._live.add(this);
  }

  @override
  void dispose() {
    StickyBarMark._live.remove(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

class StickyBar extends StatelessWidget {
  const StickyBar({super.key, required this.child});
  final Widget child;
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
            : [BoxShadow(color: s.shadow.withValues(alpha: 0.07), blurRadius: 16, offset: const Offset(0, -4))],
      ),
      child: SafeArea(top: false, child: Padding(padding: const EdgeInsets.fromLTRB(16, 10, 16, 10), child: child)),
    );
  }
}

/// A small icon with a few words, used in rows of facts ("4:00 PM", "Room 3").
class IconWords extends StatelessWidget {
  const IconWords(this.icon, this.text, {super.key, this.color, this.bold = false});
  final IconData icon;
  final String text;
  final Color? color;
  final bool bold;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final c = color ?? t.colorScheme.onSurfaceVariant;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Icon(icon, size: 16, color: c),
      const SizedBox(width: 5),
      Flexible(
        child: Text(text,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: t.textTheme.bodySmall?.copyWith(color: c, fontWeight: bold ? FontWeight.w600 : null)),
      ),
    ]);
  }
}

/// Style for words a person typed (a message, a notice, a name): Urdu inside
/// the English app gets the Nastaliq font and its tall lines; English inside
/// the Urdu app gets normal Latin line spacing instead of Nastaliq's.
TextStyle? writtenStyle(BuildContext context, TextStyle? base, String text) {
  final rtl = startsRtl(text);
  if (rtl == true && !context.isUrdu) {
    return base?.copyWith(fontFamilyFallback: const [AppTheme.urduFont], height: AppTheme.urduLineHeight);
  }
  if (rtl == false && context.isUrdu) return base?.copyWith(height: 1.45);
  return base;
}

/// Alignment for user-written text whose own direction may differ from the
/// app's: the block always starts on the app's start side (right in Urdu),
/// only the words inside keep their own order.
TextAlign appStart(BuildContext context) => Directionality.of(context) == TextDirection.rtl ? TextAlign.right : TextAlign.left;
