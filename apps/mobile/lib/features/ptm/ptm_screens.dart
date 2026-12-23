/// Parent-teacher meetings (Phase 2, free): teachers publish times and see
/// their agenda; parents book a time per child with that child's teachers;
/// principal / administration create a school-wide PTM day and follow the
/// bookings.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import '../live/live_class_screens.dart';

Tone bookingTone(String s) => switch (s) {
      'BOOKED' => Tone.info,
      'COMPLETED' => Tone.good,
      'NO_SHOW' => Tone.bad,
      'CANCELLED' => Tone.warn,
      _ => Tone.neutral,
    };

String _modeLabel(BuildContext context, String mode) => context.tr(mode == 'ONLINE' ? 'Online (video)' : 'At school');

/// One booking, from the point of view of [viewer] (TEACHER, PARENT or STAFF).
class BookingCard extends ConsumerWidget {
  const BookingCard({super.key, required this.b, required this.viewer, required this.onChanged, this.onReschedule});
  final Json b;
  final String viewer;
  final VoidCallback onChanged;
  final VoidCallback? onReschedule;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context);
    final id = jId(b);
    final status = jStr(b, ['status']);
    final start = jDate(b, ['startAt']);
    final started = start != null && !start.isAfter(DateTime.now());
    final actions = ref.read(actionsProvider);
    final title = viewer == 'PARENT'
        ? context.tr('With {name}', {'name': jStr(b, ['teacherName'])})
        : context.tr('About {name}', {'name': jStr(b, ['studentName'])});
    final sub = viewer == 'PARENT'
        ? context.tr('About {name}', {'name': jStr(b, ['studentName'])})
        : [
            context.tr('Parent: {name}', {'name': jStr(b, ['parentName'])}),
            if (jStr(b, ['studentClass']).isNotEmpty) jStr(b, ['studentClass']),
            if (viewer == 'STAFF') jStr(b, ['teacherName']),
          ].join(' · ');
    final location = jStr(b, ['location']);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text(title, style: t.textTheme.titleSmall)),
            StatusChip(status == 'NO_SHOW' ? 'Did not come' : status, tone: bookingTone(status)),
          ]),
          Text(sub, style: t.textTheme.bodySmall),
          const SizedBox(height: 4),
          Text(
            '${fmtDate(start, context.lang)} · ${fmtTime(start)} · ${_modeLabel(context, jStr(b, ['mode']))}${location.isEmpty ? '' : ' · $location'}',
            style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.primary),
          ),
          if (viewer != 'PARENT' && jStr(b, ['parentPhone']).isNotEmpty) Text(jStr(b, ['parentPhone']), textDirection: TextDirection.ltr, style: t.textTheme.bodySmall),
          if (jStr(b, ['agenda']).isNotEmpty) ...[
            const SizedBox(height: 4),
            Text('${context.tr('Topic')}: ${jStr(b, ['agenda'])}'),
          ],
          if (jStr(b, ['teacherNotes']).isNotEmpty) ...[
            const SizedBox(height: 6),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(color: t.colorScheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(10)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.tr("Teacher's notes"), style: t.textTheme.labelMedium),
                Text(jStr(b, ['teacherNotes'])),
              ]),
            ),
          ],
          if (viewer == 'PARENT' && status == 'BOOKED')
            Text(
              jBool(b, ['canChange'])
                  ? context.tr('You can change or cancel until {time}', {'time': fmtDateTime(jDate(b, ['changeDeadline']), context.lang)})
                  : context.tr('Too close to the meeting to change it online. Please contact the school.'),
              style: t.textTheme.bodySmall?.copyWith(color: jBool(b, ['canChange']) ? null : AppTheme.warning),
            ),
          Wrap(spacing: 8, children: [
            if (jBool(b, ['canJoin']) && viewer != 'STAFF')
              FilledButton.icon(
                style: compactButton,
                onPressed: () => openMeeting(context, ref, () => actions.joinPtm(id)),
                icon: const Icon(Icons.videocam_rounded),
                label: Text(context.tr('Join video meeting')),
              ),
            if (viewer == 'PARENT' && status == 'BOOKED' && jBool(b, ['canChange']) && onReschedule != null)
              TextButton(onPressed: onReschedule, child: Text(context.tr('Change time'))),
            if (status == 'BOOKED' && ((viewer == 'PARENT' && jBool(b, ['canChange'])) || (viewer == 'TEACHER' && !started)))
              TextButton(
                onPressed: () async {
                  if (!await confirm(context, context.tr('Cancel meeting'), message: context.tr('Cancel this meeting? The other side will be told.'), danger: true)) {
                    return;
                  }
                  if (context.mounted && await guard(context, () => actions.cancelPtmBooking(id), success: context.tr('Meeting cancelled'))) onChanged();
                },
                child: Text(context.tr('Cancel meeting'), style: const TextStyle(color: AppTheme.danger)),
              ),
            if (viewer == 'TEACHER' && started && status != 'CANCELLED')
              TextButton.icon(
                onPressed: () async {
                  if (await push<bool>(context, PtmNotesScreen(booking: b)) == true) onChanged();
                },
                icon: const Icon(Icons.edit_note_rounded),
                label: Text(context.tr("Teacher's notes")),
              ),
          ]),
        ]),
      ),
    );
  }
}

// ── Teacher ──────────────────────────────────────────────────────────────

class TeacherPtmScreen extends ConsumerStatefulWidget {
  const TeacherPtmScreen({super.key});
  @override
  ConsumerState<TeacherPtmScreen> createState() => _TeacherPtmScreenState();
}

class _TeacherPtmScreenState extends ConsumerState<TeacherPtmScreen> {
  final _agenda = GlobalKey<PagedListState>();
  final _slots = GlobalKey<PagedListState>();
  final _past = GlobalKey<PagedListState>();

  void _reload() {
    _agenda.currentState?.reload();
    _slots.currentState?.reload();
    _past.currentState?.reload();
  }

  Future<void> _publish() async {
    final ok = await push<bool>(context, const PublishSlotsScreen());
    if (ok == true) _reload();
  }

  @override
  Widget build(BuildContext context) {
    Widget bookings(String when, GlobalKey<PagedListState> key) => PagedList(
          key: key,
          path: ApiConstants.ptmBookings,
          query: {'when': when},
          pageSize: 50,
          emptyMessage: context.tr('No meetings booked'),
          emptyIcon: Icons.handshake_outlined,
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
          itemBuilder: (context, b, reload) => BookingCard(b: b, viewer: 'TEACHER', onChanged: _reload),
        );
    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AppBar(
          title: Text(context.tr('Parent meetings')),
          bottom: TabBar(isScrollable: true, tabs: [
            Tab(text: context.tr('My meetings')),
            Tab(text: context.tr('My available times')),
            Tab(text: context.tr('Past')),
          ]),
        ),
        floatingActionButton: FloatingActionButton.extended(
          onPressed: _publish,
          icon: const Icon(Icons.add_rounded),
          label: Text(context.tr('Add available times')),
        ),
        body: TabBarView(children: [
          bookings('upcoming', _agenda),
          PagedList(
            key: _slots,
            path: ApiConstants.ptmSlots,
            pageSize: 200,
            emptyMessage: context.tr('No times published yet'),
            emptyIcon: Icons.event_available_outlined,
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
            itemBuilder: (context, s, reload) {
              final start = jDate(s, ['startAt']);
              final booked = jBool(s, ['booked']);
              final open = jStr(s, ['status']) == 'OPEN';
              return ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(jStr(s, ['mode']) == 'ONLINE' ? Icons.videocam_outlined : Icons.meeting_room_outlined),
                title: Text('${fmtDate(start, context.lang)} · ${fmtTime(start)}'),
                subtitle: Text(booked ? jStr(s, ['booking.studentName']) : context.tr(open ? 'Free' : 'Cancelled')),
                trailing: open && !booked && start != null && start.isAfter(DateTime.now())
                    ? IconButton(
                        tooltip: context.tr('Remove'),
                        icon: const Icon(Icons.delete_outline_rounded),
                        onPressed: () async {
                          if (await guard(context, () => ref.read(actionsProvider).cancelPtmSlot(jId(s)), success: context.tr('Saved'))) reload();
                        },
                      )
                    : (booked ? const StatusChip('BOOKED', tone: Tone.info) : null),
              );
            },
          ),
          bookings('past', _past),
        ]),
      ),
    );
  }
}

class PublishSlotsScreen extends ConsumerWidget {
  const PublishSlotsScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('Add available times'),
        submitLabel: 'Add available times',
        intro: context.tr('Parents of your students can book these times.'),
        fields: [
          FieldSpec('eventId', 'Part of PTM day',
              type: FieldType.choice,
              required: false,
              optionsPath: ApiConstants.ptmEvents,
              optionsQuery: const {'when': 'upcoming'},
              translateOptions: false,
              optionMapper: (r) => Choice(jId(r), '${jStr(r, ['title'])} · ${jStr(r, ['date'])}', extra: r)),
          const FieldSpec('date', 'Date', type: FieldType.date),
          const FieldSpec('startTime', 'First meeting at (HH:mm)', initial: '14:00', hint: 'e.g. 14:00'),
          const FieldSpec('durationMinutes', 'Minutes each', type: FieldType.number, initial: 15),
          const FieldSpec('count', 'How many meetings', type: FieldType.number, initial: 4),
          const FieldSpec('mode', 'Where', type: FieldType.choice, initial: 'IN_PERSON', options: [
            Choice('IN_PERSON', 'At school'),
            Choice('ONLINE', 'Online (video)'),
          ]),
          const FieldSpec('location', 'Place', required: false),
        ],
        onSubmit: (v, picked) async {
          final date = v['date'] is DateTime ? fmtApiDate(v['date'] as DateTime) : '${v['date']}';
          final ev = picked['eventId']?.extra;
          await ref.read(actionsProvider).publishPtmSlots({
            if (v['eventId'] != null) 'eventId': v['eventId'],
            'date': ev != null ? jStr(ev, ['date']) : date,
            'startTime': '${v['startTime']}'.trim(),
            'durationMinutes': (v['durationMinutes'] as num).toInt(),
            'count': (v['count'] as num).toInt(),
            'mode': v['mode'],
            if ((v['location'] ?? '').toString().trim().isNotEmpty) 'location': v['location'],
          });
        },
        successMessage: context.tr('Saved'),
      );
}

class PtmNotesScreen extends ConsumerStatefulWidget {
  const PtmNotesScreen({super.key, required this.booking});
  final Json booking;
  @override
  ConsumerState<PtmNotesScreen> createState() => _PtmNotesScreenState();
}

class _PtmNotesScreenState extends ConsumerState<PtmNotesScreen> {
  late final _notes = TextEditingController(text: jStr(widget.booking, ['teacherNotes']));
  late String _status = jStr(widget.booking, ['status']) == 'NO_SHOW' ? 'NO_SHOW' : 'COMPLETED';
  late bool _share = jBool(widget.booking, ['notesVisibleToParent']);
  bool _busy = false;

  @override
  void dispose() {
    _notes.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    final ok = await guard(
      context,
      () => ref.read(actionsProvider).recordPtmOutcome(jId(widget.booking), status: _status, notes: _notes.text, share: _share),
      success: context.tr('Saved'),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(context.tr('About {name}', {'name': jStr(widget.booking, ['studentName'])}))),
        body: ListView(padding: kPagePadding, children: [
          Wrap(spacing: 8, children: [
            ChoiceChip(label: Text(context.tr('Met')), selected: _status == 'COMPLETED', onSelected: (_) => setState(() => _status = 'COMPLETED')),
            ChoiceChip(label: Text(context.tr('Did not come')), selected: _status == 'NO_SHOW', onSelected: (_) => setState(() => _status = 'NO_SHOW')),
          ]),
          const SizedBox(height: 14),
          TextField(
            controller: _notes,
            minLines: 4,
            maxLines: 10,
            decoration: InputDecoration(labelText: context.tr("Teacher's notes"), hintText: context.tr('What was discussed, next steps…')),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _share,
            onChanged: (v) => setState(() => _share = v),
            title: Text(context.tr('Let the parent see these notes')),
          ),
          const SizedBox(height: 12),
          BusyButton(label: context.tr('Save'), busy: _busy, onPressed: _save, icon: Icons.check_rounded),
        ]),
      );
}

// ── Parent ───────────────────────────────────────────────────────────────

class ParentPtmScreen extends ConsumerStatefulWidget {
  const ParentPtmScreen({super.key, required this.studentId, this.childName = ''});
  final String studentId;
  final String childName;
  @override
  ConsumerState<ParentPtmScreen> createState() => _ParentPtmScreenState();
}

class _ParentPtmScreenState extends ConsumerState<ParentPtmScreen> {
  final _teachers = GlobalKey<ResourceViewState>();
  final _mine = GlobalKey<PagedListState>();

  void _reload() {
    _teachers.currentState?.reload();
    _mine.currentState?.reload();
  }

  Future<void> _pick(String teacherId, String teacherName, {Json? booking}) async {
    final ok = await push<bool>(
        context, SlotPickerScreen(studentId: widget.studentId, teacherId: teacherId, teacherName: teacherName, booking: booking));
    if (ok == true) _reload();
  }

  @override
  Widget build(BuildContext context) {
    final title = context.tr('Parent meetings');
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: Text(widget.childName.isEmpty ? title : '$title · ${widget.childName}'),
          bottom: TabBar(tabs: [Tab(text: context.tr('Book a meeting')), Tab(text: context.tr('My bookings'))]),
        ),
        body: TabBarView(children: [
          ResourceView(
            key: _teachers,
            path: ApiConstants.ptmTeachers,
            query: {'studentId': widget.studentId},
            builder: (context, d, _) {
              final rows = d.list();
              if (rows.isEmpty) {
                return ListView(children: [
                  const SizedBox(height: 80),
                  EmptyState(message: context.tr('No teachers found for this child yet'), icon: Icons.person_search_outlined),
                ]);
              }
              return ListView(padding: kPagePadding, children: [
                for (final tr in rows) _teacherCard(context, tr),
              ]);
            },
          ),
          PagedList(
            key: _mine,
            path: ApiConstants.ptmBookings,
            query: {'studentId': widget.studentId, 'when': 'all'},
            pageSize: 50,
            emptyMessage: context.tr('No meetings booked'),
            emptyIcon: Icons.handshake_outlined,
            itemBuilder: (context, b, reload) => BookingCard(
              b: b,
              viewer: 'PARENT',
              onChanged: _reload,
              onReschedule: () => _pick(jStr(b, ['teacherId']), jStr(b, ['teacherName']), booking: b),
            ),
          ),
        ]),
      ),
    );
  }

  Widget _teacherCard(BuildContext context, Json tr) {
    final t = Theme.of(context);
    final subjects = [
      if (jBool(tr, ['isClassTeacher'])) context.tr('Class teacher'),
      for (final s in jList(tr['subjects'])) jStr(s, ['name']),
    ].join(' · ');
    final active = asJson(tr['activeBooking']);
    final open = jInt(tr, ['openSlots']);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        child: Row(children: [
          Avatar(name: jStr(tr, ['name'])),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(jStr(tr, ['name']), style: t.textTheme.titleSmall),
              if (subjects.isNotEmpty) Text(subjects, style: t.textTheme.bodySmall),
              const SizedBox(height: 2),
              Text(
                active.isNotEmpty
                    ? context.tr('Booked: {time}', {'time': '${fmtDate(jDate(active, ['startAt']), context.lang)} ${fmtTime(jDate(active, ['startAt']))}'})
                    : open > 0
                        ? context.tr('{n} free times', {'n': open})
                        : context.tr('No free times right now'),
                style: t.textTheme.bodySmall?.copyWith(color: active.isNotEmpty ? t.colorScheme.primary : null),
              ),
            ]),
          ),
          if (active.isEmpty)
            FilledButton(
              style: compactButton,
              onPressed: open > 0 ? () => _pick(jStr(tr, ['teacherId']), jStr(tr, ['name'])) : null,
              child: Text(context.tr('Book')),
            ),
        ]),
      ),
    );
  }
}

/// Parent: free times of one teacher → pick → (topic) → book, or move an existing booking.
class SlotPickerScreen extends ConsumerStatefulWidget {
  const SlotPickerScreen({super.key, required this.studentId, required this.teacherId, required this.teacherName, this.booking});
  final String studentId;
  final String teacherId;
  final String teacherName;
  final Json? booking;
  @override
  ConsumerState<SlotPickerScreen> createState() => _SlotPickerScreenState();
}

class _SlotPickerScreenState extends ConsumerState<SlotPickerScreen> {
  String? _picked;
  final _agenda = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _agenda.dispose();
    super.dispose();
  }

  Future<void> _book() async {
    final slot = _picked;
    if (slot == null) return;
    setState(() => _busy = true);
    final a = ref.read(actionsProvider);
    final b = widget.booking;
    final ok = await guard(
      context,
      () => b == null ? a.bookPtm(slotId: slot, studentId: widget.studentId, agenda: _agenda.text) : a.reschedulePtm(jId(b), slot),
      success: context.tr(b == null ? 'Meeting booked. The teacher has been told.' : 'Meeting moved'),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('With {name}', {'name': widget.teacherName}))),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: BusyButton(
            label: context.tr(widget.booking == null ? 'Book this time' : 'Change time'),
            busy: _busy,
            onPressed: _picked == null ? null : _book,
            icon: Icons.event_available_rounded,
          ),
        ),
      ),
      body: ResourceView(
        path: ApiConstants.ptmSlots,
        query: {'studentId': widget.studentId, 'teacherId': widget.teacherId, 'limit': 200},
        builder: (context, d, _) {
          final slots = d.list();
          if (slots.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 80),
              EmptyState(message: context.tr('No free times right now'), icon: Icons.event_busy_outlined),
            ]);
          }
          final days = <String, List<Json>>{};
          for (final s in slots) {
            final k = fmtDate(jDate(s, ['startAt']), context.lang);
            (days[k] ??= []).add(s);
          }
          return ListView(padding: kPagePadding, children: [
            for (final e in days.entries) ...[
              SectionTitle(e.key),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final s in e.value)
                  ChoiceChip(
                    selected: _picked == jId(s),
                    onSelected: (_) => setState(() => _picked = jId(s)),
                    avatar: Icon(jStr(s, ['mode']) == 'ONLINE' ? Icons.videocam_outlined : Icons.meeting_room_outlined, size: 18),
                    label: Text(fmtTime(jDate(s, ['startAt']))),
                  ),
              ]),
              const SizedBox(height: 12),
            ],
            if (widget.booking == null)
              TextField(
                controller: _agenda,
                minLines: 2,
                maxLines: 4,
                decoration: InputDecoration(labelText: context.tr('What would you like to discuss? (optional)')),
              ),
          ]);
        },
      ),
    );
  }
}

// ── Principal / administration ──────────────────────────────────────────

class StaffPtmScreen extends ConsumerStatefulWidget {
  const StaffPtmScreen({super.key});
  @override
  ConsumerState<StaffPtmScreen> createState() => _StaffPtmScreenState();
}

class _StaffPtmScreenState extends ConsumerState<StaffPtmScreen> {
  final _list = GlobalKey<PagedListState>();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Parent-teacher meetings'))),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          if (await push<bool>(context, const CreatePtmDayScreen()) == true) _list.currentState?.reload();
        },
        icon: const Icon(Icons.add_rounded),
        label: Text(context.tr('Create PTM day')),
      ),
      body: PagedList(
        key: _list,
        path: ApiConstants.ptmEvents,
        query: const {'when': 'all'},
        emptyMessage: context.tr('No PTM days planned'),
        emptyIcon: Icons.event_note_outlined,
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
        itemBuilder: (context, ev, reload) {
          final t = Theme.of(context);
          final cancelled = jStr(ev, ['status']) == 'CANCELLED';
          final start = jDate(ev, ['startsAt']);
          return Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: AppCard(
              onTap: () => push(context, PtmReportScreen(eventId: jId(ev), title: jStr(ev, ['title']))),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(child: Text(jStr(ev, ['title']), textDirection: textDirectionOf(jStr(ev, ['title'])), style: t.textTheme.titleSmall)),
                  StatusChip(cancelled ? 'CANCELLED' : 'ACTIVE'),
                ]),
                Text(start == null ? jStr(ev, ['date']) : '${fmtDate(start, context.lang)} · ${fmtTime(start)} – ${fmtTime(jDate(ev, ['endsAt']))}',
                    style: t.textTheme.bodySmall),
                Text(context.tr('{booked} of {slots} booked', {'booked': jInt(ev, ['booked']), 'slots': jInt(ev, ['slots'])}), style: t.textTheme.bodySmall),
                if (!cancelled)
                  Align(
                    alignment: AlignmentDirectional.centerEnd,
                    child: TextButton(
                      onPressed: () async {
                        if (!await confirm(context, context.tr('Cancel PTM day'),
                            message: context.tr('Cancel this PTM day? All bookings are cancelled and parents are told.'), danger: true)) {
                          return;
                        }
                        if (context.mounted && await guard(context, () => ref.read(actionsProvider).cancelPtmEvent(jId(ev)), success: context.tr('Saved'))) {
                          reload();
                        }
                      },
                      child: Text(context.tr('Cancel PTM day'), style: const TextStyle(color: AppTheme.danger)),
                    ),
                  ),
              ]),
            ),
          );
        },
      ),
    );
  }
}

class CreatePtmDayScreen extends ConsumerWidget {
  const CreatePtmDayScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('Create PTM day'),
        submitLabel: 'Create PTM day',
        intro: context.tr('Slots are made for every teacher. Parents and teachers are told.'),
        fields: const [
          FieldSpec('title', 'Title', minLength: 2, hint: 'e.g. First term PTM'),
          FieldSpec('date', 'Date', type: FieldType.date),
          FieldSpec('startTime', 'From (HH:mm)', initial: '09:00'),
          FieldSpec('endTime', 'To (HH:mm)', initial: '12:00'),
          FieldSpec('slotMinutes', 'Minutes per meeting', type: FieldType.number, initial: 10),
          FieldSpec('cancelCutoffHours', 'Parents can cancel until (hours before)', type: FieldType.number, initial: 6),
          FieldSpec('mode', 'Where', type: FieldType.choice, initial: 'IN_PERSON', options: [
            Choice('IN_PERSON', 'At school'),
            Choice('ONLINE', 'Online (video)'),
          ]),
          FieldSpec('location', 'Place', required: false),
          FieldSpec('description', 'Note for parents', type: FieldType.multiline, required: false),
        ],
        onSubmit: (v, _) async {
          await ref.read(actionsProvider).createPtmEvent({
            'title': '${v['title']}'.trim(),
            'date': v['date'] is DateTime ? fmtApiDate(v['date'] as DateTime) : '${v['date']}',
            'startTime': '${v['startTime']}'.trim(),
            'endTime': '${v['endTime']}'.trim(),
            'slotMinutes': (v['slotMinutes'] as num).toInt(),
            'cancelCutoffHours': (v['cancelCutoffHours'] as num).toInt(),
            'mode': v['mode'],
            if ((v['location'] ?? '').toString().trim().isNotEmpty) 'location': v['location'],
            if ((v['description'] ?? '').toString().trim().isNotEmpty) 'description': v['description'],
          });
        },
        successMessage: context.tr('PTM day created. Parents and teachers have been told.'),
      );
}

class PtmReportScreen extends StatelessWidget {
  const PtmReportScreen({super.key, required this.eventId, required this.title});
  final String eventId;
  final String title;
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(title)),
        body: ResourceView(
          path: ApiConstants.ptmEventReport(eventId),
          builder: (context, d, reload) {
            final totals = asJson(d.map['totals']);
            final teachers = jList(d.map['teachers']);
            final bookings = jList(d.map['bookings']).where((b) => jStr(b, ['status']) != 'CANCELLED').toList();
            return ListView(padding: kPagePadding, children: [
              TileGrid(minTileWidth: 140, aspect: 1.6, children: [
                StatTile(label: context.tr('Free'), value: '${jInt(totals, ['slots'])}', icon: Icons.event_available_outlined, color: AppTheme.info),
                StatTile(
                    label: context.tr('Booked'),
                    value: '${jInt(totals, ['booked']) + jInt(totals, ['completed']) + jInt(totals, ['noShow'])}',
                    icon: Icons.handshake_outlined,
                    color: AppTheme.seed),
                StatTile(label: context.tr('Met'), value: '${jInt(totals, ['completed'])}', icon: Icons.check_circle_outline, color: AppTheme.success),
                StatTile(label: context.tr('Slots used'), value: fmtPercent(jNum(totals, ['utilisationPercent'])), icon: Icons.pie_chart_outline, color: AppTheme.warning),
              ]),
              const SizedBox(height: 12),
              SectionTitle(context.tr('Teachers')),
              for (final tr in teachers)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(jStr(tr, ['name'])),
                  trailing: Text('${jInt(tr, ['booked']) + jInt(tr, ['completed']) + jInt(tr, ['noShow'])} / ${jInt(tr, ['slots'])}'),
                ),
              if (bookings.isNotEmpty) ...[
                const SizedBox(height: 12),
                SectionTitle(context.tr('Bookings report')),
                for (final b in bookings) BookingCard(b: b, viewer: 'STAFF', onChanged: reload),
              ],
            ]);
          },
        ),
      );
}
