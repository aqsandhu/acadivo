/// "What needs you now": the first block of every home screen. A short list of
/// the things waiting for this person today, each with one clear action; when
/// nothing waits, a drawn tick says so.
library;

import 'package:flutter/material.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import 'area_widgets.dart';
import 'feedback.dart';

/// One waiting thing.
@immutable
class NeedItem {
  const NeedItem({
    required this.id,
    required this.area,
    required this.icon,
    required this.text,
    required this.action,
    this.onTap,
  });

  /// Stable id (the widget key becomes `need-<id>`).
  final String id;
  final Area area;
  final IconData icon;

  /// Already translated sentence: "3 classes still need attendance today".
  final String text;

  /// Already translated verb on the pill: "Mark", "Answer", "Pay".
  final String action;
  final VoidCallback? onTap;
}

class NeedsYouCard extends StatelessWidget {
  const NeedsYouCard({super.key, required this.items, this.title, this.doneTitle, this.doneMessage, this.maxItems = 4});
  final List<NeedItem> items;

  /// Defaults to "What needs you now".
  final String? title;

  /// Shown with the tick when [items] is empty (default "All caught up").
  final String? doneTitle;
  final String? doneMessage;

  /// More than this many are folded into the last rows' order (first ones win).
  final int maxItems;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final shown = items.take(maxItems).toList();
    return DecoratedBox(
      key: const Key('needs-you'),
      decoration: BoxDecoration(
        color: AppTheme.cardColor(s),
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        border: Border.all(color: s.outlineVariant),
        boxShadow: AppTheme.cardShadow(s),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        child: Material(
          type: MaterialType.transparency,
          child: shown.isEmpty ? _done(context) : _list(context, shown),
        ),
      ),
    );
  }

  Widget _done(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      key: const Key('needs-you-done'),
      padding: const EdgeInsets.all(16),
      child: Row(children: [
        const DrawnTick(size: 52),
        const SizedBox(width: 14),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(doneTitle ?? context.tr('All caught up'), style: t.textTheme.titleMedium),
            Text(doneMessage ?? context.tr('Nothing is waiting for you right now.'), style: t.textTheme.bodySmall),
          ]),
        ),
      ]),
    );
  }

  Widget _list(BuildContext context, List<NeedItem> shown) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(16, 14, 16, 6),
        child: Row(children: [
          Container(width: 8, height: 8, decoration: const BoxDecoration(color: AppTheme.marigold, shape: BoxShape.circle)),
          const SizedBox(width: 8),
          Expanded(child: Text(title ?? context.tr('What needs you now'), style: t.textTheme.titleMedium)),
        ]),
      ),
      for (var i = 0; i < shown.length; i++) ...[
        if (i > 0) Divider(height: 1, indent: 68, endIndent: 16, color: s.outlineVariant),
        _row(context, shown[i]),
      ],
      const SizedBox(height: 6),
    ]);
  }

  Widget _row(BuildContext context, NeedItem n) {
    final t = Theme.of(context);
    final tone = context.area(n.area);
    return Semantics(
      button: n.onTap != null,
      label: '${n.text}. ${n.action}',
      excludeSemantics: true,
      child: InkWell(
        key: Key('need-${n.id}'),
        onTap: n.onTap,
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(16, 10, 12, 10),
          child: Row(children: [
            AreaIcon.soft(n.area, n.icon),
            const SizedBox(width: 12),
            Expanded(
              // Up to five lines: on a narrow phone with large text the amount at the end of the
              // sentence ("… Rs 50,750") must still be there.
              child: BalancedText(n.text, maxLines: 5, style: t.textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w500)),
            ),
            const SizedBox(width: 10),
            Container(
              constraints: const BoxConstraints(minHeight: 36, minWidth: 60),
              padding: EdgeInsets.symmetric(horizontal: 14, vertical: context.isUrdu ? 0 : 8),
              decoration: BoxDecoration(color: tone.solid, borderRadius: BorderRadius.circular(999)),
              child: Center(
                widthFactor: 1,
                heightFactor: 1,
                child: Text(n.action,
                    style: t.textTheme.labelLarge?.copyWith(
                        color: tone.on, fontSize: context.isUrdu ? 14 : 13, height: context.isUrdu ? 1.7 : 1.2)),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Text that wraps into lines of about the same length, so a sentence never leaves its last
/// word alone on a line (it shows most in Urdu, where one short word under a long line looks
/// like a mistake). One line stays one line.
class BalancedText extends StatelessWidget {
  const BalancedText(this.text, {super.key, this.style, this.maxLines = 3});
  final String text;
  final TextStyle? style;
  final int maxLines;

  @override
  Widget build(BuildContext context) {
    final style = DefaultTextStyle.of(context).style.merge(this.style);
    final plain = Text(text, maxLines: maxLines, overflow: TextOverflow.ellipsis, style: style);
    return LayoutBuilder(builder: (context, box) {
      final max = box.maxWidth;
      if (!max.isFinite || max <= 0) return plain;
      final painter = TextPainter(
        text: TextSpan(text: text, style: style),
        textDirection: Directionality.of(context),
        textScaler: MediaQuery.textScalerOf(context),
        locale: Localizations.maybeLocaleOf(context),
        maxLines: maxLines,
      );
      int linesAt(double w) {
        painter.layout(maxWidth: w);
        return painter.didExceedMaxLines ? maxLines + 1 : painter.computeLineMetrics().length;
      }

      final lines = linesAt(max);
      if (lines <= 1 || lines > maxLines) {
        painter.dispose();
        return plain;
      }
      // The narrowest width that still needs no extra line.
      var lo = max / lines, hi = max;
      for (var i = 0; i < 7 && hi - lo > 2; i++) {
        final mid = (lo + hi) / 2;
        if (linesAt(mid) <= lines) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
      painter.dispose();
      return Align(
        alignment: AlignmentDirectional.centerStart,
        widthFactor: 1,
        child: SizedBox(width: hi.ceilToDouble(), child: plain),
      );
    });
  }
}
