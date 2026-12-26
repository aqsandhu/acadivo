/// Small building blocks shared by the management screens (principal,
/// administration, super admin): search box, filter chips, the hand-over
/// card after an account is created, action sheets with the dangerous
/// action last and apart, and the "careful" zone at the end of a page.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../common/widgets.dart';

/// Search box of a list page. Calls [onChanged] shortly after typing stops
/// (and at once on the keyboard's search key).
class SearchBox extends StatefulWidget {
  const SearchBox({super.key, required this.hint, required this.onChanged, this.fieldKey});
  final String hint;
  final ValueChanged<String> onChanged;
  final Key? fieldKey;
  @override
  State<SearchBox> createState() => _SearchBoxState();
}

class _SearchBoxState extends State<SearchBox> {
  final _c = TextEditingController();
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    _c.dispose();
    super.dispose();
  }

  void _fire(String v, {bool now = false}) {
    _debounce?.cancel();
    if (now) return widget.onChanged(v.trim());
    _debounce = Timer(const Duration(milliseconds: 450), () {
      if (mounted) widget.onChanged(v.trim());
    });
  }

  @override
  Widget build(BuildContext context) => TextField(
        key: widget.fieldKey,
        controller: _c,
        textInputAction: TextInputAction.search,
        decoration: InputDecoration(
          hintText: widget.hint,
          prefixIcon: const Icon(Icons.search_rounded),
          suffixIcon: ValueListenableBuilder(
            valueListenable: _c,
            builder: (context, v, _) => v.text.isEmpty
                ? const SizedBox.shrink()
                : IconButton(
                    tooltip: context.tr('Clear'),
                    icon: const Icon(Icons.close_rounded, size: 20),
                    onPressed: () {
                      _c.clear();
                      _fire('', now: true);
                    },
                  ),
          ),
        ),
        onChanged: _fire,
        onSubmitted: (v) => _fire(v, now: true),
      );
}

/// One row of filter chips that scrolls sideways; [options] are
/// (value, English label) pairs.
class FilterBar<T> extends StatelessWidget {
  const FilterBar({super.key, required this.options, required this.value, required this.onChanged, this.padding = const EdgeInsets.fromLTRB(16, 10, 16, 6)});
  final List<(T, String)> options;
  final T value;
  final ValueChanged<T> onChanged;
  final EdgeInsets padding;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: padding,
        child: Row(children: [
          for (final o in options)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: 8),
              child: ChoiceChip(
                showCheckmark: false,
                label: Text(context.tr(o.$2)),
                selected: value == o.$1,
                onSelected: (_) => onChanged(o.$1),
              ),
            ),
        ]),
      );
}

/// An amount (or any number) as a left-to-right block in the heading font.
class BigNumber extends StatelessWidget {
  const BigNumber(this.text, {super.key, this.size = 18, this.color});
  final String text;
  final double size;
  final Color? color;
  @override
  Widget build(BuildContext context) => Text(text,
      textDirection: TextDirection.ltr,
      style: TextStyle(
          fontFamily: AppTheme.headingFont,
          fontSize: size,
          height: 1.25,
          fontWeight: FontWeight.w600,
          color: color ?? Theme.of(context).colorScheme.onSurface,
          fontFeatures: const [FontFeature.tabularFigures()]));
}

/// The band on top of a list that carries its one headline number
/// ("Rs 70,189 received · 2 payments").
class TotalBand extends StatelessWidget {
  const TotalBand({super.key, required this.area, required this.icon, required this.value, required this.label, this.trailing});
  final Area area;
  final IconData icon;
  final String value;
  final String label;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    AreaScope.maybeOf(context)?.announceBanner();
    final t = Theme.of(context);
    final tone = context.area(area);
    return Container(
      padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 14, 12),
      decoration: BoxDecoration(
        color: Color.alphaBlend(tone.soft, AppTheme.cardColor(t.colorScheme)),
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        border: Border.all(color: tone.solid.withValues(alpha: 0.18)),
      ),
      child: Row(children: [
        AreaIcon(area, icon, size: 46),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            BigNumber(value, size: 22),
            Text(label, style: t.textTheme.bodySmall?.copyWith(color: tone.text, fontWeight: FontWeight.w600)),
          ]),
        ),
        if (trailing != null) ...[const SizedBox(width: 8), trailing!],
      ]),
    );
  }
}

/// One number of a [ScreenBanner]: "34" over "students".
typedef BannerFact = ({String value, String label});

/// The compact header of an inner screen: the area's colour and icon, one
/// plain sentence that says where things stand, and up to three numbers.
/// Scrolls with the list under it.
class ScreenBanner extends StatelessWidget {
  const ScreenBanner({super.key, required this.area, required this.icon, required this.headline, this.detail, this.facts = const [], this.trailing, this.warning});
  final Area area;
  final IconData icon;
  final String headline;
  final String? detail;
  final List<BannerFact> facts;
  final Widget? trailing;

  /// One thing that needs care ("3 sections without a class teacher"), in the warn colour under the facts.
  final String? warning;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(area);
    final card = AppTheme.cardColor(s);
    final urdu = context.isUrdu;
    // This banner carries the area's icon: the app bar above keeps its band and drops its own.
    AreaScope.maybeOf(context)?.announceBanner();
    return Container(
      padding: const EdgeInsetsDirectional.fromSTEB(14, 14, 14, 14),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: AlignmentDirectional.topStart,
          end: AlignmentDirectional.bottomEnd,
          colors: [Color.alphaBlend(tone.solid.withValues(alpha: 0.20), card), Color.alphaBlend(tone.solid.withValues(alpha: 0.07), card)],
        ),
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        border: Border.all(color: tone.solid.withValues(alpha: 0.22)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
        Row(children: [
          AreaIcon(area, icon, size: 46),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(headline, style: t.textTheme.titleMedium?.copyWith(fontSize: urdu ? 18 : 17)),
              if (detail != null && detail!.isNotEmpty)
                Text(detail!, style: t.textTheme.bodySmall?.copyWith(fontSize: urdu ? 14.5 : 13.5, color: tone.text)),
            ]),
          ),
          if (trailing != null) ...[const SizedBox(width: 8), trailing!],
        ]),
        if (facts.isNotEmpty) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.symmetric(vertical: 8),
            decoration: BoxDecoration(color: card.withValues(alpha: 0.72), borderRadius: BorderRadius.circular(14)),
            child: IntrinsicHeight(
              child: Row(children: [
                for (var i = 0; i < facts.length; i++) ...[
                  if (i > 0) VerticalDivider(width: 1, thickness: 1, indent: 6, endIndent: 6, color: tone.solid.withValues(alpha: 0.18)),
                  Expanded(
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      BigNumber(facts[i].value, size: 20),
                      Text(facts[i].label, textAlign: TextAlign.center, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
                    ]),
                  ),
                ],
              ]),
            ),
          ),
        ],
        if (warning != null) ...[
          const SizedBox(height: 10),
          Row(children: [
            Icon(Icons.error_outline_rounded, size: 18, color: Tone.warn.color(s)),
            const SizedBox(width: 8),
            Expanded(child: Text(warning!, style: t.textTheme.labelMedium?.copyWith(color: Tone.warn.color(s)))),
          ]),
        ],
      ]),
    );
  }
}

/// A round one-tap action at the end of a person's row (call, message): 42 px
/// to look at, 48 px to hit.
class RoundAction extends StatelessWidget {
  const RoundAction({super.key, required this.icon, required this.tooltip, required this.onTap, this.area = Area.teal});
  final IconData icon;
  final String tooltip;
  final VoidCallback onTap;
  final Area area;
  @override
  Widget build(BuildContext context) {
    final tone = context.area(area);
    return Tooltip(
      message: tooltip,
      child: Semantics(
        button: true,
        label: tooltip,
        child: InkResponse(
          onTap: onTap,
          radius: 26,
          child: SizedBox(
            width: 46,
            height: 48,
            child: Center(
              child: Container(
                width: 42,
                height: 42,
                decoration: BoxDecoration(color: tone.soft, shape: BoxShape.circle),
                child: Icon(icon, size: 21, color: tone.text),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// One line of a hand-over card: what it is and the value to give away.
typedef HandOverLine = ({String label, String value});

/// After an account (student, teacher, school, team member) is created:
/// the drawn tick, what was made, the IDs to hand over in large type, each
/// with its own copy button, "Copy all" and the next step.
/// Returns true when the next-step button was tapped.
Future<bool> showHandOver(
  BuildContext context, {
  required String title,
  required String message,
  required List<HandOverLine> lines,
  String? nextLabel,
  IconData? nextIcon,
  String? warning,
  Area area = Area.leaf,
}) async {
  Haptics.saved();
  final r = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    isDismissible: false,
    builder: (c) => HandOverCard(
      title: title,
      message: message,
      lines: [
        for (final l in lines)
          if (l.value.isNotEmpty) l
      ],
      nextLabel: nextLabel,
      nextIcon: nextIcon,
      warning: warning,
      area: area,
      onNext: () => Navigator.pop(c, true),
      onDone: () => Navigator.pop(c, false),
    ),
  );
  return r ?? false;
}

class HandOverCard extends StatelessWidget {
  const HandOverCard({
    super.key,
    required this.title,
    required this.message,
    required this.lines,
    this.nextLabel,
    this.nextIcon,
    this.warning,
    this.area = Area.leaf,
    this.onNext,
    this.onDone,
  });
  final String title;
  final String message;
  final List<HandOverLine> lines;
  final String? nextLabel;
  final IconData? nextIcon;

  /// A sentence that must not be missed ("The password is shown only once").
  final String? warning;
  final Area area;
  final VoidCallback? onNext;
  final VoidCallback? onDone;

  void _copy(BuildContext context, String text) {
    Clipboard.setData(ClipboardData(text: text));
    showToast(context, context.tr('Copied'));
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    return SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Center(child: DrawnTick(size: 64, color: context.area(area).solid)),
          const SizedBox(height: 10),
          Semantics(
            liveRegion: true,
            child: Text(title, key: const Key('handover-title'), textAlign: TextAlign.center, style: t.textTheme.titleLarge),
          ),
          const SizedBox(height: 4),
          Text(message, textAlign: TextAlign.center, style: t.textTheme.bodyMedium?.copyWith(color: s.onSurfaceVariant)),
          const SizedBox(height: 14),
          Container(
            key: const Key('handover-card'),
            decoration: BoxDecoration(
              color: s.surfaceContainerHighest.withValues(alpha: 0.55),
              borderRadius: BorderRadius.circular(AppTheme.cardRadius),
              border: Border.all(color: s.outlineVariant),
            ),
            child: Column(children: [
              for (var i = 0; i < lines.length; i++) ...[
                if (i > 0) Divider(height: 1, indent: 16, endIndent: 16, color: s.outlineVariant),
                Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(16, 8, 6, 8),
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(lines[i].label, style: t.textTheme.bodySmall),
                        SelectableText(lines[i].value,
                            key: Key('handover-value-$i'),
                            textDirection: TextDirection.ltr,
                            style: TextStyle(
                                fontFamily: AppTheme.headingFont, fontSize: 19, height: 1.35, fontWeight: FontWeight.w600, color: s.onSurface)),
                      ]),
                    ),
                    IconButton(
                      tooltip: context.tr('Copy'),
                      icon: const Icon(Icons.copy_rounded, size: 20),
                      onPressed: () => _copy(context, lines[i].value),
                    ),
                  ]),
                ),
              ],
            ]),
          ),
          if (warning != null) ...[
            const SizedBox(height: 10),
            HintStrip(warning!, icon: Icons.visibility_off_outlined, tone: Tone.warn),
          ],
          const SizedBox(height: 14),
          OutlinedButton.icon(
            key: const Key('handover-copy'),
            onPressed: () => _copy(context, [for (final l in lines) '${l.label}: ${l.value}'].join('\n')),
            icon: const Icon(Icons.copy_all_rounded, size: 20),
            label: Text(context.tr(lines.length > 1 ? 'Copy all' : 'Copy')),
          ),
          const SizedBox(height: 8),
          if (nextLabel != null) ...[
            FilledButton.icon(
              key: const Key('handover-next'),
              onPressed: onNext,
              icon: Icon(nextIcon ?? Icons.arrow_forward_rounded, size: 20),
              label: Text(nextLabel!),
            ),
            const SizedBox(height: 4),
            TextButton(key: const Key('handover-done'), onPressed: onDone, child: Text(context.tr('Done'))),
          ] else
            FilledButton(key: const Key('handover-done'), onPressed: onDone, child: Text(context.tr('Done'))),
        ]),
      ),
    );
  }
}

/// One choice of [showActionSheet].
class SheetAction<T> {
  const SheetAction(this.value, this.label, this.icon, {this.subtitle, this.area = Area.slate, this.danger = false, this.key});
  final T value;

  /// Already translated.
  final String label;
  final String? subtitle;
  final IconData icon;
  final Area area;

  /// Shown last, apart and in red.
  final bool danger;
  final Key? key;
}

/// A bottom sheet with a header (who or what this is about) and whole-row
/// actions. Dangerous actions are moved to the end, under a gap.
Future<T?> showActionSheet<T>(BuildContext context, {required Widget header, required List<SheetAction<T>> actions}) {
  final safe = actions.where((a) => !a.danger).toList();
  final danger = actions.where((a) => a.danger).toList();
  Widget row(BuildContext c, SheetAction<T> a) => ListRow(
        key: a.key,
        title: a.label,
        subtitle: a.subtitle,
        area: a.area,
        icon: a.icon,
        danger: a.danger,
        onTap: () => Navigator.pop(c, a.value),
      );
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (c) => SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          header,
          const SizedBox(height: 12),
          if (safe.isNotEmpty) RowGroup(children: [for (final a in safe) row(c, a)]),
          if (danger.isNotEmpty) ...[
            const SizedBox(height: 14),
            RowGroup(children: [for (final a in danger) row(c, a)]),
          ],
        ]),
      ),
    ),
  );
}

/// Header of an action sheet about a person or a thing: leading picture,
/// name, a quiet second line and (optional) an ID that can be copied.
class SheetHeader extends StatelessWidget {
  const SheetHeader({super.key, required this.title, this.subtitle, this.leading, this.copyId});
  final String title;
  final String? subtitle;
  final Widget? leading;
  final String? copyId;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Row(children: [
      if (leading != null) ...[leading!, const SizedBox(width: 14)],
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
          Text(title, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleLarge),
          if (subtitle != null && subtitle!.isNotEmpty) Text(subtitle!, style: t.textTheme.bodySmall),
          if (copyId != null && copyId!.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                child: InkWell(
                  key: const Key('sheet-copy-id'),
                  borderRadius: BorderRadius.circular(20),
                  onTap: () {
                    Clipboard.setData(ClipboardData(text: copyId!));
                    showToast(context, context.tr('Copied'));
                  },
                  child: Semantics(
                    label: context.tr('Copy ID'),
                    child: Container(
                      padding: const EdgeInsetsDirectional.fromSTEB(10, 4, 8, 4),
                      decoration: BoxDecoration(color: t.colorScheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(20)),
                      child: Row(mainAxisSize: MainAxisSize.min, children: [
                        Text(copyId!,
                            textDirection: TextDirection.ltr,
                            style: t.textTheme.labelMedium?.copyWith(fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w600, height: 1.4)),
                        const SizedBox(width: 6),
                        Icon(Icons.copy_rounded, size: 14, color: t.colorScheme.onSurfaceVariant),
                      ]),
                    ),
                  ),
                ),
              ),
            ),
        ]),
      ),
    ]);
  }
}

/// The last block of a page: actions that are hard to undo, apart from the
/// rest under a quiet heading.
class CarefulZone extends StatelessWidget {
  const CarefulZone({super.key, required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const SizedBox(height: 12),
        SectionTitle(context.tr('Be careful here'), icon: Icons.warning_amber_rounded, area: Area.coral),
        RowGroup(children: children),
      ]);
}

/// A square badge with a short text (class level, grade letter, rank) in the
/// area colour.
class TextBadge extends StatelessWidget {
  const TextBadge(this.text, {super.key, this.area = Area.pine, this.size = 40, this.solid = false});
  final String text;
  final Area area;
  final double size;
  final bool solid;
  @override
  Widget build(BuildContext context) {
    final tone = context.area(area);
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: solid ? tone.solid : tone.soft, borderRadius: BorderRadius.circular(size * 0.28)),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 3),
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(text,
              maxLines: 1,
              textDirection: TextDirection.ltr,
              style: TextStyle(
                  fontFamily: AppTheme.headingFont,
                  fontFamilyFallback: const [AppTheme.urduFont],
                  fontSize: size * 0.4,
                  height: 1.1,
                  fontWeight: FontWeight.w600,
                  color: solid ? tone.on : tone.text)),
        ),
      ),
    );
  }
}

/// A card with a soft area icon, a title and a sentence in plain words, then
/// [child] (fields, switches): groups the settings of a long page.
class SettingsCard extends StatelessWidget {
  const SettingsCard({super.key, required this.title, required this.icon, required this.area, this.about, required this.children});
  final String title;
  final String? about;
  final IconData icon;
  final Area area;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: AppCard(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 6),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            AreaIcon.soft(area, icon),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Semantics(header: true, child: Text(title, style: t.textTheme.titleMedium)),
                if (about != null) Text(about!, style: t.textTheme.bodySmall),
              ]),
            ),
          ]),
          const SizedBox(height: 14),
          ...children,
        ]),
      ),
    );
  }
}

/// A switch with a title and a sentence that says what it does, as a whole-row
/// tap target.
class PlainSwitch extends StatelessWidget {
  const PlainSwitch({super.key, required this.title, this.subtitle, required this.value, required this.onChanged, this.switchKey});
  final String title;
  final String? subtitle;
  final bool value;
  final ValueChanged<bool>? onChanged;
  final Key? switchKey;
  @override
  Widget build(BuildContext context) => SwitchListTile(
        key: switchKey,
        contentPadding: EdgeInsets.zero,
        title: Text(title, style: Theme.of(context).textTheme.titleSmall),
        subtitle: subtitle == null ? null : Text(subtitle!),
        value: value,
        onChanged: onChanged,
      );
}

/// "Lahore · School · Free": the non-empty [parts] joined with a middle dot.
String dotted(Iterable<String> parts, {bool rtl = false}) => joinDot(parts, rtl: rtl);

/// The initials-free name line used in pickers: "Sadia Malik · TCH-LHR001-0001".
String nameWithId(dynamic person) => dotted([jName(person), idText(jStr(person, ['uniqueId', 'user.uniqueId']))], rtl: true);
