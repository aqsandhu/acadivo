/// Small, reusable building blocks shared by every screen.
library;

import 'package:flutter/material.dart';

import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import 'app_image.dart';
import 'area_app_bar.dart';
import 'area_widgets.dart';
import 'feedback.dart';
import 'illustrations.dart';
import 'moments.dart';

export '../../core/areas.dart';
export '../../core/motion.dart';
export 'area_app_bar.dart';
export 'area_widgets.dart';
export 'feedback.dart';
export 'illustrations.dart';
export 'moments.dart';
export 'needs_you.dart';
export 'school_sky.dart';

const kPagePadding = EdgeInsets.fromLTRB(16, 12, 16, 24);

/// Room a list keeps free under a floating "Add" button, so its last row can be scrolled clear of
/// the button: the button (56) and its margin (16), some air, and the phone's own bottom bar
/// (gesture area), which the button sits above.
double fabClearance(BuildContext context) => 96 + MediaQuery.viewPaddingOf(context).bottom;

/// [base] with the bottom of [fabClearance]: the padding of every list on a screen with a floating button.
EdgeInsets underFab(BuildContext context, [EdgeInsets base = kPagePadding]) => base.copyWith(bottom: fabClearance(context));

void showToast(BuildContext context, String message, {bool error = false}) {
  final m = ScaffoldMessenger.maybeOf(context);
  if (m == null) return;
  m
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: Row(children: [
        Icon(error ? Icons.error_outline_rounded : Icons.check_circle_rounded,
            size: 20, color: error ? Colors.white : Theme.of(context).colorScheme.inversePrimary),
        const SizedBox(width: 10),
        Expanded(child: Text(message, style: error ? const TextStyle(color: Colors.white) : null)),
      ]),
      backgroundColor: error ? AppTheme.danger : null,
      // Above a page's fixed bottom bar: the message must not hide the button it is about.
      margin: EdgeInsets.fromLTRB(16, 8, 16, 12 + StickyBarMark.stickyBarHeight()),
    ));
}

/// Human text for any error, translated when we know the sentence.
String errorText(BuildContext context, Object e) => e is ApiException ? context.tr(e.message, e.args) : context.tr('Something went wrong.');

/// Runs [action], showing errors as a toast. Returns true on success (with a
/// light vibration when [success] is shown).
Future<bool> guard(BuildContext context, Future<void> Function() action, {String? success}) async {
  try {
    await action();
    if (success != null) Haptics.saved(); // a light tap in the hand: it is saved
    if (success != null && context.mounted) showToast(context, success);
    return true;
  } catch (e) {
    if (context.mounted) showToast(context, errorText(context, e), error: true);
    return false;
  }
}

/// [sticky]: a tap beside the question does not close it. For questions about money, where a
/// second quick tap on the button underneath would otherwise make the question vanish.
Future<bool> confirm(BuildContext context, String title, {String? message, String? yes, bool danger = false, bool sticky = false}) async {
  final r = await showDialog<bool>(
    context: context,
    barrierDismissible: !sticky,
    builder: (c) => AlertDialog(
      scrollable: true, // long words, large letters, a small phone
      title: Text(title),
      content: message == null ? null : Text(message),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c, false), child: Text(c.tr('Cancel'))),
        FilledButton(
          style: FilledButton.styleFrom(
            minimumSize: const Size(88, 44),
            backgroundColor: danger ? AppTheme.danger : null,
          ),
          onPressed: () => Navigator.pop(c, true),
          child: Text(yes ?? c.tr('Yes')),
        ),
      ],
    ),
  );
  return r ?? false;
}

/// Opens [page]; it stays in the area (colour + icon) of the screen it was opened from.
Future<T?> push<T>(BuildContext context, Widget page) {
  final scoped = AreaScope.carry(context, page);
  return Navigator.of(context).push<T>(MaterialPageRoute(builder: (_) => scoped));
}

/// A notice above a search box that makes room while the phone's keyboard is open: otherwise the
/// first result is pushed behind the keyboard. It stays alive (a sheet may have been opened from it).
class AwayWhileTyping extends StatefulWidget {
  const AwayWhileTyping({super.key, required this.child});
  final Widget child;
  @override
  State<AwayWhileTyping> createState() => _AwayWhileTypingState();
}

class _AwayWhileTypingState extends State<AwayWhileTyping> with WidgetsBindingObserver {
  // Read from the phone itself: inside a Scaffold the MediaQuery no longer tells of the keyboard.
  bool _typing = false;

  void _look() {
    final now = View.of(context).viewInsets.bottom > 0;
    if (now != _typing) setState(() => _typing = now);
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _typing = View.of(context).viewInsets.bottom > 0;
  }

  @override
  void didChangeMetrics() => _look();

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Offstage(offstage: _typing, child: widget.child);
}

/// The scrolling body of a [Form]. Unlike a [ListView] it keeps every field in the tree, also the
/// ones scrolled far away: a [Form] checks only the fields that are there, so in a lazy list an
/// empty box above the screen was not noticed and "Save" went to the server without it.
class FormScroll extends StatelessWidget {
  const FormScroll({super.key, required this.children, this.padding, this.controller});
  final List<Widget> children;
  final EdgeInsetsGeometry? padding;
  final ScrollController? controller;
  @override
  Widget build(BuildContext context) =>
      SingleChildScrollView(controller: controller, padding: padding, child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children));
}

/// White card on the mist page: hairline, 20 px corners and the one soft
/// shadow (border only at night). With [onTap] the whole card is the button.
class AppCard extends StatelessWidget {
  const AppCard({
    super.key,
    required this.child,
    this.onTap,
    this.padding = const EdgeInsets.all(14),
    this.color,
    this.radius = AppTheme.cardRadius,
  });
  final Widget child;
  final VoidCallback? onTap;
  final EdgeInsetsGeometry padding;

  /// A tint instead of white (e.g. a soft area or warning colour).
  final Color? color;
  final double radius;

  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final r = BorderRadius.circular(radius);
    final inner = Padding(padding: padding, child: child);
    final card = DecoratedBox(
      decoration: BoxDecoration(
        color: color ?? AppTheme.cardColor(s),
        borderRadius: r,
        border: Border.all(color: color == null ? s.outlineVariant : s.outlineVariant.withValues(alpha: 0.5)),
        boxShadow: color == null ? AppTheme.cardShadow(s) : null,
      ),
      child: ClipRRect(
        borderRadius: r,
        child: Material(
          type: MaterialType.transparency,
          child: onTap == null ? inner : InkWell(onTap: onTap, child: inner),
        ),
      ),
    );
    return onTap == null ? card : PressScale(scale: 0.985, child: card);
  }
}

/// Several [ListRow]s in one card with hairlines between them.
class RowGroup extends StatelessWidget {
  const RowGroup({super.key, required this.children, this.indent = 66});
  final List<Widget> children;

  /// Where the hairline starts (66 = after a 40 px icon; 14 = full width).
  final double indent;
  @override
  Widget build(BuildContext context) => AppCard(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          for (var i = 0; i < children.length; i++) ...[
            if (i > 0) Divider(height: 1, indent: indent, endIndent: 14),
            children[i],
          ],
        ]),
      );
}

/// Heading of a block on a page (24 px above, Lexend 16).
class SectionTitle extends StatelessWidget {
  const SectionTitle(this.text, {super.key, this.trailing, this.icon, this.area});
  final String text;
  final Widget? trailing;

  /// Optional small area icon in front of the heading.
  final IconData? icon;
  final Area? area;
  @override
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.only(top: 22, bottom: trailing == null ? 10 : 4),
        child: Row(children: [
          if (icon != null) ...[
            Icon(icon, size: 20, color: context.area(area ?? Area.pine).solid),
            const SizedBox(width: 8),
          ],
          Expanded(child: Semantics(header: true, child: Text(text, style: Theme.of(context).textTheme.titleMedium))),
          if (trailing != null) trailing!,
        ]),
      );
}

/// Small pill for a state: "Present", "Overdue". Colour follows the meaning.
class StatusChip extends StatelessWidget {
  const StatusChip(this.label, {super.key, this.tone, this.icon});
  final String label;
  final Tone? tone;
  final IconData? icon;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final tn = tone ?? toneForStatus(label);
    final c = tn.color(s);
    return Container(
      padding: EdgeInsets.symmetric(horizontal: 10, vertical: context.isUrdu ? 0 : 4),
      decoration: BoxDecoration(color: tn.soft(s), borderRadius: BorderRadius.circular(20)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (icon != null) ...[Icon(icon, size: 14, color: c), const SizedBox(width: 4)],
        Flexible(
          child: Text(
            context.tr(statusLabel(label)),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(color: c, fontWeight: FontWeight.w700),
          ),
        ),
      ]),
    );
  }
}

/// "HALF_DAY" → "Half day" (then translated).
String statusLabel(String raw) {
  if (raw.isEmpty) return raw;
  // Only enum-like codes (LATIN CAPITALS, digits, "_"): Urdu text has no letter case, and
  // "کمرہ R-3" must not become "کمرہ r-3".
  if (!RegExp(r'^[A-Z][A-Z0-9_]*$').hasMatch(raw)) return raw;
  final s = raw.replaceAll('_', ' ').toLowerCase();
  return s[0].toUpperCase() + s.substring(1);
}

class Avatar extends StatelessWidget {
  const Avatar({super.key, required this.name, this.url = '', this.radius = 22});
  final String name;
  final String url;
  final double radius;

  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    final initials = parts.isEmpty ? '?' : parts.take(2).map((p) => p.characters.first.toUpperCase()).join();
    // Each person keeps one quiet colour (from their name), so a list is easier to scan.
    const tints = [Area.pine, Area.sky, Area.violet, Area.teal, Area.indigo, Area.coral, Area.rose, Area.clay, Area.leaf];
    final tone = context.area(parts.isEmpty ? Area.slate : tints[name.trim().toLowerCase().codeUnits.fold<int>(0, (a, b) => a + b) % tints.length]);
    final fallback = CircleAvatar(
      radius: radius,
      backgroundColor: Color.alphaBlend(tone.soft, AppTheme.cardColor(s)),
      child: Text(initials,
          style: TextStyle(
              fontFamily: AppTheme.headingFont,
              fontFamilyFallback: const [AppTheme.urduFont],
              color: tone.text,
              fontWeight: FontWeight.w600,
              fontSize: radius * 0.72,
              height: 1.1)),
    );
    if (!url.startsWith('http')) return fallback;
    final px = (radius * 2 * MediaQuery.devicePixelRatioOf(context)).round();
    return ClipOval(
      child: AppNetworkImage(
        url: url,
        width: radius * 2,
        height: radius * 2,
        fit: BoxFit.cover,
        memCacheWidth: px, // decode small: saves memory on old phones
        placeholder: (_, __) => fallback,
        errorWidget: (_, __, ___) => fallback,
      ),
    );
  }
}

/// Nothing here yet: an icon on a soft circle, a friendly sentence and an
/// optional first step. Prefer [FriendlyEmpty] on feature screens (it has the
/// area's picture).
class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.message, this.icon = Icons.inbox_outlined, this.action, this.area = Area.pine});
  final String message;
  final IconData icon;
  final Widget? action;
  final Area area;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final tone = context.area(area);
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(32),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Container(
            width: 96,
            height: 96,
            decoration: BoxDecoration(color: tone.soft, shape: BoxShape.circle),
            child: Icon(icon, size: 44, color: tone.solid),
          ),
          const SizedBox(height: 16),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 320),
            child: Text(message, textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodyLarge?.copyWith(color: s.onSurfaceVariant)),
          ),
          if (action != null) ...[const SizedBox(height: 18), action!],
        ]),
      ),
    );
  }
}

/// Empty screen with the area's drawn picture: says what will appear here and
/// offers the first step.
///
/// ```dart
/// FriendlyEmpty(area: Area.violet, title: title, message: whatWillAppearHere,
///   actionLabel: firstStep, onAction: _request)
/// ```
class FriendlyEmpty extends StatelessWidget {
  const FriendlyEmpty({
    super.key,
    required this.message,
    this.title,
    this.area = Area.pine,
    this.picture = SpotPicture.ofArea,
    this.actionLabel,
    this.actionIcon,
    this.onAction,
    this.compact = false,
    this.examples = const [],
  });
  final String message;
  final String? title;
  final Area area;

  /// A picture other than the area's own (the school van).
  final SpotPicture picture;

  /// With [onAction]: the one main button under the text.
  final String? actionLabel;
  final IconData? actionIcon;
  final VoidCallback? onAction;

  /// Smaller picture and padding, for an empty block inside a page.
  final bool compact;

  /// Already translated lines under "For example": what people use this page for. Never data.
  final List<String> examples;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Center(
      child: SingleChildScrollView(
        padding: EdgeInsets.all(compact ? 16 : 32),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          SpotIllustration(area, size: compact ? 96 : 136, picture: picture),
          SizedBox(height: compact ? 8 : 14),
          if (title != null) ...[
            Text(title!, textAlign: TextAlign.center, style: t.textTheme.titleMedium),
            const SizedBox(height: 4),
          ],
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 320),
            child: Text(message,
                textAlign: TextAlign.center,
                style: (title == null ? t.textTheme.bodyLarge : t.textTheme.bodyMedium)?.copyWith(color: t.colorScheme.onSurfaceVariant)),
          ),
          if (examples.isNotEmpty) ...[
            const SizedBox(height: 16),
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 340),
              child: Container(
                width: double.infinity,
                padding: const EdgeInsetsDirectional.fromSTEB(14, 10, 14, 12),
                decoration: BoxDecoration(color: context.area(area).soft, borderRadius: BorderRadius.circular(16)),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(context.tr('For example'), style: t.textTheme.labelMedium?.copyWith(color: context.area(area).text)),
                  for (final e in examples)
                    Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Padding(
                          padding: EdgeInsets.only(top: context.isUrdu ? 9 : 5),
                          child: Icon(Icons.chat_bubble_outline_rounded, size: 16, color: context.area(area).text),
                        ),
                        const SizedBox(width: 8),
                        Expanded(child: Text(e, style: t.textTheme.bodyMedium)),
                      ]),
                    ),
                ]),
              ),
            ),
          ],
          if (actionLabel != null && onAction != null) ...[
            const SizedBox(height: 18),
            FilledButton.icon(
              style: FilledButton.styleFrom(minimumSize: const Size(240, 52)),
              onPressed: onAction,
              icon: Icon(actionIcon ?? Icons.add_rounded, size: 20),
              label: Text(actionLabel!),
            ),
          ],
        ]),
      ),
    );
  }
}

/// Something went wrong while loading: says what to do and offers "Try again".
class ErrorState extends StatelessWidget {
  const ErrorState({super.key, required this.error, required this.onRetry});
  final Object error;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) {
    final offline = error is ApiException && (error as ApiException).isNetwork;
    return EmptyState(
      area: offline ? Area.slate : Area.coral,
      icon: offline ? Icons.wifi_off_rounded : Icons.error_outline_rounded,
      message: offline ? context.tr('No internet. Connect and try again.') : errorText(context, error),
      action: FilledButton.tonalIcon(
        style: FilledButton.styleFrom(minimumSize: const Size(160, 48)),
        onPressed: onRetry,
        icon: const Icon(Icons.refresh_rounded),
        label: Text(context.tr('Try again')),
      ),
    );
  }
}

/// Placeholder rows with a soft shimmer, shown while the first page loads.
class SkeletonList extends StatelessWidget {
  const SkeletonList({super.key, this.rows = 6, this.inline = false});
  final int rows;

  /// True inside a page that already scrolls and has its own side margins.
  final bool inline;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return Shimmer(
      child: ListView.separated(
        // Only as tall as its rows, so it can also sit inside another list.
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        padding: inline ? EdgeInsets.zero : kPagePadding,
        itemCount: rows,
        separatorBuilder: (_, __) => const SizedBox(height: 10),
        itemBuilder: (_, i) => Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: AppTheme.cardColor(s),
            borderRadius: BorderRadius.circular(AppTheme.cardRadius),
            border: Border.all(color: s.outlineVariant),
          ),
          child: Row(children: [
            const SkeletonBox(height: 40, radius: 11, width: 40),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                FractionallySizedBox(widthFactor: i.isEven ? 0.8 : 0.6, child: const SkeletonBox(height: 13)),
                const SizedBox(height: 9),
                const SkeletonBox(width: 120, height: 11),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Thin strip telling the user they are looking at saved (offline) data.
class SavedDataStrip extends StatelessWidget {
  const SavedDataStrip({super.key});
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return Container(
      width: double.infinity,
      color: s.tertiaryContainer,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
      child: Row(children: [
        Icon(Icons.history_rounded, size: 16, color: s.onTertiaryContainer),
        const SizedBox(width: 8),
        Expanded(
          child: Text(context.tr('Showing saved data'), style: Theme.of(context).textTheme.labelMedium?.copyWith(color: s.onTertiaryContainer)),
        ),
      ]),
    );
  }
}

/// One number of a home screen. Two per row on a phone (see [StatGrid]).
/// The number sits on the start side (right in Urdu) and stays left-to-right;
/// with [onTap] the tile opens the screen behind the number.
class StatTile extends StatelessWidget {
  const StatTile({
    super.key,
    required this.label,
    required this.value,
    required this.icon,
    this.area,
    this.color,
    this.onTap,
    this.caption,
  });
  final String label;
  final String value;
  final IconData icon;

  /// The area the number belongs to (preferred over [color]).
  final Area? area;

  /// Only for a state colour (success / warning); otherwise give [area].
  final Color? color;
  final VoidCallback? onTap;

  /// Optional third line in the tone of the number ("2 late").
  final String? caption;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = area == null ? null : context.area(area!);
    final c = tone?.solid ?? color ?? s.primary;
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 10, 12),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            // Fixed height: a long value ("Rs 1,250,000") shrinks to fit instead of
            // wrapping, and the row of tiles can measure itself reliably.
            SizedBox(
              height: 30,
              child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: AlignmentDirectional.centerStart,
                child: Text(value,
                    textDirection: TextDirection.ltr,
                    style: TextStyle(
                        fontFamily: AppTheme.headingFont,
                        fontSize: 22,
                        fontWeight: FontWeight.w600,
                        height: 1.15,
                        color: s.onSurface,
                        fontFeatures: const [FontFeature.tabularFigures()])),
              ),
            ),
            const SizedBox(height: 2),
            Text(label, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
            if (caption != null) Text(caption!, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.labelSmall?.copyWith(color: tone?.text ?? c)),
          ]),
        ),
        const SizedBox(width: 6),
        Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            color: tone?.soft ?? c.withValues(alpha: s.brightness == Brightness.dark ? 0.18 : 0.12),
            borderRadius: BorderRadius.circular(10),
          ),
          child: Icon(icon, color: c, size: 19),
        ),
      ]),
    );
  }
}

/// Stat tiles in rows of two (four on wide screens). Heights follow the
/// content, so large fonts and Urdu text never overflow.
class StatGrid extends StatelessWidget {
  const StatGrid(this.tiles, {super.key});
  final List<Widget> tiles;
  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (context, c) {
        final perRow = c.maxWidth >= 560 ? 4 : 2;
        return Column(children: [
          for (var i = 0; i < tiles.length; i += perRow)
            Padding(
              padding: EdgeInsets.only(top: i == 0 ? 0 : 10),
              child: IntrinsicHeight(
                child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  for (var j = i; j < i + perRow; j++) ...[
                    if (j > i) const SizedBox(width: 10),
                    Expanded(child: j < tiles.length ? tiles[j] : const SizedBox.shrink()),
                  ],
                ]),
              ),
            ),
        ]);
      });
}

/// A responsive grid that does not scroll on its own (lives inside a ListView).
/// For home-screen jobs use [FeatureTileGrid].
class TileGrid extends StatelessWidget {
  const TileGrid({super.key, required this.children, this.minTileWidth = 104, this.aspect = 1.0});
  final List<Widget> children;
  final double minTileWidth;
  final double aspect;
  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (context, c) {
        final cols = (c.maxWidth / minTileWidth).floor().clamp(2, 6);
        return GridView.count(
          crossAxisCount: cols,
          shrinkWrap: true,
          padding: EdgeInsets.zero,
          physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 10,
          crossAxisSpacing: 10,
          childAspectRatio: aspect,
          children: children,
        );
      });
}

/// Large, friendly action button (easy for anyone to tap). Give [area] so the
/// tile carries the area colour; [color] is only for a one-off tint.
class ActionTile extends StatelessWidget {
  const ActionTile({
    super.key,
    required this.label,
    required this.icon,
    required this.onTap,
    this.area,
    this.color,
    this.badge = 0,
  });
  final String label;
  final IconData icon;
  final Area? area;
  final Color? color;
  final VoidCallback onTap;
  final int badge;
  @override
  Widget build(BuildContext context) {
    if (area != null) return FeatureTile(label: label, icon: icon, area: area!, onTap: onTap, count: badge);
    final c = color ?? Theme.of(context).colorScheme.primary;
    return AppCard(
      onTap: onTap,
      radius: 18,
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
      child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
        Badge(
          isLabelVisible: badge > 0,
          label: Text('$badge'),
          child: Container(
            padding: const EdgeInsets.all(11),
            decoration: BoxDecoration(color: c.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(14)),
            child: Icon(icon, color: c, size: 24),
          ),
        ),
        const SizedBox(height: 6),
        Flexible(
          child: Text(label,
              maxLines: 2,
              textAlign: TextAlign.center,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(height: context.isUrdu ? 1.7 : 1.15)),
        ),
      ]),
    );
  }
}

class InfoRow extends StatelessWidget {
  const InfoRow(this.label, this.value, {super.key, this.bold = false});
  final String label;
  final String value;
  final bool bold;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(flex: 4, child: Text(label, style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant))),
        const SizedBox(width: 12),
        Expanded(
          flex: 6,
          child: Text(value.isEmpty ? '—' : value,
              textAlign: TextAlign.end, style: t.textTheme.bodyMedium?.copyWith(fontWeight: bold ? FontWeight.w700 : FontWeight.w500)),
        ),
      ]),
    );
  }
}

/// Horizontal progress bar with a label, e.g. attendance %.
class PercentBar extends StatelessWidget {
  const PercentBar({super.key, required this.percent, this.color});
  final num percent;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final p = (percent / 100).clamp(0.0, 1.0).toDouble();
    final c = color ??
        (p >= 0.75
            ? AppTheme.success
            : p >= 0.5
                ? AppTheme.warning
                : AppTheme.danger);
    return ClipRRect(
      borderRadius: BorderRadius.circular(8),
      child: LinearProgressIndicator(value: p, minHeight: 8, color: c, backgroundColor: c.withValues(alpha: 0.15)),
    );
  }
}

/// Primary button that shows a spinner while [busy].
class BusyButton extends StatelessWidget {
  const BusyButton({super.key, required this.label, required this.onPressed, this.busy = false, this.icon});
  final String label;
  final VoidCallback? onPressed;
  final bool busy;
  final IconData? icon;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return PressScale(
      scale: 0.98,
      enabled: !busy && onPressed != null,
      child: FilledButton(
        // While busy the button keeps its colour (a grey button reads as "broken").
        style: busy ? FilledButton.styleFrom(disabledBackgroundColor: s.primary.withValues(alpha: 0.85), disabledForegroundColor: s.onPrimary) : null,
        onPressed: busy ? null : onPressed,
        child: busy
            ? SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: s.onPrimary))
            : Row(mainAxisSize: MainAxisSize.min, children: [
                if (icon != null) ...[Icon(icon, size: 20), const SizedBox(width: 8)],
                // A long label on a narrow phone ("Send code to my phone") takes a second line instead of being cut.
                Flexible(child: Text(label, maxLines: 2, textAlign: TextAlign.center, overflow: TextOverflow.ellipsis)),
              ]),
      ),
    );
  }
}

/// A text box that takes the direction of what is being typed in it: English typed inside the
/// Urdu app (or Urdu inside the English one) keeps its "?" and "." on the right side. Empty or
/// digits only: the app's own direction.
///
/// ```dart
/// TypedDirection(controller: c, builder: (context, direction) => TextField(controller: c, textDirection: direction))
/// ```
class TypedDirection extends StatelessWidget {
  const TypedDirection({super.key, required this.controller, required this.builder});
  final TextEditingController controller;
  final Widget Function(BuildContext context, TextDirection? direction) builder;
  @override
  Widget build(BuildContext context) => ValueListenableBuilder<TextEditingValue>(
        valueListenable: controller,
        builder: (context, value, _) => builder(context, textDirectionOf(value.text)),
      );
}

/// Direction of user-written [text]: its own script decides, not the app language.
TextDirection? textDirectionOf(String text) => switch (startsRtl(text)) {
      true => TextDirection.rtl,
      false => TextDirection.ltr,
      null => null,
    };

/// `DropdownButtonFormField` that also fits Urdu: the default "dense" button
/// is only as tall as one Latin line and cuts tall Nastaliq letters.
class AppDropdown<T> extends StatelessWidget {
  const AppDropdown({
    super.key,
    required this.items,
    required this.onChanged,
    this.value,
    this.decoration = const InputDecoration(),
    this.validator,
    this.isExpanded = true,
  });
  final List<DropdownMenuItem<T>> items;
  final ValueChanged<T?>? onChanged;
  final T? value;
  final InputDecoration decoration;
  final FormFieldValidator<T>? validator;
  final bool isExpanded;
  @override
  Widget build(BuildContext context) {
    final urdu = context.isUrdu;
    return DropdownButtonFormField<T>(
      value: value,
      items: items,
      onChanged: onChanged,
      // The non-dense button is already 48 px tall: less padding keeps the
      // field the same height as the text fields around it.
      decoration: urdu ? decoration.copyWith(contentPadding: const EdgeInsetsDirectional.fromSTEB(16, 6, 12, 2)) : decoration,
      validator: validator,
      isExpanded: isExpanded,
      isDense: !urdu,
      borderRadius: BorderRadius.circular(14),
    );
  }
}
