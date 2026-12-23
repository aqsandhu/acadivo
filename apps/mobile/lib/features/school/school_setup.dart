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
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../../services/app_actions.dart';
import '../common/app_image.dart';
import '../common/attachments.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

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

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Classes & sections'))),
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
              const SizedBox(height: 80),
              EmptyState(message: context.tr('No classes have been created yet'), icon: Icons.class_outlined),
            ]);
          }
          return ListView.separated(
            padding: kPagePadding.copyWith(bottom: 96),
            itemCount: rows.length,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              final c = rows[i];
              final sections = jList(c['sections']);
              return AppCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(jStr(c, ['name']), style: t.textTheme.titleMedium),
                        Text(
                          [
                            context.tr('{n} students', {'n': jInt(c, ['studentCount', '_count.students'])}),
                            if (jStr(c, ['academicYear']).isNotEmpty) ltr(jStr(c, ['academicYear'])),
                            if (jStr(c, ['roomNumber']).isNotEmpty) '${context.tr('Room')} ${jStr(c, ['roomNumber'])}',
                          ].join(' · '),
                          style: t.textTheme.bodySmall,
                        ),
                      ]),
                    ),
                    PopupMenuButton<String>(
                      tooltip: context.tr('More'),
                      onSelected: (v) => switch (v) {
                        'section' => _open(SectionFormScreen(classId: jId(c), className: jStr(c, ['name']))),
                        'edit' => _open(ClassFormScreen(existing: c)),
                        _ => _delete(context, ref, '${ApiConstants.adminClasses}/${jId(c)}', jStr(c, ['name']), reload),
                      },
                      itemBuilder: (_) => [
                        PopupMenuItem(value: 'section', child: Text(context.tr('Add section'))),
                        PopupMenuItem(value: 'edit', child: Text(context.tr('Edit'))),
                        PopupMenuItem(value: 'delete', child: Text(context.tr('Delete'))),
                      ],
                    ),
                  ]),
                  if (sections.isEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Text(context.tr('No sections yet'), style: t.textTheme.bodySmall),
                    ),
                  for (final s in sections)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      dense: true,
                      leading: CircleAvatar(
                        radius: 16,
                        backgroundColor: t.colorScheme.primaryContainer,
                        child: Text(jStr(s, ['name']), style: TextStyle(color: t.colorScheme.onPrimaryContainer, fontWeight: FontWeight.w700)),
                      ),
                      title: Text('${context.tr('Section')} ${jStr(s, ['name'])} · ${context.tr('{n} students', {'n': jInt(s, ['studentCount'])})}'),
                      subtitle: Text(
                        '${context.tr('Class teacher')}: ${jStr(s, ['classTeacher.fullName'], jName(s['classTeacher'], context.tr('Not set')))}',
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: PopupMenuButton<String>(
                        tooltip: context.tr('More'),
                        onSelected: (v) => v == 'teacher'
                            ? _open(ClassTeacherScreen(section: s, label: '${jStr(c, ['name'])} - ${jStr(s, ['name'])}'))
                            : _delete(context, ref, '/school-admin/sections/${jId(s)}', '${jStr(c, ['name'])} - ${jStr(s, ['name'])}', reload),
                        itemBuilder: (_) => [
                          PopupMenuItem(value: 'teacher', child: Text(context.tr('Set class teacher'))),
                          PopupMenuItem(value: 'delete', child: Text(context.tr('Delete'))),
                        ],
                      ),
                    ),
                ]),
              );
            },
          );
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
        FieldSpec('academicYear', 'Academic year', initial: c == null ? currentAcademicYear() : jStr(c, ['academicYear'])),
        if (c == null) const FieldSpec('sections', 'Sections (e.g. A, B)', required: false, initial: 'A'),
        FieldSpec('roomNumber', 'Room', required: false, initial: c == null ? null : jStr(c, ['roomNumber'])),
        FieldSpec('capacity', 'Capacity', type: FieldType.number, required: false, initial: c == null ? null : jAt(c, 'capacity')),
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

Choice _teacherChoice(Json s) => Choice(jStr(s, ['id', 'userId', 'teacher.userId']), '${jName(s)} · ${jStr(s, ['uniqueId'])}');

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

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return DefaultTabController(
      length: 2,
      child: Builder(builder: (context) {
        final tabs = DefaultTabController.of(context);
        return Scaffold(
          appBar: AppBar(
            title: Text(context.tr('Subjects')),
            bottom: TabBar(tabs: [Tab(text: context.tr('Subjects')), Tab(text: context.tr('Who teaches what'))]),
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
            ResourceView(
              key: _subjects,
              path: ApiConstants.adminSubjects,
              builder: (context, d, reload) {
                final rows = d.list(const ['subjects']);
                if (rows.isEmpty) {
                  return ListView(children: [
                    const SizedBox(height: 80),
                    EmptyState(message: context.tr('No subjects yet'), icon: Icons.menu_book_outlined),
                  ]);
                }
                return ListView.separated(
                  padding: kPagePadding.copyWith(bottom: 96),
                  itemCount: rows.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, i) {
                    final s = rows[i];
                    return AppCard(
                      child: Row(children: [
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(jStr(s, ['name']), style: t.textTheme.titleSmall),
                            Text(ltr(jStr(s, ['code'])), style: t.textTheme.bodySmall),
                          ]),
                        ),
                        IconButton(
                          tooltip: context.tr('Edit'),
                          icon: const Icon(Icons.edit_outlined),
                          onPressed: () => _open(SubjectFormScreen(existing: s), _subjects),
                        ),
                        IconButton(
                          tooltip: context.tr('Delete'),
                          icon: const Icon(Icons.delete_outline_rounded),
                          onPressed: () => _delete(context, ref, '${ApiConstants.adminSubjects}/${jId(s)}', jStr(s, ['name']), reload),
                        ),
                      ]),
                    );
                  },
                );
              },
            ),
            ResourceView(
              key: _assignments,
              path: ApiConstants.adminAssignments,
              builder: (context, d, reload) {
                final rows = d.list(const ['assignments']);
                if (rows.isEmpty) {
                  return ListView(children: [
                    const SizedBox(height: 80),
                    EmptyState(message: context.tr('No teacher has been given a subject yet'), icon: Icons.co_present_outlined),
                  ]);
                }
                return ListView.separated(
                  padding: kPagePadding.copyWith(bottom: 96),
                  itemCount: rows.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, i) {
                    final a = rows[i];
                    final where = '${jStr(a, ['class.name'])} - ${jStr(a, ['section.name'])}';
                    return AppCard(
                      child: Row(children: [
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text('${jStr(a, ['subject.name'])} · $where', style: t.textTheme.titleSmall),
                            Text('${jName(a['teacher'] is Map ? (a['teacher'] as Map)['user'] : null)} · ${jStr(a, ['teacher.user.uniqueId'])}',
                                style: t.textTheme.bodySmall),
                          ]),
                        ),
                        IconButton(
                          tooltip: context.tr('Remove'),
                          icon: const Icon(Icons.link_off_rounded),
                          onPressed: () => _delete(context, ref, '${ApiConstants.adminAssignments}/${jId(a)}', '${jStr(a, ['subject.name'])} · $where', reload),
                        ),
                      ]),
                    );
                  },
                );
              },
            ),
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
    if (!(_form.currentState?.validate() ?? false)) return;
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

  Widget _field(_Setting s) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextFormField(
          key: Key('setting-${s.key}'),
          controller: _text[s.key],
          textDirection: TextDirection.ltr,
          keyboardType: s.number ? TextInputType.number : TextInputType.datetime,
          inputFormatters: s.number ? [FilteringTextInputFormatter.digitsOnly] : null,
          decoration: InputDecoration(labelText: context.tr(s.label), helperText: s.hint == null ? null : context.tr(s.hint!), helperMaxLines: 2),
          validator: (v) => _check(s, v),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('School settings'))),
      body: _loading
          ? const SkeletonList()
          : _error != null
              ? ErrorState(error: _error!, onRetry: _load)
              : Form(
                  key: _form,
                  child: ListView(padding: kPagePadding, children: [
                    const SchoolProfileCard(),
                    Text(context.tr('Timings, alerts and fee reminders for the whole school.'), style: t.textTheme.bodySmall),
                    SectionTitle(context.tr('Timings & academics')),
                    for (final s in _academic) _field(s),
                    Text(context.tr('School days'), style: t.textTheme.labelLarge),
                    const SizedBox(height: 6),
                    Wrap(spacing: 8, runSpacing: 6, children: [
                      for (final d in _days)
                        FilterChip(
                          label: Text(context.tr(_dayNames[d]!)),
                          selected: _schoolDays.contains(d),
                          onSelected: (on) => setState(() => on ? _schoolDays.add(d) : _schoolDays.remove(d)),
                        ),
                    ]),
                    SectionTitle(context.tr('Fees')),
                    for (final s in _fees) _field(s),
                    const SizedBox(height: 8),
                    BusyButton(key: const Key('settings-save'), label: context.tr('Save changes'), icon: Icons.check_rounded, busy: _saving, onPressed: _save),
                    const SizedBox(height: 24),
                  ]),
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
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: AppCard(
        key: const Key('school-profile'),
        child: Form(
          key: _form,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Container(
                width: 64,
                height: 64,
                clipBehavior: Clip.antiAlias,
                decoration: BoxDecoration(color: t.colorScheme.primaryContainer, borderRadius: BorderRadius.circular(16)),
                child: _logo.isEmpty
                    ? Icon(Icons.school_rounded, size: 32, color: t.colorScheme.onPrimaryContainer)
                    : AppNetworkImage(url: absoluteUrl(_logo), fit: BoxFit.cover),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(jStr(p, ['name']), style: t.textTheme.titleMedium),
                  Text([ltr(jStr(p, ['code'])), jStr(p, ['city'])].where((e) => e.isNotEmpty).join(' · '), style: t.textTheme.bodySmall),
                ]),
              ),
            ]),
            const SizedBox(height: 8),
            Wrap(spacing: 8, children: [
              OutlinedButton.icon(
                key: const Key('school-logo-pick'),
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 40)),
                onPressed: _uploading ? null : _pickLogo,
                icon: _uploading
                    ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                    : const Icon(Icons.image_outlined, size: 18),
                label: Text(context.tr(_logo.isEmpty ? 'Upload logo' : 'Change logo')),
              ),
              if (_logo.isNotEmpty)
                TextButton(onPressed: () => setState(() => _logo = ''), child: Text(context.tr('Remove logo'))),
            ]),
            Text(context.tr('Printed on fee receipts, result cards and report PDFs.'), style: t.textTheme.bodySmall),
            const SizedBox(height: 12),
            for (final f in _fields)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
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
                  decoration: InputDecoration(labelText: context.tr(f.$2)),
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
            BusyButton(key: const Key('school-profile-save'), label: context.tr('Save school profile'), icon: Icons.check_rounded, busy: _busy, onPressed: _save),
          ]),
        ),
      ),
    );
  }
}
