import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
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
  final className = jStr(p, ['class.name', 'student.class.name', 'className']);
  final section = jStr(p, ['section.name', 'student.section.name', 'sectionName']);
  final roll = jStr(p, ['rollNumber', 'student.rollNumber']);
  // A row that knows only its section (a class's own list) says "Section B", never a bare letter;
  // context.dot seals each part, so the Latin letter and the number keep their place in Urdu.
  final place = className.isEmpty
      ? (section.isEmpty ? '' : context.tr('Section {name}', {'name': context.sec(section)}))
      : context.clsSec(className, section);
  return context.dot([place, if (roll.isNotEmpty) context.tr('Roll no. {n}', {'n': roll})]);
}

/// What a person is to the school, in one quiet line: a student's class and roll number, a
/// teacher's subject (or class), a parent's child.
String personLine(BuildContext context, Json p) {
  final place = personPlace(context, p);
  if (place.isNotEmpty) return place;
  final teacher = p['teacher'];
  if (teacher is Map) {
    final cls = [jStr(teacher, ['assignedClass.name']), jStr(teacher, ['assignedSection.name'])].where((e) => e.isNotEmpty).join(' - ');
    return context.dot([displaySubject(jStr(teacher, ['specialization']), context.lang), if (cls.isNotEmpty) '${context.tr('Class teacher')}: ${displayClass(cls, context.lang)}']);
  }
  final children = jList(p['children']);
  if (children.isNotEmpty) {
    final names = children.map((c) => jStr(c, ['firstName'], jStr(c, ['fullName']).split(' ').first)).where((e) => e.isNotEmpty).take(3).join(context.isUrdu ? '، ' : ', ');
    if (names.isNotEmpty) return context.tr('Parent of {name}', {'name': names});
  }
  return '';
}

/// One person of a list, like a row of the phone's own contacts: a large
/// avatar, the name, one line on who they are, the ID, and at the end the
/// one-tap actions the data allows (call, message).
class PersonTile extends StatelessWidget {
  const PersonTile({super.key, required this.person, this.onTap, this.trailing, this.onCall, this.onMessage});
  final Json person;
  final VoidCallback? onTap;
  final Widget? trailing;

  /// Shown as a round phone button when the person has a number.
  final ValueChanged<String>? onCall;
  final VoidCallback? onMessage;
  @override
  Widget build(BuildContext context) {
    final p = person;
    final t = Theme.of(context);
    final urdu = context.isUrdu;
    final inactive = jAny(p, ['isActive', 'user.isActive']) == false;
    final name = personName(p);
    final line = personLine(context, p);
    final id = personUniqueId(p);
    final phone = jStr(p, ['phone', 'user.phone']);
    final call = onCall != null && phone.isNotEmpty;
    final actions = trailing ??
        (call || onMessage != null
            ? Row(mainAxisSize: MainAxisSize.min, children: [
                if (call)
                  RoundAction(
                      key: Key('person-call-$id'),
                      icon: Icons.call_rounded,
                      area: Area.leaf,
                      tooltip: context.tr('Call {name}', {'name': name}),
                      onTap: () => onCall!(phone)),
                if (onMessage != null)
                  RoundAction(
                      key: Key('person-chat-$id'),
                      icon: Icons.chat_bubble_rounded,
                      tooltip: context.tr('Message {name}', {'name': name}),
                      onTap: onMessage!),
              ])
            : (onTap != null ? const Chevron() : null));
    return AppCard(
      padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 8, 12),
      onTap: onTap,
      child: Row(children: [
        Avatar(name: name, url: jStr(p, ['avatar', 'user.avatar']), radius: 24),
        const SizedBox(width: 14),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
            if (line.isNotEmpty)
              Text(line,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: t.textTheme.bodySmall?.copyWith(fontSize: urdu ? 14.5 : 14, color: t.colorScheme.onSurface.withValues(alpha: 0.78))),
            if (id.isNotEmpty) Text(idText(id), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall?.copyWith(fontSize: 13, height: 1.5)),
            if (inactive) const Padding(padding: EdgeInsets.only(top: 4), child: StatusChip('INACTIVE')),
          ]),
        ),
        if (actions != null) ...[const SizedBox(width: 6), actions],
      ]),
    );
  }
}

typedef DirectoryTab = ({String label, String path, String role});

enum _PersonAction { call, message, notify, edit, reset, toggle }

/// Searchable school directory (principal / administration).
class DirectoryScreen extends ConsumerStatefulWidget {
  const DirectoryScreen({super.key, required this.tabs, this.canCreate = false, this.canCreateStaff = false});
  final List<DirectoryTab> tabs;
  final bool canCreate;

  /// Office (administration) accounts are made by the principal only; the server enforces it too.
  final bool canCreateStaff;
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
    final phone = jStr(p, ['phone', 'user.phone']);
    final inactive = jAny(p, ['isActive', 'user.isActive']) == false;
    final staffByPrincipal = role == RoleNames.admin && me == UserRole.principal && id != ref.read(currentUserProvider)?.id;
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
        if (phone.isNotEmpty)
          SheetAction(_PersonAction.call, context.tr('Call {name}', {'name': name}), Icons.call_rounded,
              area: Area.leaf, subtitle: ltrIsolate(phone), key: const Key('person-call')),
        SheetAction(_PersonAction.message, context.tr('Send a message'), Icons.chat_bubble_rounded,
            area: Area.teal, subtitle: context.tr('A private chat with this person'), key: const Key('person-message')),
        SheetAction(_PersonAction.notify, context.tr('Send a notification'), Icons.campaign_rounded,
            area: Area.coral, subtitle: context.tr('A short notice that rings on their phone'), key: const Key('person-notify')),
        // Office accounts are the principal's to change (the server enforces it too).
        if (staffByPrincipal)
          SheetAction(_PersonAction.edit, context.tr('Edit details'), Icons.edit_rounded,
              area: Area.slate, subtitle: context.tr('Name, phone, email and department'), key: const Key('person-edit')),
        if (staffByPrincipal && inactive)
          SheetAction(_PersonAction.toggle, context.tr('Switch account on'), Icons.play_circle_rounded,
              area: Area.leaf, subtitle: context.tr('This person can sign in again'), key: const Key('person-toggle')),
        if (me == UserRole.admin || me == UserRole.principal)
          SheetAction(_PersonAction.reset, context.tr('Reset password'), Icons.lock_reset_rounded,
              danger: true, subtitle: context.tr('The user sets a new password with a code sent by SMS'), key: const Key('person-reset')),
        if (staffByPrincipal && !inactive)
          SheetAction(_PersonAction.toggle, context.tr('Switch account off'), Icons.power_settings_new_rounded,
              danger: true, subtitle: context.tr('This person cannot sign in until you switch it on again'), key: const Key('person-toggle')),
      ],
    );
    if (action == null || !mounted) return;
    switch (action) {
      case _PersonAction.call:
        await _call(phone);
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
      case _PersonAction.edit:
        if (await push<bool>(context, EditStaffScreen(person: p)) == true) _reloadAll();
      case _PersonAction.toggle:
        if (!inactive &&
            !await confirm(context, context.tr('Switch off the account of {name}?', {'name': name}),
                message: context.tr('This person cannot sign in until you switch it on again. Nothing is deleted.'), yes: context.tr('Switch off'), danger: true)) {
          return;
        }
        if (!mounted) return;
        final api = ref.read(apiProvider);
        final ok = await guard(context, () => api.post(inactive ? ApiConstants.adminUserActivate(id) : ApiConstants.adminUserDeactivate(id)),
            success: context.tr(inactive ? 'Account switched on' : 'Account switched off'));
        if (ok) _reloadAll();
    }
  }

  void _reloadAll() {
    for (final k in _keys) {
      k.currentState?.reload();
    }
  }

  Future<void> _call(String phone) async {
    final ok = await launchUrl(Uri(scheme: 'tel', path: phone));
    if (!ok && mounted) showToast(context, context.tr('This phone cannot make calls. The number is {n}.', {'n': ltrIsolate(phone)}), error: true);
  }

  /// "34 students" over the list: who is on this tab and what a tap does.
  Widget _banner(BuildContext context, String role, int total) {
    final (icon, one, many) = switch (role) {
      'TEACHER' => (Icons.co_present_rounded, '1 teacher', '{n} teachers'),
      'PARENT' => (Icons.family_restroom_rounded, '1 parent', '{n} parents'),
      'ADMIN' => (Icons.badge_rounded, '1 person in the office', '{n} people in the office'),
      _ => (Icons.school_rounded, '1 student', '{n} students'),
    };
    return ScreenBanner(
      key: Key('people-banner-$role'),
      area: Area.slate,
      icon: icon,
      headline: total == 1 ? context.tr(one) : context.tr(many, {'n': fmtCount(total)}),
      detail: context.tr('Tap a name to call, message or send a notice.'),
    );
  }

  Future<void> _create() async {
    final role = widget.tabs[_tabs.index].role;
    var again = false;
    final ok = await push<bool>(
        context,
        switch (role) {
          'TEACHER' => CreateTeacherScreen(onHandedOver: (a) => again = a),
          'ADMIN' => const CreateStaffScreen(),
          _ => CreateStudentScreen(onHandedOver: (a) => again = a),
        });
    if (ok == true) _reloadAll();
    if (again && mounted) await _create();
  }

  bool _canAdd(String role) => role == 'ADMIN' ? widget.canCreateStaff : widget.canCreate && (role == 'STUDENT' || role == 'TEACHER');

  String _addLabel(String role) => switch (role) { 'TEACHER' => 'Add teacher', 'ADMIN' => 'Add office staff', _ => 'Add student' };

  /// Why this tab is empty and nothing can be added here.
  String _emptyWhy(String role) => switch (role) {
        'PARENT' => 'Parents are added together with their child.',
        'ADMIN' => 'Office accounts are made by the principal.',
        _ => 'The school office adds people here.',
      };

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(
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
      floatingActionButton: widget.canCreate || widget.canCreateStaff
          ? AnimatedBuilder(
              animation: _tabs,
              builder: (context, _) {
                final role = widget.tabs[_tabs.index].role;
                if (!_canAdd(role)) return const SizedBox.shrink();
                return FloatingActionButton.extended(
                  key: const Key('people-add'),
                  onPressed: _create,
                  icon: const Icon(Icons.person_add_alt_1_rounded),
                  label: Text(context.tr(_addLabel(role))),
                );
              },
            )
          : null,
      body: TabBarView(controller: _tabs, children: [
        for (var i = 0; i < widget.tabs.length; i++)
          PagedList(
            key: _keys[i],
            path: widget.tabs[i].path,
            // Office accounts that were switched off stay in the list, so they can be switched on again.
            query: {'search': _search, if (widget.tabs[i].role == RoleNames.admin) 'status': 'all'},
            hints: const ['users', 'teachers', 'students', 'parents', 'staff'],
            padding: underFab(context, const EdgeInsets.fromLTRB(16, 8, 16, 0)),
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
                      message: context.tr(_canAdd(widget.tabs[i].role) ? 'Add the first one: it takes about a minute.' : _emptyWhy(widget.tabs[i].role)),
                    ),
            ),
            headerBuilder: _search.isNotEmpty ? null : (context, total) => _banner(context, widget.tabs[i].role, total),
            itemBuilder: (context, p, _) => PersonTile(
              person: p,
              onTap: () => _openPerson(p, widget.tabs[i].role),
              onCall: _call,
              onMessage: () => push(context, ChatScreen(userId: personUserId(p), name: personName(p))),
            ),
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

/// Principal: a new office (administration) account. The ID is made by the server; the person
/// sets their own password at first sign-in with a code sent by SMS.
class CreateStaffScreen extends ConsumerWidget {
  const CreateStaffScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('Add office staff'),
        intro: context.tr('For someone who works in the school office: admissions, fees and records.'),
        submitLabel: 'Create account',
        submitIcon: Icons.person_add_alt_1_rounded,
        fields: const [
          FieldSpec('firstName', 'First name'),
          FieldSpec('lastName', 'Last name', required: false),
          FieldSpec('phone', 'Mobile number', type: FieldType.phone, hint: '03001234567', help: 'The code to set a password is sent to this number.'),
          FieldSpec('email', 'Email', required: false, advanced: true),
          FieldSpec('department', 'Department', required: false, advanced: true),
        ],
        onSubmit: (v, _) async {
          final r = await ref.read(apiProvider).post(ApiConstants.adminStaff, body: v);
          if (!context.mounted) return;
          final name = [v['firstName'], v['lastName']].where((e) => e != null && '$e'.isNotEmpty).join(' ');
          final pw = jStr(r.meta, ['temporaryPassword'], jStr(r.data, ['temporaryPassword']));
          await showHandOver(
            context,
            title: context.tr('{name} is added', {'name': name}),
            message: context.tr('Give this ID to them. They set their own password at first login with a code sent by SMS.'),
            lines: [
              (label: context.tr('Login ID'), value: jStr(r.meta, ['uniqueId'], jStr(r.data, ['uniqueId', 'user.uniqueId']))),
              if (pw.isNotEmpty) (label: context.tr('Temporary password'), value: pw),
            ],
            area: Area.slate,
          );
        },
      );
}

/// Principal: change an office person's details (the website's Staff page does the same).
class EditStaffScreen extends ConsumerWidget {
  const EditStaffScreen({super.key, required this.person});
  final Json person;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = person;
    return FormPage(
      title: context.tr('Edit details'),
      submitLabel: 'Save changes',
      successMessage: context.tr('Details saved'),
      fields: [
        FieldSpec('firstName', 'First name', initial: jStr(p, ['firstName', 'user.firstName'])),
        FieldSpec('lastName', 'Last name', required: false, initial: jStr(p, ['lastName', 'user.lastName'])),
        FieldSpec('phone', 'Mobile number', type: FieldType.phone, hint: '03001234567', initial: jStr(p, ['phone', 'user.phone'])),
        FieldSpec('email', 'Email', required: false, initial: jStr(p, ['email', 'user.email'])),
        FieldSpec('department', 'Department', required: false, initial: jStr(p, ['admin.department', 'department'])),
      ],
      // Emptied optional fields are sent as "" (the server reads that as "none").
      onSubmit: (v, _) => ref.read(apiProvider).patch(ApiConstants.adminStaffOne(personUserId(p)), body: {
        for (final k in const ['firstName', 'lastName', 'phone', 'email', 'department']) k: v[k] ?? '',
      }),
    );
  }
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
      appBar: AreaAppBar(title: Text(context.cls(cs.label))),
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
