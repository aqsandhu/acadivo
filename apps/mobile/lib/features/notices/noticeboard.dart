import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';
import '../common/attachments.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

Tone _priorityTone(String p) => switch (p) { 'URGENT' => Tone.bad, 'HIGH' => Tone.warn, _ => Tone.neutral };

class NoticeCard extends StatelessWidget {
  const NoticeCard({super.key, required this.notice, this.onTap, this.compact = false});
  final Json notice;
  final VoidCallback? onTap;
  final bool compact;
  @override
  Widget build(BuildContext context) {
    final n = notice;
    final t = Theme.of(context);
    final priority = jStr(n, ['priority'], 'NORMAL');
    final category = jStr(n, ['category']);
    return AppCard(
      onTap: onTap,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          if (jBool(n, ['isPinned'])) ...[
            Icon(Icons.push_pin_rounded, size: 16, color: t.colorScheme.primary),
            const SizedBox(width: 6),
          ],
          Expanded(child: Text(jStr(n, ['title']), textDirection: textDirectionOf(jStr(n, ['title'])), maxLines: compact ? 1 : 3, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall)),
          if (priority == 'URGENT' || priority == 'HIGH') StatusChip(priority, tone: _priorityTone(priority)),
        ]),
        const SizedBox(height: 4),
        Text(jStr(n, ['content', 'body']), textDirection: textDirectionOf(jStr(n, ['content', 'body'])),
            maxLines: compact ? 2 : 4,
            overflow: TextOverflow.ellipsis,
            style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
        const SizedBox(height: 6),
        Row(children: [
          if (category.isNotEmpty && category != 'GENERAL') ...[StatusChip(category, tone: Tone.info), const SizedBox(width: 8)],
          Expanded(
            child: Text(
                [jName(n['postedByUser'] ?? n['postedBy']), fmtDate(jDate(n, ['createdAt']), context.lang)]
                    .where((e) => e.isNotEmpty)
                    .join(' · '),
                style: t.textTheme.labelSmall),
          ),
        ]),
      ]),
    );
  }
}

/// School noticeboard: pinned first, with an archive. Principal and
/// administration can post, pin and delete.
class NoticeboardScreen extends ConsumerStatefulWidget {
  const NoticeboardScreen({super.key, this.studentId});

  /// Parent: show notices relevant to this child.
  final String? studentId;
  @override
  ConsumerState<NoticeboardScreen> createState() => _NoticeboardScreenState();
}

class _NoticeboardScreenState extends ConsumerState<NoticeboardScreen> {
  final _current = GlobalKey<PagedListState>();
  final _archive = GlobalKey<PagedListState>();

  void _reload() {
    _current.currentState?.reload();
    _archive.currentState?.reload();
  }

  void _open(Json n, bool canManage) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (c) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.6,
        maxChildSize: 0.92,
        builder: (c, scroll) => ListView(controller: scroll, padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
          Text(jStr(n, ['title']), textDirection: textDirectionOf(jStr(n, ['title'])), style: Theme.of(c).textTheme.titleLarge),
          const SizedBox(height: 4),
          Text(
              [jName(n['postedByUser'] ?? n['postedBy']), fmtDateTime(jDate(n, ['createdAt']), c.lang)]
                  .where((e) => e.isNotEmpty)
                  .join(' · '),
              style: Theme.of(c).textTheme.bodySmall),
          const SizedBox(height: 14),
          SelectableText(jStr(n, ['content', 'body']), textDirection: textDirectionOf(jStr(n, ['content', 'body'])), style: Theme.of(c).textTheme.bodyLarge),
          const SizedBox(height: 10),
          AttachmentChips(attachments: attachmentsOf(n['attachments'])),
          if (canManage) ...[
            const Divider(height: 28),
            Row(children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () async {
                    Navigator.pop(c);
                    final pinned = jBool(n, ['isPinned']);
                    final ok = await guard(
                        context,
                        () => ref.read(actionsProvider).pinAnnouncement(jId(n), !pinned),
                        success: context.tr(pinned ? 'Unpinned' : 'Pinned to the top'));
                    if (ok) _reload();
                  },
                  icon: Icon(jBool(n, ['isPinned']) ? Icons.push_pin_outlined : Icons.push_pin_rounded, size: 18),
                  label: Text(c.tr(jBool(n, ['isPinned']) ? 'Unpin' : 'Pin')),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(foregroundColor: AppTheme.danger),
                  onPressed: () async {
                    Navigator.pop(c);
                    if (!await confirm(context, context.tr('Delete this notice?'), danger: true, yes: context.tr('Delete'))) return;
                    if (!mounted) return;
                    final ok = await guard(context, () => ref.read(actionsProvider).deleteAnnouncement(jId(n)),
                        success: context.tr('Notice deleted'));
                    if (ok) _reload();
                  },
                  icon: const Icon(Icons.delete_outline_rounded, size: 18),
                  label: Text(c.tr('Delete')),
                ),
              ),
            ]),
          ],
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final role = ref.watch(currentUserProvider)?.role;
    final canPost = role == UserRole.principal || role == UserRole.admin;
    Widget list(GlobalKey<PagedListState> key, bool archived) => PagedList(
          key: key,
          path: ApiConstants.announcements,
          query: {'archived': archived ? 'true' : 'false', 'studentId': widget.studentId},
          hints: const ['announcements', 'notices'],
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
          emptyMessage: context.tr(archived ? 'The archive is empty' : 'No notices right now'),
          emptyIcon: Icons.campaign_outlined,
          sort: (a, b) => (jBool(b, ['isPinned']) ? 1 : 0) - (jBool(a, ['isPinned']) ? 1 : 0),
          itemBuilder: (context, n, _) => NoticeCard(notice: n, onTap: () => _open(n, canPost)),
        );
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: Text(context.tr('Noticeboard')),
          bottom: TabBar(tabs: [Tab(text: context.tr('Current')), Tab(text: context.tr('Archive'))]),
        ),
        floatingActionButton: canPost
            ? FloatingActionButton.extended(
                onPressed: () async {
                  final ok = await push<bool>(context, const CreateNoticeScreen());
                  if (ok == true) _reload();
                },
                icon: const Icon(Icons.add_rounded),
                label: Text(context.tr('New notice')),
              )
            : null,
        body: TabBarView(children: [list(_current, false), list(_archive, true)]),
      ),
    );
  }
}

class CreateNoticeScreen extends ConsumerWidget {
  const CreateNoticeScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('New notice'),
        submitLabel: 'Post notice',
        submitIcon: Icons.campaign_outlined,
        successMessage: context.tr('Notice posted'),
        fields: const [
          FieldSpec('title', 'Title', minLength: 3),
          FieldSpec('content', 'Notice', type: FieldType.multiline),
          FieldSpec('targetAudience', 'Who can see it', type: FieldType.choice, initial: 'ALL', options: [
            Choice('ALL', 'Everyone'),
            Choice('TEACHERS', 'Teachers'),
            Choice('STUDENTS', 'Students'),
            Choice('PARENTS', 'Parents'),
          ]),
          FieldSpec('priority', 'Importance', type: FieldType.choice, initial: 'NORMAL', options: [
            Choice('NORMAL', 'Normal'),
            Choice('HIGH', 'Important'),
            Choice('URGENT', 'Urgent'),
          ]),
          FieldSpec('isPinned', 'Pin to the top', type: FieldType.toggle),
          FieldSpec('notify', 'Also send as a notification', type: FieldType.toggle, initial: true),
        ],
        onSubmit: (v, _) => ref.read(actionsProvider).createAnnouncement(v),
      );
}
