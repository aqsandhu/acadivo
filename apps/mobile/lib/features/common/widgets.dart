/// Small, reusable building blocks shared by every screen.
library;

import 'package:flutter/material.dart';

import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import 'app_image.dart';

const kPagePadding = EdgeInsets.fromLTRB(16, 12, 16, 24);

void showToast(BuildContext context, String message, {bool error = false}) {
  final m = ScaffoldMessenger.maybeOf(context);
  if (m == null) return;
  m
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: Text(message),
      backgroundColor: error ? AppTheme.danger : null,
    ));
}

/// Human text for any error, translated when we know the sentence.
String errorText(BuildContext context, Object e) =>
    e is ApiException ? context.tr(e.message, e.args) : context.tr('Something went wrong.');

/// Runs [action], showing errors as a toast. Returns true on success.
Future<bool> guard(BuildContext context, Future<void> Function() action, {String? success}) async {
  try {
    await action();
    if (success != null && context.mounted) showToast(context, success);
    return true;
  } catch (e) {
    if (context.mounted) showToast(context, errorText(context, e), error: true);
    return false;
  }
}

Future<bool> confirm(BuildContext context, String title, {String? message, String? yes, bool danger = false}) async {
  final r = await showDialog<bool>(
    context: context,
    builder: (c) => AlertDialog(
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

Future<T?> push<T>(BuildContext context, Widget page) =>
    Navigator.of(context).push<T>(MaterialPageRoute(builder: (_) => page));

class AppCard extends StatelessWidget {
  const AppCard({super.key, required this.child, this.onTap, this.padding = const EdgeInsets.all(14), this.color});
  final Widget child;
  final VoidCallback? onTap;
  final EdgeInsetsGeometry padding;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final inner = Padding(padding: padding, child: child);
    return Card(
      color: color,
      child: onTap == null ? inner : InkWell(onTap: onTap, child: inner),
    );
  }
}

class SectionTitle extends StatelessWidget {
  const SectionTitle(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 18, bottom: 8),
        child: Row(children: [
          Expanded(child: Text(text, style: Theme.of(context).textTheme.titleMedium)),
          if (trailing != null) trailing!,
        ]),
      );
}

class StatusChip extends StatelessWidget {
  const StatusChip(this.label, {super.key, this.tone});
  final String label;
  final Tone? tone;
  @override
  Widget build(BuildContext context) {
    final c = (tone ?? toneForStatus(label)).color(Theme.of(context).colorScheme);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: c.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(20)),
      child: Text(
        context.tr(statusLabel(label)),
        style: Theme.of(context).textTheme.labelSmall?.copyWith(color: c, fontWeight: FontWeight.w700),
      ),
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
    final fallback = CircleAvatar(
      radius: radius,
      backgroundColor: s.primaryContainer,
      child: Text(initials,
          style: TextStyle(
              color: s.onPrimaryContainer, fontWeight: FontWeight.w700, fontSize: radius * 0.75, height: 1.1)),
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

class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.message, this.icon = Icons.inbox_outlined, this.action});
  final String message;
  final IconData icon;
  final Widget? action;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Container(
            padding: const EdgeInsets.all(22),
            decoration: BoxDecoration(color: s.primaryContainer.withValues(alpha: 0.5), shape: BoxShape.circle),
            child: Icon(icon, size: 40, color: s.primary),
          ),
          const SizedBox(height: 16),
          Text(message,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyLarge?.copyWith(color: s.onSurfaceVariant)),
          if (action != null) ...[const SizedBox(height: 16), action!],
        ]),
      ),
    );
  }
}

class ErrorState extends StatelessWidget {
  const ErrorState({super.key, required this.error, required this.onRetry});
  final Object error;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) {
    final offline = error is ApiException && (error as ApiException).isNetwork;
    return EmptyState(
      icon: offline ? Icons.wifi_off_rounded : Icons.error_outline_rounded,
      message: offline
          ? context.tr('No internet. Connect and try again.')
          : errorText(context, error),
      action: FilledButton.tonalIcon(
        style: FilledButton.styleFrom(minimumSize: const Size(140, 46)),
        onPressed: onRetry,
        icon: const Icon(Icons.refresh_rounded),
        label: Text(context.tr('Try again')),
      ),
    );
  }
}

/// Grey placeholder rows shown while the first page loads.
class SkeletonList extends StatelessWidget {
  const SkeletonList({super.key, this.rows = 6});
  final int rows;
  @override
  Widget build(BuildContext context) {
    final c = Theme.of(context).colorScheme.surfaceContainerHighest;
    Widget bar(double w, double h) => Container(
        width: w, height: h, decoration: BoxDecoration(color: c, borderRadius: BorderRadius.circular(8)));
    return ListView.separated(
      physics: const NeverScrollableScrollPhysics(),
      padding: kPagePadding,
      itemCount: rows,
      separatorBuilder: (_, __) => const SizedBox(height: 12),
      itemBuilder: (_, __) => Row(children: [
        Container(width: 44, height: 44, decoration: BoxDecoration(color: c, shape: BoxShape.circle)),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            bar(double.infinity, 14),
            const SizedBox(height: 8),
            bar(140, 12),
          ]),
        ),
      ]),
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
          child: Text(context.tr('Showing saved data'),
              style: Theme.of(context).textTheme.labelMedium?.copyWith(color: s.onTertiaryContainer)),
        ),
      ]),
    );
  }
}

class StatTile extends StatelessWidget {
  const StatTile({super.key, required this.label, required this.value, required this.icon, this.color, this.onTap});
  final String label;
  final String value;
  final IconData icon;
  final Color? color;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final c = color ?? s.primary;
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
        Container(
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(color: c.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(12)),
          child: Icon(icon, color: c, size: 20),
        ),
        const SizedBox(height: 10),
        // Fixed height: a long value ("Rs 1,250,000") shrinks to fit instead of
        // wrapping, and the row of tiles can measure itself reliably.
        SizedBox(
          height: 30,
          child: FittedBox(
            fit: BoxFit.scaleDown,
            alignment: AlignmentDirectional.centerStart,
            child: Text(value, textDirection: TextDirection.ltr, style: Theme.of(context).textTheme.titleLarge?.copyWith(height: 1.15)),
          ),
        ),
        Text(label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(color: s.onSurfaceVariant)),
      ]),
    );
  }
}

/// A responsive grid that does not scroll on its own (lives inside a ListView).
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
          physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 10,
          crossAxisSpacing: 10,
          childAspectRatio: aspect,
          children: children,
        );
      });
}

/// Large, friendly action button used on dashboards (easy for anyone to tap).
class ActionTile extends StatelessWidget {
  const ActionTile({super.key, required this.label, required this.icon, required this.color, required this.onTap, this.badge = 0});
  final String label;
  final IconData icon;
  final Color color;
  final VoidCallback onTap;
  final int badge;
  @override
  Widget build(BuildContext context) {
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
      child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
        Badge(
          isLabelVisible: badge > 0,
          label: Text('$badge'),
          child: Container(
            padding: const EdgeInsets.all(11),
            decoration: BoxDecoration(color: color.withValues(alpha: 0.14), shape: BoxShape.circle),
            child: Icon(icon, color: color, size: 24),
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
        Expanded(
            flex: 4,
            child: Text(label, style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant))),
        const SizedBox(width: 12),
        Expanded(
          flex: 6,
          child: Text(value.isEmpty ? '—' : value,
              textAlign: TextAlign.end,
              style: t.textTheme.bodyMedium?.copyWith(fontWeight: bold ? FontWeight.w700 : FontWeight.w500)),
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
    final c = color ?? (p >= 0.75 ? AppTheme.success : p >= 0.5 ? AppTheme.warning : AppTheme.danger);
    return ClipRRect(
      borderRadius: BorderRadius.circular(8),
      child: LinearProgressIndicator(
          value: p, minHeight: 8, color: c, backgroundColor: c.withValues(alpha: 0.15)),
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
  Widget build(BuildContext context) => FilledButton(
        onPressed: busy ? null : onPressed,
        child: busy
            ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4))
            : Row(mainAxisSize: MainAxisSize.min, children: [
                if (icon != null) ...[Icon(icon, size: 20), const SizedBox(width: 8)],
                Flexible(child: Text(label, overflow: TextOverflow.ellipsis)),
              ]),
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
      decoration: urdu
          ? decoration.copyWith(contentPadding: const EdgeInsetsDirectional.fromSTEB(16, 6, 12, 2))
          : decoration,
      validator: validator,
      isExpanded: isExpanded,
      isDense: !urdu,
      borderRadius: BorderRadius.circular(14),
    );
  }
}
