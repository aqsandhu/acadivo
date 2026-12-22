import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/json.dart';
import '../../core/realtime.dart';
import '../../l10n/l10n.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import '../notifications/notification_center.dart';
import 'chat_models.dart';
import 'chat_screen.dart';

/// List of the user's conversations (Messages tab).
class ConversationsList extends ConsumerStatefulWidget {
  const ConversationsList({super.key});
  @override
  ConsumerState<ConversationsList> createState() => _ConversationsListState();
}

class _ConversationsListState extends ConsumerState<ConversationsList> {
  final _list = GlobalKey<PagedListState>();
  StreamSubscription<Json>? _sub;
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _sub = ref.read(realtimeProvider).on(SocketEvents.messageNew).listen((_) {
      _debounce?.cancel();
      _debounce = Timer(const Duration(milliseconds: 600), () => _list.currentState?.reload());
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    _debounce?.cancel();
    super.dispose();
  }

  Future<void> _open(Conversation c) async {
    await push(context, ChatScreen(userId: c.userId, name: c.name, conversationId: c.id));
    _list.currentState?.reload();
    ref.read(notificationCenterProvider.notifier).refresh();
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider)?.id ?? '';
    return PagedList(
      key: _list,
      path: ApiConstants.conversations,
      hints: const ['conversations'],
      emptyMessage: context.tr('No messages yet. Tap "New message" to start.'),
      emptyIcon: Icons.forum_outlined,
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
      itemBuilder: (context, j, _) {
        final c = Conversation.fromJson(j, me);
        final s = Theme.of(context).colorScheme;
        return AppCard(
          onTap: c.userId.isEmpty ? null : () => _open(c),
          child: Row(children: [
            Avatar(name: c.name, url: c.avatar),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(
                    child: Text(c.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleSmall),
                  ),
                  Text(fmtAgo(c.lastAt, context.lang), style: Theme.of(context).textTheme.labelSmall),
                ]),
                Row(children: [
                  Expanded(
                    child: Text(
                      c.lastMessage.isEmpty ? context.tr(UserRole.fromApi(c.role).label) : c.lastMessage,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: s.onSurfaceVariant, fontWeight: c.unread > 0 ? FontWeight.w700 : FontWeight.w400),
                    ),
                  ),
                  if (c.unread > 0) Badge(label: Text('${c.unread}')),
                ]),
              ]),
            ),
          ]),
        );
      },
    );
  }
}

/// Pick a person to message. The API only returns people this user is
/// allowed to contact (e.g. a parent sees their children's teachers).
class ContactPickerScreen extends ConsumerStatefulWidget {
  const ContactPickerScreen({super.key, this.role, this.title, this.pickOnly = false});

  /// true: pop with the chosen user instead of opening a chat.
  final bool pickOnly;

  /// Optional role filter (API role string).
  final String? role;
  final String? title;
  @override
  ConsumerState<ContactPickerScreen> createState() => _ContactPickerScreenState();
}

class _ContactPickerScreenState extends ConsumerState<ContactPickerScreen> {
  String _search = '';
  String? _role;
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _role = widget.role;
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final my = ref.watch(currentUserProvider)?.role;
    final roles = switch (my) {
      UserRole.student => [RoleNames.teacher, RoleNames.principal, RoleNames.admin],
      UserRole.parent => [RoleNames.teacher, RoleNames.principal, RoleNames.admin],
      _ => [RoleNames.teacher, RoleNames.student, RoleNames.parent, RoleNames.principal, RoleNames.admin],
    };
    return Scaffold(
      appBar: AppBar(title: Text(widget.title ?? context.tr('New message'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
          child: TextField(
            decoration: InputDecoration(
              hintText: context.tr('Search by name or ID'),
              prefixIcon: const Icon(Icons.search_rounded),
            ),
            onChanged: (v) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 450), () {
                if (mounted) setState(() => _search = v.trim());
              });
            },
          ),
        ),
        if (widget.role == null)
          SizedBox(
            height: 52,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              children: [
                for (final r in <String?>[null, ...roles])
                  Padding(
                    padding: const EdgeInsetsDirectional.only(end: 8),
                    child: ChoiceChip(
                      label: Text(context.tr(r == null ? 'All' : UserRole.fromApi(r).label)),
                      selected: _role == r,
                      onSelected: (_) => setState(() => _role = r),
                    ),
                  ),
              ],
            ),
          ),
        Expanded(
          child: PagedList(
            path: ApiConstants.contacts,
            query: {'search': _search, 'role': _role},
            pageSize: 50,
            hints: const ['contacts', 'users'],
            emptyMessage: context.tr('No one found'),
            emptyIcon: Icons.person_search_outlined,
            itemBuilder: (context, u, _) {
              final name = jName(u, jStr(u, ['uniqueId']));
              return AppCard(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                onTap: () => widget.pickOnly
                    ? Navigator.of(context).pop(u)
                    : Navigator.of(context)
                        .pushReplacement(MaterialPageRoute(builder: (_) => ChatScreen(userId: jId(u), name: name))),
                child: Row(children: [
                  Avatar(name: name, url: jStr(u, ['avatar'])),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(name, style: Theme.of(context).textTheme.titleSmall),
                      Text('${context.tr(UserRole.fromApi(u['role']).label)} · ${jStr(u, ['uniqueId'])}',
                          style: Theme.of(context).textTheme.bodySmall),
                    ]),
                  ),
                  const Icon(Icons.chevron_right_rounded),
                ]),
              );
            },
          ),
        ),
      ]),
    );
  }
}
