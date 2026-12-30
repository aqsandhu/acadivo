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
import '../attendance/class_life.dart';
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
            if (jStr(b, ['studentClass']).isNotEmpty) context.cls(jStr(b, ['studentClass'])),
            if (viewer == 'STAFF') jStr(b, ['teacherName']),
          ].dots(context.isUrdu);
    final location = jStr(b, ['location']);
    final s = t.colorScheme;
    final online = jStr(b, ['mode']) == 'ONLINE';
    final canChange = jBool(b, ['canChange']);
    final dimmed = status == 'CANCELLED';
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 8),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Opacity(opacity: dimmed ? 0.55 : 1, child: DateTile(start, size: 52)),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
                Text(sub, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
              ]),
            ),
            const SizedBox(width: 8),
            StatusChip(status == 'NO_SHOW' ? 'Did not come' : status, tone: bookingTone(status)),
          ]),
          const SizedBox(height: 10),
          Wrap(spacing: 14, runSpacing: 4, children: [
            IconWords(Icons.schedule_rounded, context.dayTimeWords(start), bold: true),
            IconWords(online ? Icons.videocam_rounded : Icons.meeting_room_rounded,
                '${_modeLabel(context, jStr(b, ['mode']))}${location.isEmpty ? '' : ' · $location'}'),
            if (viewer != 'PARENT' && jStr(b, ['parentPhone']).isNotEmpty) IconWords(Icons.call_rounded, ltrIsolate(jStr(b, ['parentPhone']))),
          ]),
          if (jStr(b, ['agenda']).isNotEmpty) ...[
            const SizedBox(height: 8),
            Text('${context.tr('Topic')}: ${bidiIsolate(jStr(b, ['agenda']))}'),
          ],
          if (jStr(b, ['teacherNotes']).isNotEmpty) ...[
            const SizedBox(height: 8),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: context.area(Area.indigo).soft, borderRadius: BorderRadius.circular(12)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.tr("Teacher's notes"), style: t.textTheme.labelMedium?.copyWith(color: context.area(Area.indigo).text)),
                const SizedBox(height: 2),
                Text(jStr(b, ['teacherNotes']), textDirection: textDirectionOf(jStr(b, ['teacherNotes'])), textAlign: appStart(context)),
              ]),
            ),
          ],
          if (viewer == 'PARENT' && status == 'BOOKED') ...[
            const SizedBox(height: 8),
            Text(
              canChange
                  ? context.tr('You can change or cancel until {time}', {'time': fmtDateTime(jDate(b, ['changeDeadline']), context.lang)})
                  : context.tr('Too close to the meeting to change it online. Please contact the school.'),
              style: t.textTheme.bodySmall?.copyWith(color: canChange ? null : Tone.warn.color(s)),
            ),
          ],
          if (jBool(b, ['canJoin']) && viewer != 'STAFF') ...[
            const SizedBox(height: 12),
            FilledButton.icon(
              style: FilledButton.styleFrom(minimumSize: const Size(double.infinity, 52)),
              onPressed: () => openMeeting(context, ref, () => actions.joinPtm(id)),
              icon: const Icon(Icons.videocam_rounded),
              label: Text(context.tr('Join video meeting')),
            ),
          ],
          Wrap(spacing: 8, children: [
            if (viewer == 'TEACHER' && started && status != 'CANCELLED')
              TextButton.icon(
                onPressed: () async {
                  if (await push<bool>(context, PtmNotesScreen(booking: b)) == true) onChanged();
                },
                icon: const Icon(Icons.edit_note_rounded),
                label: Text(context.tr("Teacher's notes")),
              ),
            if (viewer == 'PARENT' && status == 'BOOKED' && canChange && onReschedule != null)
              TextButton.icon(onPressed: onReschedule, icon: const Icon(Icons.edit_calendar_rounded, size: 20), label: Text(context.tr('Change time'))),
            if (status == 'BOOKED' && ((viewer == 'PARENT' && canChange) || (viewer == 'TEACHER' && !started)))
              TextButton(
                onPressed: () async {
                  if (!await confirm(context, context.tr('Cancel meeting'), message: context.tr('Cancel this meeting? The other side will be told.'), danger: true)) {
                    return;
                  }
                  if (context.mounted && await guard(context, () => actions.cancelPtmBooking(id), success: context.tr('Meeting cancelled'))) onChanged();
                },
                child: Text(context.tr('Cancel meeting'), style: TextStyle(color: Tone.bad.color(s))),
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
          emptyBuilder: (context) => FriendlyEmpty(
            area: Area.indigo,
            title: context.tr('No meetings booked'),
            message: context.tr(when == 'upcoming'
                ? 'Add the times when you are free. Parents book one, and the meeting appears here.'
                : 'Meetings that are over will appear here.'),
            actionLabel: when == 'upcoming' ? context.tr('Add available times') : null,
            onAction: when == 'upcoming' ? _publish : null,
          ),
          padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)),
          itemBuilder: (context, b, reload) => BookingCard(b: b, viewer: 'TEACHER', onChanged: _reload),
        );
    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AreaAppBar(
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
            emptyBuilder: (context) => FriendlyEmpty(
              area: Area.indigo,
              title: context.tr('No times published yet'),
              message: context.tr('Parents of your students can book these times.'),
              actionLabel: context.tr('Add available times'),
              onAction: _publish,
            ),
            padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)),
            groupHeader: (context, prev, s) {
              final d = jDate(s, ['startAt']);
              final p = prev == null ? null : jDate(prev, ['startAt']);
              if (d == null || (p != null && DateUtils.isSameDay(p, d))) return null;
              return DayDivider(context.fullDateWords(d));
            },
            itemBuilder: (context, s, reload) {
              final start = jDate(s, ['startAt']);
              final booked = jBool(s, ['booked']);
              final open = jStr(s, ['status']) == 'OPEN';
              final online = jStr(s, ['mode']) == 'ONLINE';
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: AppCard(
                  padding: EdgeInsets.zero,
                  child: ListRow(
                    area: Area.indigo,
                    icon: online ? Icons.videocam_rounded : Icons.meeting_room_rounded,
                    title: fmtTime(start),
                    subtitle: booked ? jStr(s, ['booking.studentName']) : context.tr(open ? 'Free' : 'Cancelled'),
                    trailing: open && !booked && start != null && start.isAfter(DateTime.now())
                        ? IconButton(
                            tooltip: context.tr('Remove'),
                            icon: const Icon(Icons.delete_outline_rounded),
                            onPressed: () async {
                              if (await guard(context, () => ref.read(actionsProvider).cancelPtmSlot(jId(s)), success: context.tr('Saved'))) reload();
                            },
                          )
                        : (booked ? const StatusChip('BOOKED', tone: Tone.info) : StatusChip(open ? 'Free' : 'CANCELLED', tone: open ? Tone.good : Tone.warn)),
                  ),
                ),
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
        appBar: AreaAppBar(title: Text(context.tr('About {name}', {'name': jStr(widget.booking, ['studentName'])}))),
        bottomNavigationBar: StickyBar(child: BusyButton(label: context.tr('Save'), busy: _busy, onPressed: _save, icon: Icons.check_rounded)),
        body: ListView(padding: kPagePadding, children: [
          FieldLabel(context.tr('How did it go?')),
          Wrap(spacing: 8, runSpacing: 8, children: [
            PickChip(
                label: context.tr('Met'),
                icon: Icons.handshake_rounded,
                area: Area.leaf,
                selected: _status == 'COMPLETED',
                onTap: () => setState(() => _status = 'COMPLETED')),
            PickChip(
                label: context.tr('Did not come'),
                icon: Icons.person_off_rounded,
                area: Area.coral,
                selected: _status == 'NO_SHOW',
                onTap: () => setState(() => _status = 'NO_SHOW')),
          ]),
          const SizedBox(height: 16),
          TypedDirection(
            controller: _notes,
            builder: (context, typed) => TextField(
              controller: _notes,
              textDirection: typed,
              minLines: 4,
              maxLines: 10,
              decoration: InputDecoration(labelText: context.tr("Teacher's notes"), hintText: context.tr('What was discussed, next steps…')),
            ),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _share,
            onChanged: (v) => setState(() => _share = v),
            title: Text(context.tr('Let the parent see these notes')),
          ),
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
    final title = context.tr('Meet the teacher');
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(context.dot([title, widget.childName])),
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
                  const SizedBox(height: 48),
                  FriendlyEmpty(area: Area.indigo, message: context.tr('No teachers found for this child yet')),
                ]);
              }
              // Teachers with a booking or a free time first; the ones with nothing to book are
              // folded into one line, so they do not fill the screen.
              bool useful(Json tr) => asJson(tr['activeBooking']).isNotEmpty || jInt(tr, ['openSlots']) > 0;
              final first = rows.where(useful).toList();
              final later = rows.where((tr) => !useful(tr)).toList();
              return ListView(padding: kPagePadding, children: [
                for (final tr in first) _teacherCard(context, tr),
                if (first.isEmpty) ...[
                  HintStrip(context.tr('No teacher has free times right now. You will be told when a meeting day is planned.'), area: Area.indigo),
                  const SizedBox(height: 12),
                  for (final tr in later) _teacherCard(context, tr),
                ] else if (later.isNotEmpty)
                  MoreOptions(
                    key: const Key('ptm-no-times'),
                    label: later.length == 1
                        ? context.tr('1 teacher has no free times right now')
                        : context.tr('{n} teachers have no free times right now', {'n': later.length}),
                    children: [for (final tr in later) _teacherCard(context, tr)],
                  ),
              ]);
            },
          ),
          PagedList(
            key: _mine,
            path: ApiConstants.ptmBookings,
            query: {'studentId': widget.studentId, 'when': 'all'},
            pageSize: 50,
            emptyBuilder: (context) => FriendlyEmpty(
              area: Area.indigo,
              title: context.tr('No meetings booked'),
              message: context.tr('Choose a teacher under "Book a meeting" and pick a time that suits you.'),
              actionLabel: context.tr('Book a meeting'),
              actionIcon: Icons.event_available_rounded,
              onAction: () => DefaultTabController.of(context).animateTo(0),
            ),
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
    ].dots(context.isUrdu);
    final active = asJson(tr['activeBooking']);
    final open = jInt(tr, ['openSlots']);
    final s = t.colorScheme;
    final canBook = active.isEmpty && open > 0;
    void book() => _pick(jStr(tr, ['teacherId']), jStr(tr, ['name']));
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        onTap: canBook ? book : null,
        padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 12, 12),
        child: Row(children: [
          Avatar(name: jStr(tr, ['name']), radius: 24),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(jStr(tr, ['name']), style: t.textTheme.titleSmall),
              if (subjects.isNotEmpty) Text(context.subj(subjects), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
              const SizedBox(height: 6),
              if (active.isNotEmpty)
                IconWords(Icons.event_available_rounded, context.tr('Booked: {time}', {'time': context.dayTimeWords(jDate(active, ['startAt']))}),
                    color: Tone.good.color(s), bold: true)
              else if (open > 0)
                IconWords(Icons.schedule_rounded, context.tr('{n} free times', {'n': open}), color: context.area(Area.indigo).text)
              else
                IconWords(Icons.event_busy_rounded, context.tr('No free times right now')),
            ]),
          ),
          if (canBook) ...[
            const SizedBox(width: 8),
            FilledButton(style: compactButton, onPressed: book, child: Text(context.tr('Book'))),
          ],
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
  DateTime? _pickedAt;
  bool _pickedOnline = false;
  final _agenda = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _agenda.dispose();
    super.dispose();
  }

  Future<void> _book() async {
    final slot = _picked;
    if (slot == null) {
      showToast(context, context.tr('Choose a time first'), error: true);
      return;
    }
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
      appBar: AreaAppBar(title: Text(context.tr('With {name}', {'name': widget.teacherName}))),
      bottomNavigationBar: StickyBar(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (_pickedAt != null) ...[
            IconWords(_pickedOnline ? Icons.videocam_rounded : Icons.meeting_room_rounded,
                '${context.dayTimeWords(_pickedAt)} · ${_modeLabel(context, _pickedOnline ? 'ONLINE' : 'IN_PERSON')}',
                bold: true),
            const SizedBox(height: 8),
          ],
          BusyButton(
            label: context.tr(widget.booking == null ? 'Book this time' : 'Change time'),
            busy: _busy,
            onPressed: _book,
            icon: Icons.event_available_rounded,
          ),
        ]),
      ),
      body: ResourceView(
        path: ApiConstants.ptmSlots,
        query: {'studentId': widget.studentId, 'teacherId': widget.teacherId, 'limit': 200},
        builder: (context, d, _) {
          final slots = d.list();
          if (slots.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 48),
              FriendlyEmpty(
                area: Area.indigo,
                title: context.tr('No free times right now'),
                message: context.tr('When the teacher adds new times you can book one here.'),
              ),
            ]);
          }
          final days = <DateTime, List<Json>>{};
          for (final s in slots) {
            final at = jDate(s, ['startAt']);
            if (at == null) continue;
            (days[DateUtils.dateOnly(at)] ??= []).add(s);
          }
          return ListView(padding: kPagePadding, children: [
            Text(context.tr('Tap the time that suits you.'), style: Theme.of(context).textTheme.bodyMedium),
            const SizedBox(height: 12),
            for (final e in days.entries)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: AppCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      DateTile(e.key, size: 44),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(context.dayWords(e.key), style: Theme.of(context).textTheme.titleSmall),
                          Text(context.tr('{n} free times', {'n': e.value.length}), style: Theme.of(context).textTheme.bodySmall),
                        ]),
                      ),
                    ]),
                    const SizedBox(height: 12),
                    Wrap(spacing: 8, runSpacing: 8, children: [
                      for (final s in e.value)
                        PickChip(
                          key: Key('slot-${jId(s)}'),
                          area: Area.indigo,
                          selected: _picked == jId(s),
                          onTap: () => setState(() {
                            _picked = jId(s);
                            _pickedAt = jDate(s, ['startAt']);
                            _pickedOnline = jStr(s, ['mode']) == 'ONLINE';
                          }),
                          icon: jStr(s, ['mode']) == 'ONLINE' ? Icons.videocam_rounded : Icons.meeting_room_rounded,
                          label: fmtTime(jDate(s, ['startAt'])),
                          semanticsLabel: '${fmtTime(jDate(s, ['startAt']))}, ${_modeLabel(context, jStr(s, ['mode']))}',
                        ),
                    ]),
                  ]),
                ),
              ),
            if (widget.booking == null)
              TypedDirection(
                controller: _agenda,
                builder: (context, typed) => TextField(
                  controller: _agenda,
                  textDirection: typed,
                  minLines: 2,
                  maxLines: 4,
                  decoration: InputDecoration(labelText: context.tr('What would you like to discuss? (optional)')),
                ),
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
      appBar: AreaAppBar(title: Text(context.tr('Parent-teacher meetings'))),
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
        emptyBuilder: (context) => FriendlyEmpty(
          area: Area.indigo,
          title: context.tr('No PTM days planned'),
          message: context.tr('Slots are made for every teacher. Parents and teachers are told.'),
          actionLabel: context.tr('Create PTM day'),
          onAction: () async {
            if (await push<bool>(context, const CreatePtmDayScreen()) == true) _list.currentState?.reload();
          },
        ),
        padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)),
        itemBuilder: (context, ev, reload) {
          final t = Theme.of(context);
          final s = t.colorScheme;
          final cancelled = jStr(ev, ['status']) == 'CANCELLED';
          final start = jDate(ev, ['startsAt']);
          final booked = jInt(ev, ['booked']);
          final slots = jInt(ev, ['slots']);
          return Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: AppCard(
              onTap: () => push(context, PtmReportScreen(eventId: jId(ev), title: jStr(ev, ['title']))),
              padding: const EdgeInsets.fromLTRB(14, 14, 14, 8),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Opacity(opacity: cancelled ? 0.55 : 1, child: DateTile(start ?? DateTime.tryParse(jStr(ev, ['date'])), size: 52)),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(jStr(ev, ['title']),
                          textDirection: textDirectionOf(jStr(ev, ['title'])), textAlign: appStart(context), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
                      Text(start == null ? jStr(ev, ['date']) : '${context.dayWords(start)} · ${ltrIsolate('${fmtTime(start)} – ${fmtTime(jDate(ev, ['endsAt']))}')}',
                          style: t.textTheme.bodySmall),
                    ]),
                  ),
                  const SizedBox(width: 8),
                  if (cancelled) const StatusChip('CANCELLED') else const Chevron(),
                ]),
                const SizedBox(height: 12),
                PercentBar(percent: slots == 0 ? 0 : booked * 100 / slots, color: context.area(Area.indigo).solid),
                const SizedBox(height: 6),
                Row(children: [
                  Expanded(child: Text(context.tr('{booked} of {slots} booked', {'booked': booked, 'slots': slots}), style: t.textTheme.bodySmall)),
                  if (!cancelled)
                    TextButton(
                      onPressed: () async {
                        if (!await confirm(context, context.tr('Cancel PTM day'),
                            message: context.tr('Cancel this PTM day? All bookings are cancelled and parents are told.'), danger: true)) {
                          return;
                        }
                        if (context.mounted && await guard(context, () => ref.read(actionsProvider).cancelPtmEvent(jId(ev)), success: context.tr('Saved'))) {
                          reload();
                        }
                      },
                      child: Text(context.tr('Cancel PTM day'), style: TextStyle(color: Tone.bad.color(s))),
                    ),
                ]),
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
        appBar: AreaAppBar(title: Text(title)),
        body: ResourceView(
          path: ApiConstants.ptmEventReport(eventId),
          builder: (context, d, reload) {
            final totals = asJson(d.map['totals']);
            final teachers = jList(d.map['teachers']);
            final bookings = jList(d.map['bookings']).where((b) => jStr(b, ['status']) != 'CANCELLED').toList();
            return ListView(padding: kPagePadding, children: [
              StatGrid([
                StatTile(label: context.tr('Free'), value: '${jInt(totals, ['slots'])}', icon: Icons.event_available_rounded, area: Area.indigo),
                StatTile(
                    label: context.tr('Booked'),
                    value: '${jInt(totals, ['booked']) + jInt(totals, ['completed']) + jInt(totals, ['noShow'])}',
                    icon: Icons.handshake_rounded,
                    area: Area.pine),
                StatTile(label: context.tr('Met'), value: '${jInt(totals, ['completed'])}', icon: Icons.check_circle_rounded, area: Area.leaf),
                StatTile(
                    label: context.tr('Slots used'),
                    value: fmtPercent(jNum(totals, ['utilisationPercent'])),
                    icon: Icons.pie_chart_rounded,
                    area: Area.marigold),
              ]),
              SectionTitle(context.tr('Teachers')),
              if (teachers.isNotEmpty)
                RowGroup(indent: 14, children: [
                  for (final tr in teachers)
                    ListRow(
                      leading: Avatar(name: jStr(tr, ['name']), radius: 18),
                      title: jStr(tr, ['name']),
                      trailing: Text(
                          ltr('${jInt(tr, ['booked']) + jInt(tr, ['completed']) + jInt(tr, ['noShow'])} / ${jInt(tr, ['slots'])}'),
                          style: Theme.of(context).textTheme.titleSmall),
                    ),
                ]),
              if (bookings.isNotEmpty) ...[
                SectionTitle(context.tr('Bookings report')),
                for (final b in bookings) BookingCard(b: b, viewer: 'STAFF', onChanged: reload),
              ],
            ]);
          },
        ),
      );
}
