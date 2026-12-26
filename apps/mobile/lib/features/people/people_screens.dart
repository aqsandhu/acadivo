import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../../models/class_section.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';
import '../chat/chat_screen.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import '../compose/compose_notification.dart';
import '../reports/report_screens.dart';
import '../school/admin_parts.dart';

String personUserId(Json p) => jStr(p, ['userId', 'user.id', 'id']);
String personName(Json p) => jName(p, jStr(p, ['fullName', 'name', 'uniqueId', 'user.uniqueId']));

String personUniqueId(Json p) => jStr(p, ['uniqueId', 'user.uniqueId']);

/// "Class 5 - B · Roll no. 12": where a student sits (empty for staff).
String personPlace(BuildContext context, Json p) {
  final cls = [jStr(p, ['class.name', 'student.class.name', 'className']), jStr(p, ['section.name', 'student.section.name', 'sectionName'])]
      .where((e) => e.isNotEmpty)
      .join(' - ');
  final roll = jStr(p, ['rollNumber', 'student.rollNumber']);
  return context.dot([cls, if (roll.isNotEmpty) context.tr('Roll no. {n}', {'n': roll})]);
}

/// One person of a list: a compact card with avatar, name, class and ID.
class PersonTile extends StatelessWidget {
  const PersonTile({super.key, required this.person, this.onTap, this.trailing});
  final Json person;
  final VoidCallback? onTap;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    final p = person;
    final inactive = jAny(p, ['isActive', 'user.isActive']) == false;
    return AppCard(
      padding: EdgeInsets.zero,
      onTap: onTap,
      child: PersonRow(
        name: personName(p),
        subtitle: personPlace(context, p),
        uniqueId: personUniqueId(p),
        avatar: Avatar(name: personName(p), url: jStr(p, ['avatar', 'user.avatar']), radius: 20),
        trailing: trailing ??
            (inactive
                ? Row(mainAxisSize: MainAxisSize.min, children: const [StatusChip('INACTIVE'), SizedBox(width: 4), Chevron()])
                : null),
      ),
    );
  }
}

typedef DirectoryTab = ({String label, String path, String role});

enum _PersonAction { message, notify, reset }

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

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  Future<void> _openPerson(Json p, String role) async {
    final me = ref.read(currentUserProvider)?.role;
    final id = personUserId(p);
    final name = personName(p);
    final withRole = {...p, 'id': id, 'role': role, 'firstName': jStr(p, ['firstName', 'user.firstName']), 'lastName': jStr(p, ['lastName', 'user.lastName'])};
    final action = await showActionSheet<_PersonAction>(
      context,
      header: SheetHeader(
        leading: Avatar(name: name, url: jStr(p, ['avatar', 'user.avatar']), radius: 28),
        title: name,
        subtitle: context.dot([context.tr(UserRole.fromApi(role).label), personPlace(context, p), ltrIsolate(jStr(p, ['phone', 'user.phone']))]),
        copyId: personUniqueId(p),
      ),
      actions: [
        SheetAction(_PersonAction.message, context.tr('Send a message'), Icons.chat_bubble_rounded,
            area: Area.teal, subtitle: context.tr('A private chat with this person'), key: const Key('person-message')),
        SheetAction(_PersonAction.notify, context.tr('Send a notification'), Icons.campaign_rounded,
            area: Area.coral, subtitle: context.tr('A short notice that rings on their phone'), key: const Key('person-notify')),
        if (me == UserRole.admin || me == UserRole.principal)
          SheetAction(_PersonAction.reset, context.tr('Reset password'), Icons.lock_reset_rounded,
              danger: true, subtitle: context.tr('The user sets a new password with a code sent by SMS'), key: const Key('person-reset')),
      ],
    );
    if (action == null || !mounted) return;
    switch (action) {
      case _PersonAction.message:
        push(context, ChatScreen(userId: id, name: name));
      case _PersonAction.notify:
        push(context, ComposeNotificationScreen(person: withRole));
      case _PersonAction.reset:
        if (!await confirm(context, context.tr('Reset password for {name}?', {'name': name}),
            message: context.tr('The old password stops working at once.'), yes: context.tr('Reset password'), danger: true)) {
          return;
        }
        if (!mounted) return;
        await guard(context, () => ref.read(actionsProvider).resetUserPassword(id),
            success: context.tr('Password reset. The user can set a new one at first login.'));
    }
  }

  Future<void> _create() async {
    final role = widget.tabs[_tabs.index].role;
    var again = false;
    final ok = await push<bool>(
        context, role == 'TEACHER' ? CreateTeacherScreen(onHandedOver: (a) => again = a) : CreateStudentScreen(onHandedOver: (a) => again = a));
    if (ok == true) {
      for (final k in _keys) {
        k.currentState?.reload();
      }
    }
    if (again && mounted) await _create();
  }

  bool _canAdd(String role) => widget.canCreate && (role == 'STUDENT' || role == 'TEACHER');

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('People')),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(116),
          child: Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: SearchBox(
                fieldKey: const Key('people-search'),
                hint: context.tr('Search by name or ID'),
                onChanged: (v) => setState(() => _search = v),
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: TabBar(controller: _tabs, tabs: [for (final t in widget.tabs) Tab(height: 40, text: context.tr(t.label))]),
            ),
            const SizedBox(height: 6),
          ]),
        ),
      ),
      floatingActionButton: widget.canCreate
          ? AnimatedBuilder(
              animation: _tabs,
              builder: (context, _) {
                final role = widget.tabs[_tabs.index].role;
                if (!_canAdd(role)) return const SizedBox.shrink();
                return FloatingActionButton.extended(
                  key: const Key('people-add'),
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
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
            emptyBuilder: (context) => Padding(
              padding: const EdgeInsets.only(top: 24),
              child: _search.isNotEmpty
                  ? FriendlyEmpty(
                      area: Area.slate,
                      title: context.tr('No one found'),
                      message: context.tr('Check the spelling, or search by the ID on the card.'),
                    )
                  : FriendlyEmpty(
                      area: Area.slate,
                      title: context.tr('No one here yet'),
                      message: context.tr(_canAdd(widget.tabs[i].role)
                          ? 'Add the first one: it takes about a minute.'
                          : 'Parents are added together with their child.'),
                      actionLabel: _canAdd(widget.tabs[i].role) ? context.tr(widget.tabs[i].role == 'TEACHER' ? 'Add teacher' : 'Add student') : null,
                      actionIcon: Icons.person_add_alt_1_rounded,
                      onAction: _canAdd(widget.tabs[i].role) ? _create : null,
                    ),
            ),
            itemBuilder: (context, p, _) => PersonTile(person: p, onTap: () => _openPerson(p, widget.tabs[i].role)),
          ),
      ]),
    );
  }
}

const _genders = [Choice('MALE', 'Male'), Choice('FEMALE', 'Female'), Choice('OTHER', 'Other')];

/// Administration: admit a student in two short steps (the student, then the
/// parent). IDs are generated by the server: the parent's ID is the student's
/// ID with PRT instead of STD. Ends with a card of the IDs to hand over.
class CreateStudentScreen extends ConsumerWidget {
  const CreateStudentScreen({super.key, this.onHandedOver});

  /// Told whether "Add another student" was chosen on the hand-over card.
  final ValueChanged<bool>? onHandedOver;
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('Add student'),
        intro: context.tr('The student ID and parent ID are created automatically.'),
        submitLabel: 'Create account',
        submitIcon: Icons.person_add_alt_1_rounded,
        steps: const ['The student', 'The parent'],
        fields: [
          const FieldSpec('firstName', 'First name'),
          const FieldSpec('lastName', 'Last name', required: false),
          _classSectionField,
          const FieldSpec('gender', 'Gender', type: FieldType.choice, options: _genders, required: false, advanced: true),
          const FieldSpec('dateOfBirth', 'Date of birth', type: FieldType.date, required: false, advanced: true),
          const FieldSpec('rollNumber', 'Roll number', required: false, advanced: true),
          const FieldSpec('parentFirstName', 'Parent / guardian name', step: 1),
          const FieldSpec('parentPhone', 'Parent mobile number',
              type: FieldType.phone, hint: '03001234567', help: 'The code to set a password is sent to this number.', step: 1),
          const FieldSpec('relation', 'Relation', type: FieldType.choice, initial: 'FATHER', step: 1, options: [
            Choice('FATHER', 'Father'),
            Choice('MOTHER', 'Mother'),
            Choice('GUARDIAN', 'Guardian'),
          ]),
        ],
        onSubmit: (v, picked) async {
          final cs = (v.remove('classSection') as String).split('|');
          final r = await ref.read(actionsProvider).createStudent(
                firstName: '${v['firstName']}',
                lastName: v['lastName'] as String?,
                classId: cs[0],
                sectionId: cs[1],
                gender: v['gender'] as String?,
                dateOfBirth: v['dateOfBirth'] as DateTime?,
                rollNumber: v['rollNumber'] as String?,
                parentFirstName: '${v['parentFirstName']}',
                parentPhone: '${v['parentPhone']}',
                relation: '${v['relation'] ?? 'FATHER'}',
              );
          if (!context.mounted) return;
          final name = [v['firstName'], v['lastName']].where((e) => e != null && '$e'.isNotEmpty).join(' ');
          final again = await showHandOver(
            context,
            title: context.tr('{name} is admitted', {'name': name}),
            message: context.dot([
              picked['classSection']?.label ?? '',
              context.tr('Give these IDs to the family. They set their own password at first login with a code sent by SMS.'),
            ]),
            lines: [
              (label: context.tr('Student ID'), value: r.uniqueId),
              (label: context.tr('Parent ID'), value: r.parentUniqueId),
            ],
            nextLabel: context.tr('Add another student'),
            nextIcon: Icons.person_add_alt_1_rounded,
            area: Area.slate,
          );
          onHandedOver?.call(again);
        },
      );
}

/// A "class - section" choice fed by the school class list.
final _classSectionField = FieldSpec(
  'classSection',
  'Class',
  type: FieldType.choice,
  optionsPath: ApiConstants.adminClasses,
  optionsHints: const ['classes'],
  translateOptions: false,
  optionsBuilder: (rows) => [
    for (final cs in flattenClassTree(rows))
      if (cs.sectionId.isNotEmpty) Choice('${cs.classId}|${cs.sectionId}', cs.label),
  ],
);

class CreateTeacherScreen extends ConsumerWidget {
  const CreateTeacherScreen({super.key, this.onHandedOver});
  final ValueChanged<bool>? onHandedOver;
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('Add teacher'),
        intro: context.tr('The teacher ID is created automatically.'),
        submitLabel: 'Create account',
        submitIcon: Icons.person_add_alt_1_rounded,
        fields: const [
          FieldSpec('firstName', 'First name'),
          FieldSpec('lastName', 'Last name', required: false),
          FieldSpec('phone', 'Mobile number',
              type: FieldType.phone, hint: '03001234567', help: 'The code to set a password is sent to this number.'),
          FieldSpec('specialization', 'Main subject', required: false),
          FieldSpec('email', 'Email', required: false, advanced: true),
          FieldSpec('gender', 'Gender', type: FieldType.choice, options: _genders, required: false, advanced: true),
          FieldSpec('qualifications', 'Qualification', required: false, advanced: true),
        ],
        onSubmit: (v, _) async {
          final r = await ref.read(actionsProvider).createTeacher(v);
          if (!context.mounted) return;
          final name = [v['firstName'], v['lastName']].where((e) => e != null && '$e'.isNotEmpty).join(' ');
          final again = await showHandOver(
            context,
            title: context.tr('{name} is added', {'name': name}),
            message: context.tr('Give this ID to the teacher. They set their own password at first login with a code sent by SMS.'),
            lines: [(label: context.tr('Teacher ID'), value: r.uniqueId)],
            nextLabel: context.tr('Add another teacher'),
            nextIcon: Icons.person_add_alt_1_rounded,
            area: Area.slate,
          );
          onHandedOver?.call(again);
        },
      );
}

enum _StudentAction { message, parent, notify, report }

/// Teacher: students of one class with quick actions.
class ClassStudentsScreen extends ConsumerWidget {
  const ClassStudentsScreen({super.key, required this.classSection});
  final ClassSection classSection;

  Future<void> _open(BuildContext context, Json s) async {
    final id = personUserId(s);
    final name = personName(s);
    final parents = jList(s['parents']);
    final picked = await showActionSheet<(_StudentAction, Json?)>(
      context,
      header: SheetHeader(
        leading: Avatar(name: name, url: jStr(s, ['avatar']), radius: 28),
        title: name,
        subtitle: personPlace(context, s),
        copyId: jStr(s, ['uniqueId']),
      ),
      actions: [
        SheetAction((_StudentAction.message, null), context.tr('Message student'), Icons.chat_bubble_rounded, area: Area.teal),
        for (final p in parents)
          SheetAction((_StudentAction.parent, p), context.tr('Message {name}', {'name': personName(p)}), Icons.family_restroom_rounded,
              area: Area.teal, subtitle: context.tr(statusLabel(jStr(p, ['relation'], 'PARENT')))),
        SheetAction((_StudentAction.notify, null), context.tr('Send a notification'), Icons.campaign_rounded, area: Area.coral),
        SheetAction((_StudentAction.report, null), context.tr('Write progress report'), Icons.description_rounded,
            area: Area.violet, subtitle: context.tr('A PDF is sent to the parents')),
      ],
    );
    if (picked == null || !context.mounted) return;
    switch (picked.$1) {
      case _StudentAction.message:
        push(context, ChatScreen(userId: id, name: name));
      case _StudentAction.parent:
        push(context, ChatScreen(userId: personUserId(picked.$2!), name: personName(picked.$2!)));
      case _StudentAction.notify:
        push(context, ComposeNotificationScreen(person: {...s, 'id': id, 'role': 'STUDENT'}, personIsStudent: true));
      case _StudentAction.report:
        push(context, FillReportScreen(studentId: id, studentName: name));
    }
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
        emptyBuilder: (context) => Padding(
          padding: const EdgeInsets.only(top: 24),
          child: FriendlyEmpty(area: Area.slate, message: context.tr('There are no students in this class yet')),
        ),
        itemBuilder: (context, s, _) => PersonTile(person: s, onTap: () => _open(context, s)),
      ),
    );
  }
}
