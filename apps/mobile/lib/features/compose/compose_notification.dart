import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/repo.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';
import '../chat/conversations.dart';
import '../common/widgets.dart';

enum _Audience { everyone, teachers, students, parents, classGroup, person }

/// Builds the request for "send a notification" (unit-tested).
///
/// Principal / administration → `POST /communication/notify`
///   `{title, body, priority, roles?, classId?, sectionId?, userIds?}`.
/// Teacher → `POST /teacher/notify`
///   `{title, body, priority, audience, classId, sectionId}` or `{studentIds, includeParents}`.
({String path, Map<String, dynamic> body}) buildNotifyRequest({
  required UserRole sender,
  required String title,
  required String message,
  required bool urgent,
  required String audience, // everyone|teachers|students|parents|classGroup|person
  ClassSection? classSection,
  String classWho = 'BOTH', // STUDENTS | PARENTS | BOTH
  String? personId,
  bool personIsStudent = false,
  bool includeParents = false,
}) {
  final base = <String, dynamic>{'title': title.trim(), 'body': message.trim(), 'priority': urgent ? 'URGENT' : 'NORMAL'};
  final cs = classSection;
  if (sender == UserRole.teacher) {
    if (audience == 'person' && personId != null) {
      return (
        path: ApiConstants.teacherNotify,
        body: personIsStudent
            ? {...base, 'studentIds': [personId], 'includeParents': includeParents}
            : {...base, 'userIds': [personId]},
      );
    }
    return (
      path: ApiConstants.teacherNotify,
      body: {
        ...base,
        'audience': classWho,
        if (cs != null) 'classId': cs.classId,
        if (cs != null && cs.sectionId.isNotEmpty) 'sectionId': cs.sectionId,
      },
    );
  }
  final roles = switch (audience) {
    'everyone' => [RoleNames.teacher, RoleNames.student, RoleNames.parent],
    'teachers' => [RoleNames.teacher],
    'students' => [RoleNames.student],
    'parents' => [RoleNames.parent],
    'classGroup' => switch (classWho) {
        'STUDENTS' => [RoleNames.student],
        'PARENTS' => [RoleNames.parent],
        _ => [RoleNames.student, RoleNames.parent],
      },
    _ => <String>[],
  };
  return (
    path: ApiConstants.notify,
    body: {
      ...base,
      if (audience == 'person' && personId != null) 'userIds': [personId] else 'roles': roles,
      if (audience == 'classGroup' && cs != null) 'classId': cs.classId,
      if (audience == 'classGroup' && cs != null && cs.sectionId.isNotEmpty) 'sectionId': cs.sectionId,
    },
  );
}

/// Send a notification to one person or to a whole group
/// (principal, administration and teachers).
class ComposeNotificationScreen extends ConsumerStatefulWidget {
  const ComposeNotificationScreen({super.key, this.person, this.personIsStudent = false, this.classSection});

  /// Pre-selected receiver (individual notification).
  final Json? person;
  final bool personIsStudent;

  /// Pre-selected class (teacher flow).
  final ClassSection? classSection;
  @override
  ConsumerState<ComposeNotificationScreen> createState() => _ComposeNotificationScreenState();
}

class _ComposeNotificationScreenState extends ConsumerState<ComposeNotificationScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController();
  final _body = TextEditingController();
  late _Audience _audience;
  List<ClassSection> _classes = const [];
  ClassSection? _class;
  String _who = 'BOTH';
  Json? _person;
  bool _includeParents = false;
  bool _urgent = false;
  bool _busy = false;

  UserRole get _role => ref.read(currentUserProvider)?.role ?? UserRole.unknown;
  bool get _teacher => _role == UserRole.teacher;

  @override
  void initState() {
    super.initState();
    _person = widget.person;
    _class = widget.classSection;
    _audience = _person != null ? _Audience.person : (_teacher ? _Audience.classGroup : _Audience.everyone);
    _loadClasses();
  }

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    super.dispose();
  }

  Future<void> _loadClasses() async {
    final path = switch (_role) {
      UserRole.teacher => ApiConstants.teacherClasses,
      UserRole.principal => ApiConstants.principalClasses,
      _ => ApiConstants.adminClasses,
    };
    try {
      final d = await ref.read(repoProvider).fetch(path);
      final rows = d.list(const ['classes']);
      if (!mounted) return;
      setState(() {
        _classes = _teacher ? ClassSection.parseList(rows) : flattenClassTree(rows, wholeClass: true);
        if (_class != null) {
          final match = _classes.where((c) => c.key == _class!.key);
          _class = match.isEmpty ? null : match.first;
        }
        if (_class == null && _classes.length == 1) _class = _classes.first;
      });
    } catch (_) {}
  }

  Future<void> _pickPerson() async {
    final picked = await push<Json>(context, ContactPickerScreen(title: context.tr('Choose a person'), pickOnly: true));
    if (picked != null) setState(() => _person = picked);
  }

  Future<void> _send() async {
    if (!(_form.currentState?.validate() ?? false)) return;
    if (_audience == _Audience.classGroup && _class == null) {
      showToast(context, context.tr('Choose the class'), error: true);
      return;
    }
    if (_audience == _Audience.person && _person == null) {
      showToast(context, context.tr('Choose a person'), error: true);
      return;
    }
    final req = buildNotifyRequest(
      sender: _role,
      title: _title.text,
      message: _body.text,
      urgent: _urgent,
      audience: _audience.name,
      classSection: _class,
      classWho: _who,
      personId: _person == null ? null : jId(_person),
      personIsStudent: widget.personIsStudent || UserRole.fromApi(jAt(_person, 'role')) == UserRole.student,
      includeParents: _includeParents,
    );
    setState(() => _busy = true);
    int? count;
    final ok = await guard(context, () async {
      final r = await ref.read(apiProvider).post(req.path, body: req.body);
      count = jNum(r.data, ['recipients', 'sent', 'count'])?.toInt();
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    showToast(context,
        count == null ? context.tr('Notification sent') : context.tr('Notification sent to {n} people', {'n': count}));
    Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final options = <(_Audience, String, IconData)>[
      if (!_teacher) (_Audience.everyone, 'Whole school', Icons.apartment_rounded),
      if (!_teacher) (_Audience.teachers, 'All teachers', Icons.co_present_outlined),
      if (!_teacher) (_Audience.students, 'All students', Icons.school_outlined),
      if (!_teacher) (_Audience.parents, 'All parents', Icons.family_restroom_rounded),
      (_Audience.classGroup, 'One class', Icons.groups_2_outlined),
      (_Audience.person, 'One person', Icons.person_outline_rounded),
    ];
    final personIsStudent = widget.personIsStudent || UserRole.fromApi(jAt(_person, 'role')) == UserRole.student;
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Send notification'))),
      body: Form(
        key: _form,
        child: ListView(padding: kPagePadding, children: [
          Text(context.tr('Send to'), style: Theme.of(context).textTheme.labelLarge),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final o in options)
              ChoiceChip(
                key: Key('aud-${o.$1.name}'),
                avatar: Icon(o.$3, size: 18),
                label: Text(context.tr(o.$2)),
                selected: _audience == o.$1,
                onSelected: (_) => setState(() => _audience = o.$1),
              ),
          ]),
          if (_audience == _Audience.classGroup) ...[
            const SizedBox(height: 14),
            DropdownButtonFormField<String>(
              value: _class?.key,
              isExpanded: true,
              decoration: InputDecoration(labelText: context.tr('Class')),
              items: [
                for (final c in _classes)
                  DropdownMenuItem(
                    value: c.key,
                    child: Text(c.sectionId.isEmpty && !_teacher ? '${c.className} (${context.tr('all sections')})' : c.label),
                  ),
              ],
              onChanged: (v) => setState(() => _class = _classes.firstWhere((c) => c.key == v)),
            ),
            const SizedBox(height: 12),
            SegmentedButton<String>(
              segments: [
                ButtonSegment(value: 'STUDENTS', label: Text(context.tr('Students'))),
                ButtonSegment(value: 'PARENTS', label: Text(context.tr('Parents'))),
                ButtonSegment(value: 'BOTH', label: Text(context.tr('Both'))),
              ],
              selected: {_who},
              onSelectionChanged: (v) => setState(() => _who = v.first),
            ),
          ],
          if (_audience == _Audience.person) ...[
            const SizedBox(height: 14),
            AppCard(
              onTap: widget.person == null ? _pickPerson : null,
              child: Row(children: [
                Avatar(name: _person == null ? '?' : jName(_person), radius: 18),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    _person == null
                        ? context.tr('Choose a person')
                        : '${jName(_person, jStr(_person, ['name']))} · ${context.tr(UserRole.fromApi(jAt(_person, 'role')).label)}',
                    style: Theme.of(context).textTheme.titleSmall,
                  ),
                ),
                if (widget.person == null) const Icon(Icons.chevron_right_rounded),
              ]),
            ),
            if (_teacher && personIsStudent)
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(context.tr('Also send to the parents')),
                value: _includeParents,
                onChanged: (v) => setState(() => _includeParents = v),
              ),
          ],
          const SizedBox(height: 16),
          TextFormField(
            key: const Key('notify-title'),
            controller: _title,
            textCapitalization: TextCapitalization.sentences,
            maxLength: 200,
            decoration: InputDecoration(labelText: context.tr('Title'), counterText: ''),
            validator: (v) => (v ?? '').trim().length < 2 ? context.tr('Required') : null,
          ),
          const SizedBox(height: 14),
          TextFormField(
            key: const Key('notify-body'),
            controller: _body,
            minLines: 4,
            maxLines: 10,
            maxLength: 2000,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(labelText: context.tr('Message')),
            validator: (v) => (v ?? '').trim().isEmpty ? context.tr('Required') : null,
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            secondary: const Icon(Icons.priority_high_rounded),
            title: Text(context.tr('Mark as urgent')),
            value: _urgent,
            onChanged: (v) => setState(() => _urgent = v),
          ),
          const SizedBox(height: 12),
          BusyButton(
            key: const Key('notify-send'),
            label: context.tr('Send notification'),
            icon: Icons.send_rounded,
            busy: _busy,
            onPressed: _send,
          ),
        ]),
      ),
    );
  }
}
