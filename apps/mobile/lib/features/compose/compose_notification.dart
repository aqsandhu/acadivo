import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../../models/class_section.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';
import '../chat/conversations.dart';
import '../common/form_page.dart';
import '../common/widgets.dart';
import '../school/admin_parts.dart';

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

/// Who will get the notification, as one plain sentence part (English key
/// with {vars}; translate with `context.tr(key, vars)`). Unit-tested.
({String text, Map<String, Object?> vars}) audienceWords({
  required String audience, // everyone|teachers|students|parents|classGroup|person
  String className = '',
  String classWho = 'BOTH',
  String personName = '',
  bool includeParents = false,
}) =>
    switch (audience) {
      'everyone' => (text: 'Everyone in the school: teachers, students and parents', vars: const {}),
      'teachers' => (text: 'All teachers of the school', vars: const {}),
      'students' => (text: 'All students of the school', vars: const {}),
      'parents' => (text: 'All parents of the school', vars: const {}),
      'classGroup' => (
          text: switch (classWho) {
            'STUDENTS' => 'The students of {class}',
            'PARENTS' => 'The parents of {class}',
            _ => 'The students of {class} and their parents',
          },
          vars: {'class': className},
        ),
      _ => (text: includeParents ? '{name} and their parents' : 'Only {name}', vars: {'name': personName}),
    };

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
  final _titleKey = GlobalKey();
  final _bodyKey = GlobalKey();
  final _title = TextEditingController();
  final _body = TextEditingController();
  /// Who gets it. The principal and the office start with nothing chosen: a notice must never
  /// go to the whole school only because nobody looked at step 1.
  _Audience? _audience;
  final _whoKey = GlobalKey();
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
    _audience = _person != null ? _Audience.person : (_teacher ? _Audience.classGroup : null);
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

  String get _className {
    final c = _class;
    if (c == null) return '';
    return c.sectionId.isEmpty && !_teacher ? '${context.cls(c.className)} (${context.tr('all sections')})' : context.cls(c.label);
  }

  bool get _personIsStudent => widget.personIsStudent || UserRole.fromApi(jAt(_person, 'role')) == UserRole.student;

  /// "The parents of Class 5 - B": who gets it, or null while the choice is not complete.
  String? _audienceText() {
    if (_audience == null) return null;
    if (_audience == _Audience.classGroup && _class == null) return null;
    if (_audience == _Audience.person && _person == null) return null;
    final w = audienceWords(
      audience: _audience!.name,
      className: _className,
      classWho: _who,
      personName: jName(_person, jStr(_person, ['name'])),
      includeParents: _teacher && _personIsStudent && _includeParents,
    );
    return context.tr(w.text, w.vars);
  }

  Future<void> _pickClass() async {
    final v = await showChoiceSheet(context,
        title: context.tr('Choose the class'),
        options: [
          for (final c in _classes)
            Choice(c.key, c.sectionId.isEmpty && !_teacher ? '${context.cls(c.className)} (${context.tr('all sections')})' : context.cls(c.label))
        ],
        selected: _class?.key);
    if (v != null && mounted) setState(() => _class = _classes.firstWhere((c) => c.key == v));
  }

  /// The last look before it goes out: who gets it, in words, and the message.
  Future<bool> _confirmSend(String who) async {
    final t = Theme.of(context);
    final r = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (c) => SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(c.tr('Send this now?'), style: t.textTheme.titleLarge),
            const SizedBox(height: 12),
            HintStrip(who, key: const Key('notify-confirm-who'), icon: Icons.groups_rounded, area: Area.coral),
            const SizedBox(height: 12),
            AppCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (_urgent) Padding(padding: const EdgeInsets.only(bottom: 6), child: StatusChip(c.tr('Urgent'), tone: Tone.bad, icon: Icons.priority_high_rounded)),
                Text(_title.text.trim(), textAlign: appStart(c), style: writtenStyle(c, t.textTheme.titleSmall, _title.text)),
                const SizedBox(height: 4),
                Text(_body.text.trim(),
                    maxLines: 6, overflow: TextOverflow.ellipsis, textAlign: appStart(c), style: writtenStyle(c, t.textTheme.bodyMedium, _body.text)),
              ]),
            ),
            const SizedBox(height: 8),
            Text(c.tr('A notification cannot be taken back after it is sent.'), style: t.textTheme.bodySmall),
            const SizedBox(height: 14),
            FilledButton.icon(
              key: const Key('notify-confirm'),
              onPressed: () => Navigator.pop(c, true),
              icon: const Icon(Icons.send_rounded, size: 20),
              label: Text(c.tr('Send now')),
            ),
            const SizedBox(height: 4),
            TextButton(onPressed: () => Navigator.pop(c, false), child: Text(c.tr('Go back and change'))),
          ]),
        ),
      ),
    );
    return r ?? false;
  }

  Future<void> _send() async {
    if (_audience == null) {
      // Send points at step 1 instead of guessing.
      showToast(context, context.tr('First choose who gets it'), error: true);
      final target = _whoKey.currentContext;
      if (target != null) Scrollable.ensureVisible(target, alignment: 0.1, duration: Motion.reduced(context) ? Duration.zero : Motion.fast);
      return;
    }
    if (_audience == _Audience.classGroup && _class == null) {
      showToast(context, context.tr('Choose the class'), error: true);
      return;
    }
    if (_audience == _Audience.person && _person == null) {
      showToast(context, context.tr('Choose a person'), error: true);
      return;
    }
    if (!(_form.currentState?.validate() ?? false)) {
      // Bring the field that needs attention into view.
      final target = (_title.text.trim().length < 2 ? _titleKey : _bodyKey).currentContext;
      if (target != null) Scrollable.ensureVisible(target, alignment: 0.2, duration: Motion.reduced(context) ? Duration.zero : Motion.fast);
      return;
    }
    final who = _audienceText()!;
    FocusScope.of(context).unfocus();
    // One person: no extra question. A group: one last look first.
    if (_audience != _Audience.person && !await _confirmSend(who)) return;
    if (!mounted) return;
    final req = buildNotifyRequest(
      sender: _role,
      title: _title.text,
      message: _body.text,
      urgent: _urgent,
      audience: _audience!.name,
      classSection: _class,
      classWho: _who,
      personId: _person == null ? null : jId(_person),
      personIsStudent: _personIsStudent,
      includeParents: _includeParents,
    );
    setState(() => _busy = true);
    int? count;
    final ok = await guard(context, () async {
      count = await ref.read(actionsProvider).sendNotification(req);
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    final again = await showSuccessSheet(
      context,
      title: count == null ? context.tr('Notification sent') : context.tr('Notification sent to {n} people', {'n': count}),
      message: who,
      nextLabel: widget.person == null ? context.tr('Send another') : null,
      nextIcon: Icons.campaign_rounded,
      area: Area.coral,
    );
    if (!mounted) return;
    if (again) {
      setState(() {
        _title.clear();
        _body.clear();
        _urgent = false;
      });
    } else {
      Navigator.of(context).pop(true);
    }
  }

  Widget _stepTitle(int n, String text) {
    final t = Theme.of(context);
    return Padding(
      padding: EdgeInsets.only(top: n == 1 ? 4 : 24, bottom: 10),
      child: Row(children: [
        TextBadge('$n', area: Area.coral, size: 28, solid: true),
        const SizedBox(width: 10),
        Expanded(child: Semantics(header: true, child: Text(text, style: t.textTheme.titleMedium))),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final options = <(_Audience, String, IconData, Area)>[
      if (!_teacher) (_Audience.everyone, 'Whole school', Icons.apartment_rounded, Area.pine),
      if (!_teacher) (_Audience.teachers, 'All teachers', Icons.co_present_rounded, Area.indigo),
      if (!_teacher) (_Audience.students, 'All students', Icons.school_rounded, Area.sky),
      if (!_teacher) (_Audience.parents, 'All parents', Icons.family_restroom_rounded, Area.teal),
      (_Audience.classGroup, 'One class', Icons.groups_2_rounded, Area.violet),
      (_Audience.person, 'One person', Icons.person_rounded, Area.slate),
    ];
    final who = _audienceText();
    final fixedPerson = widget.person != null;
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Send notification'))),
      bottomNavigationBar: StickyBar(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Row(children: [
              Icon(who == null ? Icons.touch_app_rounded : Icons.groups_rounded, size: 18, color: context.area(Area.coral).text),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  who == null
                      ? context.tr(_audience == null
                          ? 'First choose who gets it'
                          : _audience == _Audience.person
                              ? 'Choose a person'
                              : 'Choose the class')
                      : context.tr('Goes to: {who}', {'who': who}),
                  key: const Key('notify-who'),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurface, fontWeight: FontWeight.w600),
                ),
              ),
            ]),
          ),
          BusyButton(key: const Key('notify-send'), label: context.tr('Send notification'), icon: Icons.send_rounded, busy: _busy, onPressed: _send),
        ]),
      ),
      body: Form(
        key: _form,
        // Not a lazy list: every field must exist so the form can check it even when it is scrolled away.
        child: SingleChildScrollView(
          padding: kPagePadding,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          KeyedSubtree(key: _whoKey, child: _stepTitle(1, context.tr('Who gets it?'))),
          if (!fixedPerson)
            LayoutBuilder(builder: (context, c) {
              final w = (c.maxWidth - 10) / 2;
              return Wrap(spacing: 10, runSpacing: 10, children: [
                for (final o in options)
                  SizedBox(
                    width: w,
                    child: _AudienceCard(
                      key: Key('aud-${o.$1.name}'),
                      label: context.tr(o.$2),
                      icon: o.$3,
                      area: o.$4,
                      selected: _audience == o.$1,
                      onTap: () => setState(() => _audience = o.$1),
                    ),
                  ),
              ]);
            }),
          if (_audience == _Audience.classGroup) ...[
            const SizedBox(height: 16),
            Text(context.tr('Which class?'), style: t.textTheme.labelLarge),
            const SizedBox(height: 8),
            if (_classes.isEmpty)
              Text(context.tr('No classes have been created yet'), style: t.textTheme.bodySmall)
            else if (_classes.length <= kChipChoiceLimit)
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final c in _classes)
                  ChoiceChip(
                    key: Key('notify-class-${c.key}'),
                    showCheckmark: false,
                    label: Text(c.sectionId.isEmpty && !_teacher ? '${context.cls(c.className)} (${context.tr('all sections')})' : context.cls(c.label)),
                    selected: _class?.key == c.key,
                    onSelected: (_) => setState(() => _class = c),
                  ),
              ])
            else
              AppCard(
                key: const Key('notify-class'),
                padding: EdgeInsets.zero,
                onTap: _pickClass,
                child: ListRow(
                  area: Area.violet,
                  icon: Icons.groups_2_rounded,
                  title: _class == null ? context.tr('Choose the class') : _className,
                  trailing: const Icon(Icons.search_rounded),
                ),
              ),
            const SizedBox(height: 14),
            Text(context.tr('Who in this class?'), style: t.textTheme.labelLarge),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final w in const [('BOTH', 'Students and parents'), ('STUDENTS', 'Students'), ('PARENTS', 'Parents')])
                ChoiceChip(
                  key: Key('notify-who-${w.$1}'),
                  showCheckmark: false,
                  label: Text(context.tr(w.$2)),
                  selected: _who == w.$1,
                  onSelected: (_) => setState(() => _who = w.$1),
                ),
            ]),
          ],
          if (_audience == _Audience.person) ...[
            if (!fixedPerson) const SizedBox(height: 16),
            AppCard(
              key: const Key('notify-person'),
              padding: EdgeInsets.zero,
              onTap: fixedPerson ? null : _pickPerson,
              child: _person == null
                  ? ListRow(area: Area.slate, icon: Icons.person_search_rounded, title: context.tr('Choose a person'), trailing: const Icon(Icons.search_rounded))
                  : PersonRow(
                      name: jName(_person, jStr(_person, ['name'])),
                      subtitle: context.tr(UserRole.fromApi(jAt(_person, 'role')).label),
                      uniqueId: jStr(_person, ['uniqueId', 'user.uniqueId']),
                      avatar: Avatar(name: jName(_person, jStr(_person, ['name'])), url: jStr(_person, ['avatar', 'user.avatar']), radius: 20),
                      trailing: fixedPerson ? const SizedBox.shrink() : TextButton(onPressed: _pickPerson, child: Text(context.tr('Change'))),
                    ),
            ),
            if (_teacher && _personIsStudent)
              PlainSwitch(
                title: context.tr('Also send to the parents'),
                value: _includeParents,
                onChanged: (v) => setState(() => _includeParents = v),
              ),
          ],
          _stepTitle(2, context.tr('What do you want to say?')),
          KeyedSubtree(key: _titleKey, child: TypedDirection(controller: _title, builder: (context, typed) => TextFormField(textDirection: typed, 
            key: const Key('notify-title'),
            controller: _title,
            textCapitalization: TextCapitalization.sentences,
            textInputAction: TextInputAction.next,
            maxLength: 200,
            decoration: InputDecoration(labelText: context.tr('Title'), hintText: context.tr('e.g. School closed tomorrow'), counterText: ''),
            validator: (v) => (v ?? '').trim().length < 2 ? context.tr('Please enter: {field}', {'field': context.tr('Title')}) : null,
          ))),
          const SizedBox(height: 14),
          KeyedSubtree(key: _bodyKey, child: TypedDirection(controller: _body, builder: (context, typed) => TextFormField(textDirection: typed, 
            key: const Key('notify-body'),
            controller: _body,
            minLines: 4,
            maxLines: 10,
            maxLength: 2000,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(labelText: context.tr('Message'), alignLabelWithHint: true),
            validator: (v) => (v ?? '').trim().isEmpty ? context.tr('Please enter: {field}', {'field': context.tr('Message')}) : null,
          ))),
          const SizedBox(height: 4),
          AppCard(
            padding: const EdgeInsetsDirectional.fromSTEB(14, 2, 8, 2),
            child: PlainSwitch(
              switchKey: const Key('notify-urgent'),
              title: context.tr('Mark as urgent'),
              subtitle: context.tr('Shown in red on top. Use it only for things that cannot wait.'),
              value: _urgent,
              onChanged: (v) => setState(() => _urgent = v),
            ),
          ),
        ])),
      ),
    );
  }
}

/// One big choice of "who gets it": area icon and label; the chosen one has
/// the area colour as border and a tick.
class _AudienceCard extends StatelessWidget {
  const _AudienceCard({super.key, required this.label, required this.icon, required this.area, required this.selected, required this.onTap});
  final String label;
  final IconData icon;
  final Area area;
  final bool selected;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(area);
    return Semantics(
      button: true,
      selected: selected,
      child: PressScale(
        child: Material(
          color: selected ? Color.alphaBlend(tone.soft, AppTheme.cardColor(s)) : AppTheme.cardColor(s),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppTheme.tileRadius + 2),
            side: BorderSide(color: selected ? tone.solid : s.outlineVariant, width: selected ? 2 : 1),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 60),
              child: Padding(
                padding: const EdgeInsetsDirectional.fromSTEB(10, 8, 8, 8),
                child: Row(children: [
                  selected ? AreaIcon(area, icon, size: 38) : AreaIcon.soft(area, icon, size: 38),
                  const SizedBox(width: 10),
                  Expanded(child: Text(label, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall)),
                  if (selected) Icon(Icons.check_circle_rounded, size: 20, color: tone.solid),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
