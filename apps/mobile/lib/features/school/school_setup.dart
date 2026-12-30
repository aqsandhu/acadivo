/// Principal + administration: how the school is set up — classes and sections,
/// subjects and who teaches them, and the school's settings (timings, fees,
/// school days). Same API and rules as the website's Classes / Subjects / Settings.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../../services/app_actions.dart';
import '../common/app_image.dart';
import '../common/attachments.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import 'admin_parts.dart';
import 'school_holidays.dart';

/// "2026-2027" for a year starting in [now]'s school year (April onwards = new year).
String currentAcademicYear([DateTime? now]) {
  final d = now ?? DateTime.now();
  final start = d.month >= 4 ? d.year : d.year - 1;
  return '$start-${start + 1}';
}

Future<void> _delete(BuildContext context, WidgetRef ref, String path, String what, Future<void> Function() reload) async {
  if (!await confirm(context, context.tr('Delete {name}?', {'name': what}),
      message: context.tr('This cannot be undone.'), yes: context.tr('Delete'), danger: true)) {
    return;
  }
  if (!context.mounted) return;
  final ok = await guard(context, () => ref.read(actionsProvider).api.delete(path), success: context.tr('Deleted'));
  if (ok) await reload();
}

// ── Classes & sections ────────────────────────────────────────────────────

class ClassesScreen extends ConsumerStatefulWidget {
  const ClassesScreen({super.key});
  @override
  ConsumerState<ClassesScreen> createState() => _ClassesScreenState();
}

class _ClassesScreenState extends ConsumerState<ClassesScreen> {
  final _view = GlobalKey<ResourceViewState>();

  Future<void> _open(Widget page) async {
    if (await push<bool>(context, page) == true) await _view.currentState?.reload();
  }

  Widget _menu(List<(String, String, bool)> items, ValueChanged<String> onSelected) => PopupMenuButton<String>(
        tooltip: context.tr('More'),
        icon: const Icon(Icons.more_vert_rounded),
        onSelected: onSelected,
        itemBuilder: (_) => [
          for (final (value, label, danger) in items)
            PopupMenuItem(
              value: value,
              child: Text(context.tr(label), style: danger ? TextStyle(color: Tone.bad.color(Theme.of(context).colorScheme)) : null),
            ),
        ],
      );

  Widget _classCard(Json c, Future<void> Function() reload) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final sections = jList(c['sections']);
    final name = jStr(c, ['name']);
    final grade = jStr(c, ['grade']);
    return AppCard(
      padding: EdgeInsets.zero,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 4, 10),
          child: Row(children: [
            TextBadge(grade.isEmpty ? name.characters.first : grade, area: Area.pine, size: 46, solid: true),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(displayClass(name, context.lang), style: t.textTheme.titleMedium),
                Text(
                  context.dot([
                    context.tr('{n} students', {'n': jInt(c, ['studentCount', '_count.students'])}),
                    if (jStr(c, ['roomNumber']).isNotEmpty) '${context.tr('Room')} ${jStr(c, ['roomNumber'])}',
                    if (jStr(c, ['academicYear']).isNotEmpty) ltr(jStr(c, ['academicYear'])),
                  ]),
                  style: t.textTheme.bodySmall,
                ),
              ]),
            ),
            _menu(const [('edit', 'Edit', false), ('delete', 'Delete', true)], (v) {
              v == 'edit' ? _open(ClassFormScreen(existing: c)) : _delete(context, ref, '${ApiConstants.adminClasses}/${jId(c)}', name, reload);
            }),
          ]),
        ),
        for (final sec in sections) ...[
          Divider(height: 1, indent: 14, endIndent: 14, color: s.outlineVariant),
          Builder(builder: (context) {
            final label = '$name - ${jStr(sec, ['name'])}';
            final teacher = jStr(sec, ['classTeacher.fullName'], jName(sec['classTeacher']));
            void setTeacher() => _open(ClassTeacherScreen(section: sec, label: label));
            return InkWell(
              onTap: setTeacher,
              child: Padding(
                padding: const EdgeInsetsDirectional.fromSTEB(18, 8, 4, 8),
                child: Row(children: [
                  TextBadge(jStr(sec, ['name']), area: Area.pine, size: 38),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${context.tr('Section')} ${jStr(sec, ['name'])} · ${context.tr('{n} students', {'n': jInt(sec, ['studentCount'])})}',
                          style: t.textTheme.titleSmall),
                      const SizedBox(height: 2),
                      if (teacher.isEmpty)
                        StatusChip(context.tr('No class teacher yet'), tone: Tone.warn, icon: Icons.person_add_alt_1_rounded)
                      else
                        IconWords(Icons.co_present_rounded, '${context.tr('Class teacher')}: $teacher'),
                    ]),
                  ),
                  _menu(const [('teacher', 'Set class teacher', false), ('delete', 'Delete', true)], (v) {
                    v == 'teacher' ? setTeacher() : _delete(context, ref, '/school-admin/sections/${jId(sec)}', label, reload);
                  }),
                ]),
              ),
            );
          }),
        ],
        Divider(height: 1, indent: 14, endIndent: 14, color: s.outlineVariant),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: Padding(
            padding: const EdgeInsetsDirectional.only(start: 6),
            child: TextButton.icon(
              key: Key('add-section-${jId(c)}'),
              onPressed: () => _open(SectionFormScreen(classId: jId(c), className: name)),
              icon: const Icon(Icons.add_rounded, size: 20),
              label: Text(context.tr(sections.isEmpty ? 'Add the first section' : 'Add section')),
            ),
          ),
        ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Classes & sections'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('add-class'),
        onPressed: () => _open(const ClassFormScreen()),
        icon: const Icon(Icons.add_rounded),
        label: Text(context.tr('Add class')),
      ),
      body: ResourceView(
        key: _view,
        path: ApiConstants.adminClasses,
        builder: (context, d, reload) {
          final rows = d.list(const ['classes']);
          if (rows.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 40),
              FriendlyEmpty(
                area: Area.pine,
                title: context.tr('No classes have been created yet'),
                message: context.tr('Start with one class and its sections. Students and teachers are added to them afterwards.'),
                actionLabel: context.tr('Add class'),
                onAction: () => _open(const ClassFormScreen()),
              ),
            ]);
          }
          final sections = rows.fold<int>(0, (n, c) => n + jList(c['sections']).length);
          final students = rows.fold<int>(0, (n, c) => n + jInt(c, ['studentCount', '_count.students']));
          final noTeacher = [
            for (final c in rows)
              for (final sec in jList(c['sections']))
                if (jStr(sec, ['classTeacher.fullName'], jName(sec['classTeacher'])).isEmpty) 1
          ].length;
          return ListView(padding: kPagePadding.copyWith(bottom: 96), children: [
            ScreenBanner(
              key: const Key('classes-banner'),
              area: Area.pine,
              icon: Icons.class_rounded,
              headline: context.tr('Your school at a glance'),
              detail: context.tr('Tap a section to set its class teacher.'),
              facts: [
                (value: fmtCount(rows.length), label: context.tr('Classes')),
                (value: fmtCount(sections), label: context.tr('Sections')),
                (value: fmtCount(students), label: context.tr('Students')),
              ],
              warning: noTeacher > 0 ? context.tr('{n} without a class teacher', {'n': noTeacher}) : null,
            ),
            const SizedBox(height: 12),
            for (final c in rows) Padding(padding: const EdgeInsets.only(bottom: 12), child: _classCard(c, reload)),
          ]);
        },
      ),
    );
  }
}

class ClassFormScreen extends ConsumerWidget {
  const ClassFormScreen({super.key, this.existing});
  final Json? existing;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = existing;
    return FormPage(
      title: context.tr(c == null ? 'Add class' : 'Edit class'),
      successMessage: context.tr('Saved'),
      fields: [
        FieldSpec('name', 'Class name (e.g. Class 6)', initial: c == null ? null : jStr(c, ['name'])),
        FieldSpec('grade', 'Level (e.g. 6)', initial: c == null ? null : jStr(c, ['grade'])),
        FieldSpec('academicYear', 'Academic year', advanced: true, initial: c == null ? currentAcademicYear() : jStr(c, ['academicYear'])),
        if (c == null) const FieldSpec('sections', 'Sections (e.g. A, B)', required: false, initial: 'A', help: 'Separate sections with a comma.'),
        FieldSpec('roomNumber', 'Room', required: false, advanced: true, initial: c == null ? null : jStr(c, ['roomNumber'])),
        FieldSpec('capacity', 'Capacity', type: FieldType.number, required: false, advanced: true, initial: c == null ? null : jAt(c, 'capacity')),
      ],
      onSubmit: (v, _) async {
        final body = Map<String, dynamic>.of(v);
        if (body['capacity'] is num) body['capacity'] = (body['capacity'] as num).toInt();
        final api = ref.read(actionsProvider).api;
        if (c == null) {
          body['sections'] = '${v['sections'] ?? ''}'.split(',').map((s) => s.trim()).where((s) => s.isNotEmpty).toList();
          await api.post(ApiConstants.adminClasses, body: body);
        } else {
          await api.patch('${ApiConstants.adminClasses}/${jId(c)}', body: body);
        }
      },
    );
  }
}

class SectionFormScreen extends ConsumerWidget {
  const SectionFormScreen({super.key, required this.classId, required this.className});
  final String classId;
  final String className;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return FormPage(
      title: context.tr('Add section'),
      intro: className,
      successMessage: context.tr('Saved'),
      fields: const [
        FieldSpec('name', 'Section name (e.g. B)'),
        FieldSpec('roomNumber', 'Room', required: false),
        FieldSpec('capacity', 'Capacity', type: FieldType.number, required: false),
      ],
      onSubmit: (v, _) async {
        final body = Map<String, dynamic>.of(v);
        if (body['capacity'] is num) body['capacity'] = (body['capacity'] as num).toInt();
        await ref.read(actionsProvider).api.post('${ApiConstants.adminClasses}/$classId/sections', body: body);
      },
    );
  }
}

class ClassTeacherScreen extends ConsumerWidget {
  const ClassTeacherScreen({super.key, required this.section, required this.label});
  final Json section;
  final String label;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return FormPage(
      title: context.tr('Set class teacher'),
      intro: label,
      successMessage: context.tr('Saved'),
      fields: [
        FieldSpec(
          'teacherId',
          'Class teacher',
          type: FieldType.choice,
          initial: jStr(section, ['classTeacher.id', 'classTeacherId']).isEmpty ? null : jStr(section, ['classTeacher.id', 'classTeacherId']),
          optionsPath: ApiConstants.adminTeachers,
          optionsQuery: const {'limit': 100},
          optionsHints: const ['teachers'],
          translateOptions: false,
          optionMapper: _teacherChoice,
        ),
      ],
      onSubmit: (v, _) async {
        await ref.read(actionsProvider).api.put('/school-admin/sections/${jId(section)}/class-teacher', body: {'teacherId': v['teacherId']});
      },
    );
  }
}

Choice _teacherChoice(Json s) => Choice(jStr(s, ['id', 'userId', 'teacher.userId']), nameWithId(s));

// ── Subjects & teachers ───────────────────────────────────────────────────

class SubjectsScreen extends ConsumerStatefulWidget {
  const SubjectsScreen({super.key});
  @override
  ConsumerState<SubjectsScreen> createState() => _SubjectsScreenState();
}

class _SubjectsScreenState extends ConsumerState<SubjectsScreen> {
  final _subjects = GlobalKey<ResourceViewState>();
  final _assignments = GlobalKey<ResourceViewState>();

  Future<void> _open(Widget page, GlobalKey<ResourceViewState> view) async {
    if (await push<bool>(context, page) == true) await view.currentState?.reload();
  }

  Widget _subjects_(BuildContext context, List<Json> rows, Future<void> Function() reload) {
    if (rows.isEmpty) {
      return ListView(children: [
        const SizedBox(height: 40),
        FriendlyEmpty(
          area: Area.sky,
          title: context.tr('No subjects yet'),
          message: context.tr('Add the subjects your school teaches, for example English, Mathematics, Urdu.'),
          actionLabel: context.tr('Add subject'),
          onAction: () => _open(const SubjectFormScreen(), _subjects),
        ),
      ]);
    }
    return ListView(padding: kPagePadding.copyWith(bottom: 96), children: [
      ScreenBanner(
        key: const Key('subjects-banner'),
        area: Area.sky,
        icon: Icons.menu_book_rounded,
        headline: rows.length == 1 ? context.tr('1 subject is taught here') : context.tr('{n} subjects are taught here', {'n': fmtCount(rows.length)}),
        detail: context.tr('Tap a subject to change its name.'),
      ),
      const SizedBox(height: 12),
      RowGroup(children: [
        for (final s in rows)
          ListRow(
            leading: TextBadge(jStr(s, ['code'], jStr(s, ['name']).characters.first), area: Area.sky),
            title: displaySubject(jStr(s, ['name']), context.lang),
            onTap: () => _open(SubjectFormScreen(existing: s), _subjects),
            trailing: PopupMenuButton<String>(
              tooltip: context.tr('More'),
              icon: const Icon(Icons.more_vert_rounded),
              onSelected: (v) => v == 'edit'
                  ? _open(SubjectFormScreen(existing: s), _subjects)
                  : _delete(context, ref, '${ApiConstants.adminSubjects}/${jId(s)}', jStr(s, ['name']), reload),
              itemBuilder: (_) => [
                PopupMenuItem(value: 'edit', child: Text(context.tr('Edit'))),
                PopupMenuItem(value: 'delete', child: Text(context.tr('Delete'), style: TextStyle(color: Tone.bad.color(Theme.of(context).colorScheme)))),
              ],
            ),
          ),
      ]),
    ]);
  }

  Widget _assignments_(BuildContext context, List<Json> rows, Future<void> Function() reload) {
    if (rows.isEmpty) {
      return ListView(children: [
        const SizedBox(height: 40),
        FriendlyEmpty(
          area: Area.sky,
          title: context.tr('No teacher has been given a subject yet'),
          message: context.tr('Say who teaches which subject in which class. The teacher then sees that class in the app.'),
          actionLabel: context.tr('Assign a teacher'),
          onAction: () => _open(const AssignTeacherScreen(), _assignments),
        ),
      ]);
    }
    // One group per class section, in the order the server sent them.
    final groups = <String, List<Json>>{};
    for (final a in rows) {
      groups.putIfAbsent('${jStr(a, ['class.name'])} - ${jStr(a, ['section.name'])}', () => []).add(a);
    }
    return ListView(padding: kPagePadding.copyWith(bottom: 96, top: 0), children: [
      for (final g in groups.entries) ...[
        SectionTitle(context.cls(g.key), icon: Icons.class_rounded, area: Area.pine),
        RowGroup(children: [
          for (final a in g.value)
            ListRow(
              area: Area.sky,
              icon: Icons.auto_stories_rounded,
              title: context.subj(jStr(a, ['subject.name'])),
              subtitle: context.dot([jName(a['teacher'] is Map ? (a['teacher'] as Map)['user'] : null), idText(jStr(a, ['teacher.user.uniqueId']))]),
              trailing: IconButton(
                tooltip: context.tr('Remove'),
                icon: const Icon(Icons.link_off_rounded),
                onPressed: () => _delete(context, ref, '${ApiConstants.adminAssignments}/${jId(a)}', '${context.subj(jStr(a, ['subject.name']))} · ${context.cls(g.key)}', reload),
              ),
            ),
        ]),
      ],
    ]);
  }

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Builder(builder: (context) {
        final tabs = DefaultTabController.of(context);
        return Scaffold(
          appBar: AreaAppBar(
            title: Text(context.tr('Subjects')),
            bottom: PreferredSize(
              preferredSize: const Size.fromHeight(52),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
                child: TabBar(tabs: [Tab(height: 40, text: context.tr('Subjects')), Tab(height: 40, text: context.tr('Who teaches what'))]),
              ),
            ),
          ),
          floatingActionButton: AnimatedBuilder(
            animation: tabs,
            builder: (context, _) => FloatingActionButton.extended(
              key: const Key('subjects-fab'),
              onPressed: () => tabs.index == 0 ? _open(const SubjectFormScreen(), _subjects) : _open(const AssignTeacherScreen(), _assignments),
              icon: const Icon(Icons.add_rounded),
              label: Text(context.tr(tabs.index == 0 ? 'Add subject' : 'Assign a teacher')),
            ),
          ),
          body: TabBarView(children: [
            ResourceView(key: _subjects, path: ApiConstants.adminSubjects, builder: (context, d, reload) => _subjects_(context, d.list(const ['subjects']), reload)),
            ResourceView(
                key: _assignments, path: ApiConstants.adminAssignments, builder: (context, d, reload) => _assignments_(context, d.list(const ['assignments']), reload)),
          ]),
        );
      }),
    );
  }
}

class SubjectFormScreen extends ConsumerWidget {
  const SubjectFormScreen({super.key, this.existing});
  final Json? existing;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = existing;
    return FormPage(
      title: context.tr(s == null ? 'Add subject' : 'Edit subject'),
      successMessage: context.tr('Saved'),
      fields: [
        FieldSpec('name', 'Subject name', initial: s == null ? null : jStr(s, ['name'])),
        FieldSpec('code', 'Short code (e.g. ENG)', initial: s == null ? null : jStr(s, ['code'])),
      ],
      onSubmit: (v, _) async {
        final api = ref.read(actionsProvider).api;
        if (s == null) {
          await api.post(ApiConstants.adminSubjects, body: v);
        } else {
          await api.patch('${ApiConstants.adminSubjects}/${jId(s)}', body: v);
        }
      },
    );
  }
}

class AssignTeacherScreen extends ConsumerWidget {
  const AssignTeacherScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return FormPage(
      title: context.tr('Assign a teacher'),
      intro: context.tr('The teacher then sees this class in the app: attendance, homework, marks and questions.'),
      submitLabel: 'Assign',
      successMessage: context.tr('Saved'),
      fields: [
        FieldSpec(
          'teacherId',
          'Teacher',
          type: FieldType.choice,
          optionsPath: ApiConstants.adminTeachers,
          optionsQuery: const {'limit': 100},
          optionsHints: const ['teachers'],
          translateOptions: false,
          optionMapper: _teacherChoice,
        ),
        FieldSpec(
          'subjectId',
          'Subject',
          type: FieldType.choice,
          optionsPath: ApiConstants.adminSubjects,
          optionsHints: const ['subjects'],
          translateOptions: false,
          optionMapper: (s) => Choice(jId(s), jStr(s, ['name'])),
        ),
        FieldSpec(
          'section',
          'Class & section',
          type: FieldType.choice,
          optionsPath: ApiConstants.adminClasses,
          optionsHints: const ['classes'],
          translateOptions: false,
          optionsBuilder: (rows) => [
            for (final cs in flattenClassTree(rows).where((c) => c.sectionId.isNotEmpty)) Choice('${cs.classId}|${cs.sectionId}', cs.label),
          ],
        ),
      ],
      onSubmit: (v, _) async {
        final parts = '${v['section']}'.split('|');
        await ref.read(actionsProvider).api.post(ApiConstants.adminAssignments, body: {
          'teacherId': v['teacherId'],
          'subjectId': v['subjectId'],
          'classId': parts.first,
          'sectionId': parts.last,
        });
      },
    );
  }
}

// ── School settings ───────────────────────────────────────────────────────

class _Setting {
  const _Setting(this.key, this.label, this.def, {this.number = true, this.min, this.max, this.hint});
  final String key;
  final String label;
  final String def;
  final bool number;
  final int? min;
  final int? max;
  final String? hint;
}

const _academic = [
  _Setting('academic_year', 'Current academic year', '', number: false),
  _Setting('school_start_time', 'School starts', '08:00', number: false),
  _Setting('school_end_time', 'School ends', '13:30', number: false),
  _Setting('late_after_minutes', "Mark 'late' after (minutes)", '10', min: 0, max: 120),
  _Setting('absent_alert_days', 'Alert parents after this many days absent in a row', '3', min: 1, max: 30),
  _Setting('passing_percentage', 'Passing percentage', '33', min: 0, max: 100, hint: 'Used when a grading scheme does not set its own.'),
];
const _fees = [
  _Setting('fee_due_day', 'Fee due day of the month', '10', min: 1, max: 28),
  _Setting('late_fee_per_day', 'Late fee per day (Rs)', '0', min: 0),
  _Setting('fee_reminder_days_before', 'Fee reminder (days before due date)', '3', min: 0, max: 30),
];
const _days = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const _dayNames = {
  'MON': 'Monday',
  'TUE': 'Tuesday',
  'WED': 'Wednesday',
  'THU': 'Thursday',
  'FRI': 'Friday',
  'SAT': 'Saturday',
  'SUN': 'Sunday',
};

class SchoolSettingsScreen extends ConsumerStatefulWidget {
  const SchoolSettingsScreen({super.key});
  @override
  ConsumerState<SchoolSettingsScreen> createState() => _SchoolSettingsScreenState();
}

class _SchoolSettingsScreenState extends ConsumerState<SchoolSettingsScreen> {
  final _form = GlobalKey<FormState>();
  final _text = <String, TextEditingController>{};
  final _extra = <String, String>{};
  final _fieldKeys = {for (final s in [..._academic, ..._fees]) s.key: GlobalKey()};
  Set<String> _schoolDays = {'MON', 'TUE', 'WED', 'THU', 'FRI'};
  bool _loading = true;
  bool _saving = false;
  Object? _error;

  @override
  void initState() {
    super.initState();
    for (final s in [..._academic, ..._fees]) {
      _text[s.key] = TextEditingController(text: s.key == 'academic_year' ? currentAcademicYear() : s.def);
    }
    _load();
  }

  @override
  void dispose() {
    for (final c in _text.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.adminSettings);
      final m = d.map;
      if (!mounted) return;
      setState(() {
        m.forEach((k, raw) {
          final v = raw is Map ? '${raw['value'] ?? ''}' : '${raw ?? ''}';
          if (k == 'school_days') {
            _schoolDays = v.split(',').map((e) => e.trim().toUpperCase()).where(_days.contains).toSet();
          } else if (_text.containsKey(k)) {
            _text[k]!.text = v;
          } else {
            _extra[k] = v;
          }
        });
        _loading = false;
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e;
          _loading = false;
        });
      }
    }
  }

  String? _check(_Setting s, String? v) {
    final x = (v ?? '').trim();
    if (s.key == 'academic_year') return RegExp(r'^\d{4}-\d{2,4}$').hasMatch(x) ? null : context.tr('Use e.g. 2026-2027');
    if (!s.number) return RegExp(r'^\d{1,2}:\d{2}$').hasMatch(x) ? null : context.tr('Use a time like 08:00');
    final n = int.tryParse(x);
    if (n == null) return context.tr('Enter a number');
    if ((s.min != null && n < s.min!) || (s.max != null && n > s.max!)) {
      return context.tr('Between {min} and {max}', {'min': s.min ?? 0, 'max': s.max ?? '∞'});
    }
    return null;
  }

  Future<void> _save() async {
    if (!(_form.currentState?.validate() ?? false)) {
      final bad = [..._academic, ..._fees].where((s) => _check(s, _text[s.key]!.text) != null).firstOrNull;
      final target = bad == null ? null : _fieldKeys[bad.key]?.currentContext;
      if (target != null) Scrollable.ensureVisible(target, alignment: 0.2, duration: Motion.reduced(context) ? Duration.zero : Motion.fast);
      return;
    }
    if (_schoolDays.isEmpty) {
      showToast(context, context.tr('Pick at least one school day'), error: true);
      return;
    }
    setState(() => _saving = true);
    final settings = <String, String>{
      ..._extra,
      for (final e in _text.entries) e.key: e.value.text.trim(),
      'school_days': _days.where(_schoolDays.contains).join(','),
    };
    await guard(context, () => ref.read(actionsProvider).api.put(ApiConstants.adminSettings, body: {'settings': settings}),
        success: context.tr('Settings saved'));
    if (mounted) setState(() => _saving = false);
  }

  Future<void> _pickTime(_Setting s) async {
    final p = _text[s.key]!.text.split(':');
    final now = TimeOfDay(hour: int.tryParse(p.first) ?? 8, minute: p.length > 1 ? int.tryParse(p[1]) ?? 0 : 0);
    final t = await showTimePicker(context: context, initialTime: now);
    if (t != null && mounted) {
      setState(() => _text[s.key]!.text = '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}');
    }
  }

  Widget _field(_Setting s, {String? unit}) {
    final time = !s.number && s.key != 'academic_year';
    return Padding(
      key: _fieldKeys[s.key],
      padding: const EdgeInsets.only(bottom: 12),
      child: TextFormField(
        key: Key('setting-${s.key}'),
        controller: _text[s.key],
        textDirection: TextDirection.ltr,
        textAlign: appStart(context),
        keyboardType: s.number ? TextInputType.number : TextInputType.datetime,
        inputFormatters: s.number ? [FilteringTextInputFormatter.digitsOnly] : null,
        decoration: InputDecoration(
          labelText: context.tr(s.label),
          helperText: s.hint == null ? null : context.tr(s.hint!),
          helperMaxLines: 2,
          errorMaxLines: 2,
          suffixText: unit,
          suffixIcon: time
              ? IconButton(tooltip: context.tr('Choose the time'), icon: const Icon(Icons.schedule_rounded), onPressed: () => _pickTime(s))
              : null,
        ),
        validator: (v) => _check(s, v),
      ),
    );
  }

  _Setting _a(String key) => [..._academic, ..._fees].firstWhere((s) => s.key == key);

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final ready = !_loading && _error == null;
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('School settings'))),
      bottomNavigationBar: ready
          ? StickyBar(
              child: BusyButton(key: const Key('settings-save'), label: context.tr('Save changes'), icon: Icons.check_rounded, busy: _saving, onPressed: _save),
            )
          : null,
      body: _loading
          ? const SkeletonList()
          : _error != null
              ? ErrorState(error: _error!, onRetry: _load)
              : Form(
                  key: _form,
                  // Not a lazy list: a field scrolled away must still be checked on Save.
                  child: SingleChildScrollView(
                      padding: kPagePadding,
                      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    const SchoolProfileCard(),
                    SettingsCard(
                      title: context.tr('School day'),
                      about: context.tr('The year, the hours and the days your school is open.'),
                      icon: Icons.wb_sunny_rounded,
                      area: Area.indigo,
                      children: [
                        _field(_a('academic_year')),
                        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Expanded(child: _field(_a('school_start_time'))),
                          const SizedBox(width: 10),
                          Expanded(child: _field(_a('school_end_time'))),
                        ]),
                        Text(context.tr('School days'), style: t.textTheme.labelLarge),
                        const SizedBox(height: 8),
                        Wrap(spacing: 8, runSpacing: 8, children: [
                          for (final d in _days)
                            FilterChip(
                              showCheckmark: false,
                              label: Text(context.tr(_dayNames[d]!)),
                              selected: _schoolDays.contains(d),
                              onSelected: (on) => setState(() => on ? _schoolDays.add(d) : _schoolDays.remove(d)),
                            ),
                        ]),
                        const SizedBox(height: 12),
                      ],
                    ),
                    const HolidaysCard(),
                    SettingsCard(
                      title: context.tr('Attendance'),
                      about: context.tr('When a student counts as late, and when parents get an alert.'),
                      icon: Icons.event_available_rounded,
                      area: Area.leaf,
                      children: [_field(_a('late_after_minutes')), _field(_a('absent_alert_days'))],
                    ),
                    SettingsCard(
                      title: context.tr('Results'),
                      icon: Icons.emoji_events_rounded,
                      area: Area.violet,
                      children: [_field(_a('passing_percentage'), unit: '%')],
                    ),
                    SettingsCard(
                      title: context.tr('Fees'),
                      about: context.tr('When fees are due and when families are reminded.'),
                      icon: Icons.account_balance_wallet_rounded,
                      area: Area.marigold,
                      children: [for (final s in _fees) _field(s)],
                    ),
                  ])),
                ),
    );
  }
}

// ── School profile (logo, address, contact) ──────────────────────────────

/// The school's name, logo, address and contact details: printed on fee receipts, result cards
/// and report PDFs. Hidden when the server has no profile endpoint yet.
class SchoolProfileCard extends ConsumerStatefulWidget {
  const SchoolProfileCard({super.key});
  @override
  ConsumerState<SchoolProfileCard> createState() => _SchoolProfileCardState();
}

class _SchoolProfileCardState extends ConsumerState<SchoolProfileCard> {
  static const _fields = [
    ('address', 'Address'),
    ('phone', 'Phone'),
    ('email', 'Email'),
    ('website', 'Website (optional)'),
    ('motto', 'Motto (optional)'),
  ];
  final _form = GlobalKey<FormState>();
  final _text = {for (final f in _fields) f.$1: TextEditingController()};
  Json? _profile;
  String _logo = '';
  bool _hidden = false;
  bool _busy = false;
  bool _uploading = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in _text.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.adminProfile);
      if (!mounted) return;
      setState(() => _fill(d.map));
    } on ApiException catch (e) {
      if (mounted && (e.statusCode == 404 || e.statusCode == 403)) setState(() => _hidden = true);
    } catch (_) {
      if (mounted) setState(() => _hidden = true);
    }
  }

  void _fill(Json p) {
    _profile = p;
    _logo = jStr(p, ['logo']);
    for (final f in _fields) {
      _text[f.$1]!.text = jStr(p, [f.$1]);
    }
  }

  Future<void> _pickLogo() async {
    final picked = await pickAttachment(context, imagesOnly: true);
    if (picked == null || !mounted) return;
    setState(() => _uploading = true);
    await guard(context, () async {
      final a = await uploadAttachment(ref.read(apiProvider), picked.path, picked.name, endpoint: '${ApiConstants.uploadImage}?purpose=logo');
      if (mounted) setState(() => _logo = jStr(a, ['url']));
    });
    if (mounted) setState(() => _uploading = false);
  }

  Future<void> _save() async {
    if (!(_form.currentState?.validate() ?? false)) return;
    setState(() => _busy = true);
    final body = <String, dynamic>{
      for (final f in _fields)
        if (_text[f.$1]!.text.trim().isNotEmpty || f.$1 == 'website' || f.$1 == 'motto') f.$1: _text[f.$1]!.text.trim(),
      'logo': _logo.isEmpty ? null : _logo,
    };
    await guard(context, () async {
      final r = await ref.read(actionsProvider).api.put(ApiConstants.adminProfile, body: body);
      if (mounted) setState(() => _fill(r.map));
    }, success: context.tr('School profile saved'));
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    if (_hidden) return const SizedBox.shrink();
    final p = _profile;
    if (p == null) return const SizedBox(height: 4);
    final t = Theme.of(context);
    final tone = context.area(Area.pine);
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: AppCard(
        key: const Key('school-profile'),
        child: Form(
          key: _form,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Container(
                width: 68,
                height: 68,
                clipBehavior: Clip.antiAlias,
                decoration: BoxDecoration(
                  color: _logo.isEmpty ? tone.solid : AppTheme.cardColor(t.colorScheme),
                  borderRadius: BorderRadius.circular(18),
                  border: _logo.isEmpty ? null : Border.all(color: t.colorScheme.outlineVariant),
                ),
                child: _logo.isEmpty ? Icon(Icons.school_rounded, size: 34, color: tone.on) : AppNetworkImage(url: absoluteUrl(_logo), fit: BoxFit.cover),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(jStr(p, ['name']), style: t.textTheme.titleMedium),
                  Text(context.dot([ltr(jStr(p, ['code'])), jStr(p, ['city'])]), style: t.textTheme.bodySmall),
                ]),
              ),
            ]),
            const SizedBox(height: 10),
            Wrap(spacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
              OutlinedButton.icon(
                key: const Key('school-logo-pick'),
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
                onPressed: _uploading ? null : _pickLogo,
                icon: _uploading
                    ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                    : const Icon(Icons.image_outlined, size: 18),
                label: Text(context.tr(_logo.isEmpty ? 'Upload logo' : 'Change logo')),
              ),
              if (_logo.isNotEmpty) TextButton(onPressed: () => setState(() => _logo = ''), child: Text(context.tr('Remove logo'))),
            ]),
            const SizedBox(height: 10),
            HintStrip(context.tr('Printed on fee receipts, result cards and report PDFs.'), icon: Icons.print_rounded, area: Area.pine),
            const SizedBox(height: 14),
            for (final f in _fields)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: TextFormField(
                  key: Key('school-${f.$1}'),
                  controller: _text[f.$1],
                  // Address and motto keep the direction of what is written (often English in the Urdu app).
                  textDirection: f.$1 == 'address' || f.$1 == 'motto' ? textDirectionOf(_text[f.$1]!.text) : TextDirection.ltr,
                  keyboardType: switch (f.$1) {
                    'phone' => TextInputType.phone,
                    'email' => TextInputType.emailAddress,
                    'website' => TextInputType.url,
                    _ => TextInputType.text,
                  },
                  maxLines: f.$1 == 'address' ? 2 : 1,
                  decoration: InputDecoration(labelText: context.tr(f.$2), errorMaxLines: 2),
                  validator: (v) {
                    final x = (v ?? '').trim();
                    if (f.$1 == 'address' && x.isNotEmpty && x.length < 3) return context.tr("Enter the school's address");
                    if (f.$1 == 'phone' && x.isNotEmpty && !RegExp(r'^[+\d][\d\s()-]{6,19}$').hasMatch(x)) {
                      return context.tr('Enter a valid phone number, e.g. 042-35761234 or 03001234567');
                    }
                    if (f.$1 == 'email' && x.isNotEmpty && !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(x)) {
                      return context.tr('Enter a valid email address');
                    }
                    return null;
                  },
                ),
              ),
            FilledButton.tonalIcon(
              key: const Key('school-profile-save'),
              onPressed: _busy ? null : _save,
              icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.check_rounded, size: 20),
              label: Text(context.tr('Save school profile')),
            ),
          ]),
        ),
      ),
    );
  }
}
