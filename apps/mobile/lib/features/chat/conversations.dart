import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/json.dart';
import '../../core/realtime.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import '../notifications/notification_center.dart';
import '../shell/child_provider.dart';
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
    await push(
        context,
        ChatScreen(
            userId: c.userId,
            name: c.name,
            conversationId: c.id,
            avatar: c.avatar,
            subtitle: c.role.isEmpty ? '' : context.tr(UserRole.fromApi(c.role).label)));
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
      padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)),
      emptyBuilder: (context) => Padding(
        padding: const EdgeInsets.only(top: 40),
        child: FriendlyEmpty(
          area: Area.teal,
          title: context.tr('No messages yet'),
          message: context.tr('No messages yet. Tap "New message" to start.'),
          actionLabel: context.tr('New message'),
          actionIcon: Icons.edit_rounded,
          onAction: () => push(context, const ContactPickerScreen()),
        ),
      ),
      itemBuilder: (context, j, _) {
        final c = Conversation.fromJson(j, me);
        final t = Theme.of(context);
        final s = t.colorScheme;
        final tone = context.area(Area.teal);
        final unread = c.unread > 0;
        final role = c.role.isEmpty ? '' : context.tr(UserRole.fromApi(c.role).label);
        return AppCard(
          key: Key('conversation-${c.userId}'),
          padding: const EdgeInsetsDirectional.fromSTEB(12, 12, 14, 12),
          onTap: c.userId.isEmpty ? null : () => _open(c),
          child: Row(children: [
            Avatar(name: c.name, url: c.avatar, radius: 26),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(
                    child: Text.rich(
                      TextSpan(children: [
                        TextSpan(text: context.isUrdu ? bidiIsolate(c.name) : c.name, style: TextStyle(fontWeight: unread ? FontWeight.w700 : FontWeight.w600)),
                        if (role.isNotEmpty)
                          TextSpan(text: '  ·  $role', style: t.textTheme.bodySmall?.copyWith(color: s.onSurfaceVariant)),
                      ]),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: t.textTheme.titleSmall,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(_when(context, c.lastAt),
                      style: t.textTheme.labelSmall?.copyWith(color: unread ? tone.text : s.onSurfaceVariant, fontWeight: unread ? FontWeight.w700 : null)),
                ]),
                const SizedBox(height: 2),
                Row(children: [
                  Expanded(
                    child: Text(
                      c.lastMessage.isEmpty ? context.tr('Tap to write a message') : c.lastMessage,
                      textDirection: c.lastMessage.isEmpty ? null : textDirectionOf(c.lastMessage),
                      textAlign: appStart(context),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: writtenStyle(
                          context,
                          t.textTheme.bodyMedium?.copyWith(
                              color: unread ? s.onSurface : s.onSurfaceVariant, fontWeight: unread ? FontWeight.w600 : FontWeight.w400),
                          c.lastMessage),
                    ),
                  ),
                  if (unread) ...[const SizedBox(width: 8), CountBubble(c.unread, area: Area.teal)],
                ]),
              ]),
            ),
          ]),
        );
      },
    );
  }

  /// Time for today, "Yesterday", a weekday, else a short date: like every messenger.
  String _when(BuildContext context, DateTime? at) {
    if (at == null) return '';
    if (sameDay(at, DateTime.now())) return fmtTime(at);
    final days = daysFromToday(at);
    return days >= -6 ? context.dayWords(at) : fmtDate(at, context.lang);
  }
}

/// Where a contact sits in the picker: the class teacher first, then the other
/// teachers, the school office, students and parents.
enum ContactGroup {
  classTeacher('Class teacher'),
  teachers('Teachers'),
  office('School office'),
  students('Students'),
  parents('Parents');

  const ContactGroup(this.title);
  final String title;
}

ContactGroup contactGroupOf(Json u, {Set<String> classTeacherIds = const {}}) {
  if (jBool(u, ['isClassTeacher']) || classTeacherIds.contains(jId(u))) return ContactGroup.classTeacher;
  return switch (jStr(u, ['role']).toUpperCase()) {
    'TEACHER' => ContactGroup.teachers,
    'STUDENT' => ContactGroup.students,
    'PARENT' => ContactGroup.parents,
    _ => ContactGroup.office,
  };
}

/// Pick a person to message. The API only returns people this user is
/// allowed to contact (e.g. a parent sees their children's teachers). People
/// are grouped, with the class teacher first, and each teacher shows what they teach.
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

  /// Teacher id → {isClassTeacher, subjects} for a student's / a parent's children's teachers.
  final _teacherInfo = <String, Json>{};

  @override
  void initState() {
    super.initState();
    _role = widget.role;
    _loadTeacherInfo();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  /// Who teaches what (and who is the class teacher). Best effort: without it the list still works.
  Future<void> _loadTeacherInfo() async {
    final me = ref.read(currentUserProvider);
    final repo = ref.read(repoProvider);
    final paths = <String>[];
    if (me?.role == UserRole.student) {
      paths.add(ApiConstants.qaTeachers);
    } else if (me?.role == UserRole.parent) {
      final kids = jList(jAt(repo.peek(ApiConstants.parentDashboard)?.data, 'children')).map(jId).where((e) => e.isNotEmpty).toList();
      if (kids.isEmpty) {
        try {
          kids.addAll(jList(jAt((await repo.fetch(ApiConstants.parentDashboard)).data, 'children')).map(jId).where((e) => e.isNotEmpty));
        } catch (_) {/* offline: the plain list */}
      }
      final chosen = ref.read(selectedChildProvider);
      for (final id in kids.isEmpty ? [if (chosen != null) chosen] : kids.take(4)) {
        paths.add(ApiConstants.parentChildTeachers(id));
      }
    }
    for (final p in paths) {
      try {
        final d = await repo.fetch(p);
        for (final t in d.list(const ['teachers'])) {
          final id = jId(t);
          if (id.isEmpty) continue;
          final old = _teacherInfo[id];
          _teacherInfo[id] = {
            'isClassTeacher': jBool(t, ['isClassTeacher']) || jBool(old, ['isClassTeacher']),
            'subjects': <String>{
              ...?(old?['subjects'] as List?)?.cast<String>(),
              for (final s in jList(t['subjects'])) jStr(s, ['name']),
            }.where((e) => e.isNotEmpty).toList(),
          };
        }
      } catch (_) {/* the plain list is still fine */}
    }
    if (mounted && _teacherInfo.isNotEmpty) setState(() {});
  }

  ContactGroup _groupOf(Json u) => contactGroupOf(u, classTeacherIds: {
        for (final e in _teacherInfo.entries)
          if (jBool(e.value, ['isClassTeacher'])) e.key,
      });

  /// "Class teacher · Maths, Science" / "Parent of Ali" / "Principal".
  String _about(BuildContext context, Json u) {
    final role = context.tr(UserRole.fromApi(u['role']).label);
    final info = _teacherInfo[jId(u)];
    final subjects = ((info?['subjects'] as List?) ?? const []).take(3).map((s) => context.subj('$s')).join(context.isUrdu ? '، ' : ', ');
    if (subjects.isNotEmpty) return subjects;
    final kids = jList(u['children']).map((c) => jName(c)).where((e) => e.isNotEmpty).join(context.isUrdu ? '، ' : ', ');
    if (kids.isNotEmpty) return context.tr('Parent of {name}', {'name': kids});
    return role;
  }

  @override
  Widget build(BuildContext context) {
    final my = ref.watch(currentUserProvider)?.role;
    final roles = switch (my) {
      UserRole.student => [RoleNames.teacher, RoleNames.principal, RoleNames.admin],
      UserRole.parent => [RoleNames.teacher, RoleNames.principal, RoleNames.admin],
      _ => [RoleNames.teacher, RoleNames.student, RoleNames.parent, RoleNames.principal, RoleNames.admin],
    };
    final t = Theme.of(context);
    return Scaffold(
      appBar: AreaAppBar(title: Text(widget.title ?? context.tr('New message'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
          child: TextField(
            key: const Key('contact-search'),
            textInputAction: TextInputAction.search,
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
            height: context.isUrdu ? 58 : 54,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              children: [
                for (final r in <String?>[null, ...roles])
                  Padding(
                    padding: const EdgeInsetsDirectional.only(end: 8),
                    child: ChoiceChip(
                      showCheckmark: false,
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
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
            emptyBuilder: (context) => Padding(
              padding: const EdgeInsets.only(top: 32),
              child: FriendlyEmpty(
                area: Area.teal,
                // Nothing typed and still nobody: the school has not linked anyone yet (a new account).
                title: context.tr(_search.isEmpty ? 'No one to message yet' : 'No one found'),
                message: context.tr(_search.isEmpty
                    ? 'When the school sets up your class, the people you can message appear here.'
                    : 'Check the spelling, or search by the ID written on the school card.'),
              ),
            ),
            // The class teacher first, then by group; the API's name order stays inside a group.
            sort: (a, b) => _groupOf(a).index - _groupOf(b).index,
            groupHeader: (context, previous, u) {
              final g = _groupOf(u);
              if (previous != null && _groupOf(previous) == g) return null;
              return Padding(
                padding: EdgeInsetsDirectional.fromSTEB(4, previous == null ? 6 : 12, 4, 8),
                child: Row(children: [
                  if (g == ContactGroup.classTeacher) ...[
                    Icon(Icons.star_rounded, size: 18, color: AppTheme.marigold),
                    const SizedBox(width: 6),
                  ],
                  Text(context.tr(g.title), style: t.textTheme.labelLarge?.copyWith(color: t.colorScheme.onSurfaceVariant)),
                ]),
              );
            },
            itemBuilder: (context, u, _) {
              final name = jName(u, jStr(u, ['uniqueId']));
              final about = _about(context, u);
              final classTeacher = _groupOf(u) == ContactGroup.classTeacher;
              return AppCard(
                key: Key('contact-${jId(u)}'),
                padding: EdgeInsets.zero,
                onTap: () => widget.pickOnly
                    ? Navigator.of(context).pop(u)
                    : Navigator.of(context).pushReplacement(MaterialPageRoute(
                        builder: (_) => ChatScreen(
                            userId: jId(u),
                            name: name,
                            avatar: jStr(u, ['avatar']),
                            subtitle: classTeacher && about != context.tr('Class teacher') ? context.dot([context.tr('Class teacher'), about]) : about))),
                child: PersonRow(
                  name: name,
                  subtitle: about,
                  uniqueId: jStr(u, ['uniqueId']),
                  avatar: Avatar(name: name, url: jStr(u, ['avatar']), radius: 24),
                  trailing: widget.pickOnly
                      ? const Chevron()
                      : AreaIcon.soft(Area.teal, Icons.chat_bubble_rounded, size: 36),
                ),
              );
            },
          ),
        ),
      ]),
    );
  }
}
