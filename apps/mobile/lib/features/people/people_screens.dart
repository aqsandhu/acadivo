import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';
import '../chat/chat_screen.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import '../compose/compose_notification.dart';
import '../reports/report_screens.dart';

String personUserId(Json p) => jStr(p, ['userId', 'user.id', 'id']);
String personName(Json p) => jName(p, jStr(p, ['fullName', 'name', 'uniqueId', 'user.uniqueId']));

class PersonTile extends StatelessWidget {
  const PersonTile({super.key, required this.person, this.onTap, this.trailing});
  final Json person;
  final VoidCallback? onTap;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    final p = person;
    final t = Theme.of(context);
    final cls = [jStr(p, ['class.name', 'student.class.name', 'className']), jStr(p, ['section.name', 'student.section.name', 'sectionName'])]
        .where((e) => e.isNotEmpty)
        .join(' - ');
    final roll = jStr(p, ['rollNumber', 'student.rollNumber']);
    final sub = [
      jStr(p, ['uniqueId', 'user.uniqueId']),
      if (cls.isNotEmpty) cls,
      if (roll.isNotEmpty) context.tr('Roll no. {n}', {'n': roll}),
    ].where((e) => e.isNotEmpty).join(' · ');
    return AppCard(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      onTap: onTap,
      child: Row(children: [
        Avatar(name: personName(p), url: jStr(p, ['avatar', 'user.avatar'])),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(personName(p), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
            if (sub.isNotEmpty) Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
          ]),
        ),
        if (jAny(p, ['isActive', 'user.isActive']) == false) const StatusChip('INACTIVE'),
        trailing ?? const Icon(Icons.chevron_right_rounded),
      ]),
    );
  }
}

typedef DirectoryTab = ({String label, String path, String role});

/// Searchable school directory (principal / administration).
class DirectoryScreen extends ConsumerStatefulWidget {
  const DirectoryScreen({super.key, required this.tabs, this.canCreate = false});
  final List<DirectoryTab> tabs;
  final bool canCreate;
  @override
  ConsumerState<DirectoryScreen> createState() => _DirectoryScreenState();
}

class _DirectoryScreenState extends ConsumerState<DirectoryScreen> with SingleTickerProviderStateMixin {
  late final _tabs = TabController(length: widget.tabs.length, vsync: this);
  late final _keys = [for (final _ in widget.tabs) GlobalKey<PagedListState>()];
  String _search = '';
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    _tabs.dispose();
    super.dispose();
  }

  void _openPerson(Json p, String role) {
    final me = ref.read(currentUserProvider)?.role;
    final id = personUserId(p);
    final withRole = {...p, 'id': id, 'role': role, 'firstName': jStr(p, ['firstName', 'user.firstName']), 'lastName': jStr(p, ['lastName', 'user.lastName'])};
    showModalBottomSheet<void>(
      context: context,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(
            leading: Avatar(name: personName(p), url: jStr(p, ['avatar', 'user.avatar'])),
            title: Text(personName(p)),
            subtitle: Text([
              jStr(p, ['uniqueId', 'user.uniqueId']),
              jStr(p, ['phone', 'user.phone']),
            ].where((e) => e.isNotEmpty).join(' · ')),
            trailing: IconButton(
              tooltip: c.tr('Copy ID'),
              icon: const Icon(Icons.copy_rounded, size: 18),
              onPressed: () {
                Clipboard.setData(ClipboardData(text: jStr(p, ['uniqueId', 'user.uniqueId'])));
                showToast(context, context.tr('Copied'));
              },
            ),
          ),
          const Divider(),
          ListTile(
            leading: const Icon(Icons.chat_bubble_outline_rounded),
            title: Text(c.tr('Send a message')),
            onTap: () {
              Navigator.pop(c);
              push(context, ChatScreen(userId: id, name: personName(p)));
            },
          ),
          ListTile(
            leading: const Icon(Icons.notifications_active_outlined),
            title: Text(c.tr('Send a notification')),
            onTap: () {
              Navigator.pop(c);
              push(context, ComposeNotificationScreen(person: withRole));
            },
          ),
          if (me == UserRole.admin || me == UserRole.principal)
            ListTile(
              leading: const Icon(Icons.lock_reset_rounded),
              title: Text(c.tr('Reset password')),
              subtitle: Text(c.tr('The user sets a new password with a code sent by SMS')),
              onTap: () async {
                Navigator.pop(c);
                if (!await confirm(context, context.tr('Reset password for {name}?', {'name': personName(p)}))) return;
                if (!mounted) return;
                await guard(context, () => ref.read(apiProvider).post(ApiConstants.adminUserResetPassword(id)),
                    success: context.tr('Password reset. The user can set a new one at first login.'));
              },
            ),
          const SizedBox(height: 8),
        ]),
      ),
    );
  }

  Future<void> _create() async {
    final role = widget.tabs[_tabs.index].role;
    final ok = await push<bool>(context, role == 'TEACHER' ? const CreateTeacherScreen() : const CreateStudentScreen());
    if (ok == true) {
      for (final k in _keys) {
        k.currentState?.reload();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('People')),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(108),
          child: Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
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
            TabBar(controller: _tabs, tabs: [for (final t in widget.tabs) Tab(text: context.tr(t.label))]),
          ]),
        ),
      ),
      floatingActionButton: widget.canCreate
          ? AnimatedBuilder(
              animation: _tabs,
              builder: (context, _) {
                final role = widget.tabs[_tabs.index].role;
                if (role != 'STUDENT' && role != 'TEACHER') return const SizedBox.shrink();
                return FloatingActionButton.extended(
                  onPressed: _create,
                  icon: const Icon(Icons.person_add_alt_1_rounded),
                  label: Text(context.tr(role == 'TEACHER' ? 'Add teacher' : 'Add student')),
                );
              },
            )
          : null,
      body: TabBarView(controller: _tabs, children: [
        for (var i = 0; i < widget.tabs.length; i++)
          PagedList(
            key: _keys[i],
            path: widget.tabs[i].path,
            query: {'search': _search},
            hints: const ['users', 'teachers', 'students', 'parents', 'staff'],
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
            emptyMessage: context.tr('No one found'),
            emptyIcon: Icons.person_search_outlined,
            itemBuilder: (context, p, _) => PersonTile(person: p, onTap: () => _openPerson(p, widget.tabs[i].role)),
          ),
      ]),
    );
  }
}

Future<void> _showNewIds(BuildContext context, List<(String, String)> ids) => showDialog<void>(
      context: context,
      builder: (c) => AlertDialog(
        icon: const Icon(Icons.check_circle_rounded, size: 40),
        title: Text(c.tr('Account created')),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(c.tr('Give these IDs to the family. They set their own password at first login with a code sent by SMS.')),
          const SizedBox(height: 12),
          for (final (label, id) in ids)
            if (id.isNotEmpty)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(c.tr(label)),
                subtitle: SelectableText(id,
                    textDirection: TextDirection.ltr, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                trailing: IconButton(
                  icon: const Icon(Icons.copy_rounded),
                  onPressed: () => Clipboard.setData(ClipboardData(text: id)),
                ),
              ),
        ]),
        actions: [FilledButton(onPressed: () => Navigator.pop(c), child: Text(c.tr('Done')))],
      ),
    );

const _genders = [Choice('MALE', 'Male'), Choice('FEMALE', 'Female'), Choice('OTHER', 'Other')];

/// Administration: admit a student. IDs are generated by the server: the
/// parent's ID is the student's ID with PRT instead of STD.
class CreateStudentScreen extends ConsumerWidget {
  const CreateStudentScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('Add student'),
        intro: context.tr('The student ID and parent ID are created automatically.'),
        submitLabel: 'Create account',
        fields: [
          const FieldSpec('firstName', 'First name'),
          const FieldSpec('lastName', 'Last name', required: false),
          _classSectionField,
          const FieldSpec('gender', 'Gender', type: FieldType.choice, options: _genders, required: false),
          const FieldSpec('dateOfBirth', 'Date of birth', type: FieldType.date, required: false),
          const FieldSpec('rollNumber', 'Roll number', required: false),
          const FieldSpec('parentFirstName', 'Parent / guardian name'),
          const FieldSpec('parentPhone', 'Parent mobile number', type: FieldType.phone, hint: '03001234567'),
          const FieldSpec('relation', 'Relation', type: FieldType.choice, initial: 'FATHER', options: [
            Choice('FATHER', 'Father'),
            Choice('MOTHER', 'Mother'),
            Choice('GUARDIAN', 'Guardian'),
          ]),
        ],
        onSubmit: (v, _) async {
          final cs = (v.remove('classSection') as String).split('|');
          final r = await ref.read(apiProvider).post(ApiConstants.adminStudents, body: {
            'firstName': v['firstName'],
            if (v['lastName'] != null) 'lastName': v['lastName'],
            'classId': cs[0],
            'sectionId': cs[1],
            if (v['gender'] != null) 'gender': v['gender'],
            if (v['dateOfBirth'] != null) 'dateOfBirth': fmtApiDate(v['dateOfBirth'] as DateTime),
            if (v['rollNumber'] != null) 'rollNumber': v['rollNumber'],
            'parent': {'firstName': v['parentFirstName'], 'phone': v['parentPhone'], 'relation': v['relation'] ?? 'FATHER'},
          });
          if (!context.mounted) return;
          await _showNewIds(context, [
            ('Student ID', jStr(r.meta, ['uniqueId'], jStr(r.data, ['uniqueId', 'user.uniqueId', 'student.uniqueId']))),
            ('Parent ID', jStr(r.meta, ['parentUniqueId'], jStr(r.data, ['parent.uniqueId', 'parents.0.uniqueId']))),
          ]);
        },
      );
}

/// A "class - section" dropdown fed by the school class list.
final _classSectionField = FieldSpec(
  'classSection',
  'Class',
  type: FieldType.choice,
  optionsPath: ApiConstants.adminClasses,
  optionsHints: const ['classes'],
  optionsBuilder: (rows) => [
    for (final cs in flattenClassTree(rows))
      if (cs.sectionId.isNotEmpty) Choice('${cs.classId}|${cs.sectionId}', cs.label),
  ],
);

class CreateTeacherScreen extends ConsumerWidget {
  const CreateTeacherScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('Add teacher'),
        intro: context.tr('The teacher ID is created automatically.'),
        submitLabel: 'Create account',
        fields: const [
          FieldSpec('firstName', 'First name'),
          FieldSpec('lastName', 'Last name', required: false),
          FieldSpec('phone', 'Mobile number', type: FieldType.phone, hint: '03001234567'),
          FieldSpec('email', 'Email', required: false),
          FieldSpec('gender', 'Gender', type: FieldType.choice, options: _genders, required: false),
          FieldSpec('qualifications', 'Qualification', required: false),
          FieldSpec('specialization', 'Main subject', required: false),
        ],
        onSubmit: (v, _) async {
          final r = await ref.read(apiProvider).post(ApiConstants.adminTeachers, body: v);
          if (!context.mounted) return;
          await _showNewIds(context, [('Teacher ID', jStr(r.meta, ['uniqueId'], jStr(r.data, ['uniqueId', 'user.uniqueId'])))]);
        },
      );
}

/// Teacher: students of one class with quick actions.
class ClassStudentsScreen extends ConsumerWidget {
  const ClassStudentsScreen({super.key, required this.classSection});
  final ClassSection classSection;

  void _open(BuildContext context, Json s) {
    final id = personUserId(s);
    final parents = jList(s['parents']);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (c) => SafeArea(
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            ListTile(
              leading: Avatar(name: personName(s), url: jStr(s, ['avatar'])),
              title: Text(personName(s)),
              subtitle: Text('${jStr(s, ['uniqueId'])} · ${c.tr('Roll no. {n}', {'n': jStr(s, ['rollNumber'])})}'),
            ),
            const Divider(),
            ListTile(
              leading: const Icon(Icons.chat_bubble_outline_rounded),
              title: Text(c.tr('Message student')),
              onTap: () {
                Navigator.pop(c);
                push(context, ChatScreen(userId: id, name: personName(s)));
              },
            ),
            for (final p in parents)
              ListTile(
                leading: const Icon(Icons.family_restroom_rounded),
                title: Text(c.tr('Message {name}', {'name': personName(p)})),
                subtitle: Text(c.tr(statusLabel(jStr(p, ['relation'], 'PARENT')))),
                onTap: () {
                  Navigator.pop(c);
                  push(context, ChatScreen(userId: personUserId(p), name: personName(p)));
                },
              ),
            ListTile(
              leading: const Icon(Icons.notifications_active_outlined),
              title: Text(c.tr('Send a notification')),
              onTap: () {
                Navigator.pop(c);
                push(context, ComposeNotificationScreen(person: {...s, 'id': id, 'role': 'STUDENT'}, personIsStudent: true));
              },
            ),
            ListTile(
              leading: const Icon(Icons.description_outlined),
              title: Text(c.tr('Write progress report')),
              subtitle: Text(c.tr('A PDF is sent to the parents')),
              onTap: () {
                Navigator.pop(c);
                push(context, FillReportScreen(studentId: id, studentName: personName(s)));
              },
            ),
            const SizedBox(height: 8),
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cs = classSection;
    return Scaffold(
      appBar: AppBar(title: Text(cs.label)),
      body: PagedList(
        path: ApiConstants.teacherClassStudents(cs.classId),
        query: {'sectionId': cs.sectionId},
        pageSize: 50,
        hints: const ['students'],
        emptyMessage: context.tr('There are no students in this class yet'),
        emptyIcon: Icons.groups_outlined,
        itemBuilder: (context, s, _) => PersonTile(person: s, onTap: () => _open(context, s)),
      ),
    );
  }
}
