import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../school/admin_parts.dart';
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

/// One sheet of paper on the noticeboard. A pinned notice is tinted in the
/// notices' rose with a push pin; the date is said in words ("Today", "Monday").
class NoticeCard extends StatelessWidget {
  const NoticeCard({super.key, required this.notice, this.onTap, this.compact = false});
  final Json notice;
  final VoidCallback? onTap;
  final bool compact;
  @override
  Widget build(BuildContext context) {
    final n = notice;
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(Area.rose);
    final priority = jStr(n, ['priority'], 'NORMAL');
    final category = jStr(n, ['category']);
    final pinned = jBool(n, ['isPinned']);
    final title = jStr(n, ['title']);
    final body = jStr(n, ['content', 'body']);
    final poster = jName(n['postedByUser'] ?? n['postedBy']);
    final files = n['attachments'] is List ? (n['attachments'] as List).length : 0;
    return AppCard(
      onTap: onTap,
      color: pinned ? Color.alphaBlend(tone.soft, AppTheme.cardColor(s)) : null,
      padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 14, 12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          if (pinned) ...[
            Container(
              key: const Key('notice-pinned'),
              width: 26,
              height: 26,
              decoration: BoxDecoration(gradient: tone.gradient, shape: BoxShape.circle),
              child: Transform.rotate(angle: 0.5, child: Icon(Icons.push_pin_rounded, size: 15, color: tone.on)),
            ),
            const SizedBox(width: 8),
            Text(context.tr('Pinned'), style: t.textTheme.labelSmall?.copyWith(color: tone.text, fontWeight: FontWeight.w700)),
            const SizedBox(width: 8),
          ],
          if (priority == 'URGENT' || priority == 'HIGH') ...[
            StatusChip(priority == 'HIGH' ? 'Important' : 'Urgent', tone: _priorityTone(priority)),
            const SizedBox(width: 8),
          ],
          if (!pinned && category.isNotEmpty && category != 'GENERAL') Flexible(child: StatusChip(category, tone: Tone.info)),
          const Spacer(),
          Text(context.dayWords(jDate(n, ['createdAt'])), style: t.textTheme.labelSmall),
        ]),
        const SizedBox(height: 8),
        Text(title,
            textDirection: textDirectionOf(title),
            textAlign: appStart(context),
            maxLines: compact ? 1 : 3,
            overflow: TextOverflow.ellipsis,
            style: writtenStyle(context, t.textTheme.titleMedium, title)),
        const SizedBox(height: 2),
        Text(body,
            textDirection: textDirectionOf(body),
            textAlign: appStart(context),
            maxLines: compact ? 2 : 3,
            overflow: TextOverflow.ellipsis,
            style: writtenStyle(context, t.textTheme.bodyMedium?.copyWith(color: s.onSurfaceVariant), body)),
        if (!compact && (poster.isNotEmpty || files > 0)) ...[
          const SizedBox(height: 10),
          Row(children: [
            if (poster.isNotEmpty) ...[
              Avatar(name: poster, radius: 11),
              const SizedBox(width: 6),
              Expanded(child: Text(poster, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.labelSmall)),
            ] else
              const Spacer(),
            if (files > 0) IconWords(Icons.attach_file_rounded, files == 1 ? context.tr('1 file') : context.tr('{n} files', {'n': files})),
          ]),
        ],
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
    final title = jStr(n, ['title']);
    final body = jStr(n, ['content', 'body']);
    final poster = jName(n['postedByUser'] ?? n['postedBy']);
    final pinned = jBool(n, ['isPinned']);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (c) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.6,
        maxChildSize: 0.92,
        builder: (c, scroll) {
          final t = Theme.of(c);
          return ListView(controller: scroll, padding: const EdgeInsets.fromLTRB(20, 0, 20, 24), children: [
            Row(children: [
              AreaIcon.soft(Area.rose, pinned ? Icons.push_pin_rounded : Icons.campaign_rounded, size: 44),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  if (poster.isNotEmpty) Text(poster, style: t.textTheme.labelLarge),
                  Text(c.fullDateWords(jDate(n, ['createdAt'])), style: t.textTheme.bodySmall),
                ]),
              ),
            ]),
            const SizedBox(height: 14),
            Text(title, textDirection: textDirectionOf(title), textAlign: appStart(context), style: writtenStyle(c, t.textTheme.titleLarge, title)),
            const SizedBox(height: 10),
            SelectableText(body, textDirection: textDirectionOf(body), style: writtenStyle(c, t.textTheme.bodyLarge, body)),
            const SizedBox(height: 10),
            AttachmentChips(attachments: attachmentsOf(n['attachments'])),
            if (canManage) ...[
              const Divider(height: 28),
              OutlinedButton.icon(
                onPressed: () async {
                  Navigator.pop(c);
                  final ok = await guard(context, () => ref.read(actionsProvider).pinAnnouncement(jId(n), !pinned),
                      success: context.tr(pinned ? 'Unpinned' : 'Pinned to the top'));
                  if (ok) _reload();
                },
                icon: Icon(pinned ? Icons.push_pin_outlined : Icons.push_pin_rounded, size: 18),
                label: Text(c.tr(pinned ? 'Unpin' : 'Pin to the top')),
              ),
              const SizedBox(height: 8),
              // The dangerous action sits last and asks first.
              TextButton.icon(
                style: TextButton.styleFrom(foregroundColor: Tone.bad.color(t.colorScheme), minimumSize: const Size.fromHeight(48)),
                onPressed: () async {
                  Navigator.pop(c);
                  if (!await confirm(context, context.tr('Delete this notice?'), danger: true, yes: context.tr('Delete'))) return;
                  if (!mounted) return;
                  final ok =
                      await guard(context, () => ref.read(actionsProvider).deleteAnnouncement(jId(n)), success: context.tr('Notice deleted'));
                  if (ok) _reload();
                },
                icon: const Icon(Icons.delete_outline_rounded, size: 18),
                label: Text(c.tr('Delete')),
              ),
            ],
          ]);
        },
      ),
    );
  }

  Future<void> _create() async {
    final ok = await push<bool>(context, const CreateNoticeScreen());
    if (ok == true) _reload();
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
          padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)),
          emptyBuilder: (context) => Padding(
            padding: const EdgeInsets.only(top: 40),
            child: FriendlyEmpty(
              area: Area.rose,
              title: context.tr(archived ? 'The archive is empty' : 'No notices right now'),
              message: context.tr(archived ? 'Old notices are kept here.' : 'New notices from the school will be pinned up here.'),
              actionLabel: canPost && !archived ? context.tr('New notice') : null,
              onAction: canPost && !archived ? _create : null,
            ),
          ),
          headerBuilder: archived
              ? null
              : (context, total) => Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: ScreenBanner(
                      key: const Key('notices-banner'),
                      area: Area.rose,
                      icon: Icons.push_pin_rounded,
                      headline: total == 1 ? context.tr('1 notice on the board') : context.tr('{n} notices on the board', {'n': fmtCount(total)}),
                      detail: context.tr(canPost ? 'Everyone at school sees these. Tap one to read or change it.' : 'Tap a notice to read it.'),
                    ),
                  ),
          sort: (a, b) => (jBool(b, ['isPinned']) ? 1 : 0) - (jBool(a, ['isPinned']) ? 1 : 0),
          itemBuilder: (context, n, _) => NoticeCard(notice: n, onTap: () => _open(n, canPost)),
        );
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(context.tr('Noticeboard')),
          bottom: TabBar(tabs: [Tab(text: context.tr('Current')), Tab(text: context.tr('Archive'))]),
        ),
        floatingActionButton: canPost
            ? FloatingActionButton.extended(
                onPressed: _create,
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
