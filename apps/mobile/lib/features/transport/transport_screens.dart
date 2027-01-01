/// Transport tracking — school van GPS (Phase 2, free).
///  - Driver: start a morning pickup / afternoon drop, share the van's location while the trip
///    runs, mark each student boarded / dropped / absent, report a delay, end the trip.
///  - Family (parent for a child, student for self): the stop, the van and — only during a
///    trip — the live map with the time to their stop, plus recent trips.
///  - Principal / administration: every van that is on a trip right now.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/json.dart';
import '../../core/location.dart';
import '../../core/realtime.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import 'van_map.dart';

String tripTypeLabel(String type) => type == 'DROP' ? 'Afternoon drop' : 'Morning pickup';

Tone riderTone(String s) => switch (s) {
      'BOARDED' => Tone.info,
      'DROPPED' => Tone.good,
      'ABSENT' => Tone.bad,
      _ => Tone.neutral,
    };

String riderLabel(String s) => switch (s) {
      'BOARDED' => 'On board',
      'DROPPED' => 'Dropped',
      'ABSENT' => 'Absent',
      _ => 'Waiting',
    };

/// "about 3 min": rounded up, never below one minute.
int? etaMinutes(num? seconds) => seconds == null ? null : (seconds / 60).ceil().clamp(1, 600);

String kmLabel(num? meters) => meters == null ? '—' : (meters / 1000).toStringAsFixed(1);

/// The sentence shown when the phone cannot share its location.
String locationProblem(LocationAccess a) => switch (a) {
      LocationAccess.serviceOff => 'Location (GPS) is switched off on this phone. Switch it on so parents can see the van.',
      LocationAccess.deniedForever => 'Acadivo may not use location. Allow it in the phone settings so parents can see the van.',
      LocationAccess.denied => 'Location was not allowed. Parents cannot see the van until you allow it.',
      LocationAccess.granted => '',
    };

/// The trip a driver most likely wants at [hour] (0–23): the morning pickup before 11, else the afternoon drop.
String tripForHour(int hour) => hour < 11 ? 'PICKUP' : 'DROP';

/// "07:10" (24 h, as the school office typed it) → "7:10 AM"; anything else is returned as it is.
String stopTimeWords(String hhmm) {
  final m = RegExp(r'^(\d{1,2}):(\d{2})$').firstMatch(hhmm.trim());
  if (m == null) return hhmm;
  final h = int.parse(m.group(1)!), min = m.group(2)!;
  if (h > 23) return hhmm;
  return ltrIsolate('${h % 12 == 0 ? 12 : h % 12}:$min ${h < 12 ? 'AM' : 'PM'}');
}

/// A route as a line of stops: numbered dots joined by a rail, the name, the time and
/// whatever [detail] says about the stop. The viewer's own stop is filled and labelled.
class StopTimeline extends StatelessWidget {
  const StopTimeline({super.key, required this.stops, this.highlightStopId = '', this.timeKey = 'pickupTime', this.detail, this.passedUpTo = 0});
  final List<Json> stops;
  final String highlightStopId;

  /// 'pickupTime' or 'dropTime'.
  final String timeKey;
  final String Function(Json stop)? detail;

  /// Stops with a sequence up to this number are drawn as done.
  final int passedUpTo;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(Area.marigold);
    return Column(children: [
      for (var i = 0; i < stops.length; i++)
        Builder(builder: (context) {
          final stop = stops[i];
          final mine = highlightStopId.isNotEmpty && jId(stop) == highlightStopId;
          final done = jInt(stop, ['sequence']) <= passedUpTo;
          final time = stopTimeWords(jStr(stop, [timeKey], jStr(stop, ['pickupTime'])));
          final more = detail?.call(stop) ?? '';
          return IntrinsicHeight(
            child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              SizedBox(
                width: 34,
                child: Column(children: [
                  Container(width: 2, height: 8, color: i == 0 ? Colors.transparent : s.outlineVariant),
                  Container(
                    width: mine ? 30 : 26,
                    height: mine ? 30 : 26,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: mine ? tone.solid : (done ? Tone.good.soft(s) : AppTheme.cardColor(s)),
                      shape: BoxShape.circle,
                      border: Border.all(color: mine ? tone.solid : (done ? Tone.good.color(s) : s.outline), width: 2),
                    ),
                    child: done && !mine
                        ? Icon(Icons.check_rounded, size: 15, color: Tone.good.color(s))
                        : Text('${jInt(stop, ['sequence'], i + 1)}',
                            textDirection: TextDirection.ltr,
                            style: TextStyle(
                                fontFamily: AppTheme.headingFont, fontSize: 12, height: 1, fontWeight: FontWeight.w600, color: mine ? tone.on : s.onSurface)),
                  ),
                  Expanded(child: Container(width: 2, color: i == stops.length - 1 ? Colors.transparent : s.outlineVariant)),
                ]),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(top: 8, bottom: 10),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                    Row(children: [
                      Flexible(
                        child: Text(jStr(stop, ['name']),
                            style: t.textTheme.titleSmall?.copyWith(fontWeight: mine ? FontWeight.w700 : FontWeight.w500)),
                      ),
                      if (mine) ...[
                        const SizedBox(width: 8),
                        Container(
                          padding: EdgeInsets.symmetric(horizontal: 8, vertical: context.isUrdu ? 0 : 2),
                          decoration: BoxDecoration(color: tone.soft, borderRadius: BorderRadius.circular(999)),
                          child: Text(context.tr('Your stop'), style: t.textTheme.labelSmall?.copyWith(color: tone.text, fontWeight: FontWeight.w700)),
                        ),
                      ],
                    ]),
                    if (time.isNotEmpty) Text(time, style: t.textTheme.bodySmall),
                    if (more.isNotEmpty) Text(more, style: t.textTheme.bodySmall),
                  ]),
                ),
              ),
            ]),
          );
        }),
    ]);
  }
}

// ── Driver ─────────────────────────────────────────────────────────────────

/// The driver's whole app: no trip → start one; trip running → riders, GPS state, delay, end.
class DriverTripView extends ConsumerStatefulWidget {
  const DriverTripView({super.key});
  @override
  ConsumerState<DriverTripView> createState() => _DriverTripViewState();
}

class _DriverTripViewState extends ConsumerState<DriverTripView> with WidgetsBindingObserver {
  Json? _home;
  Object? _error;
  bool _busy = false;
  String _routeId = '';
  late final TripTracker _tracker;

  /// Trips ended on this phone today (`PICKUP` / `DROP` → the day): the home screen says
  /// "done today" and offers the other trip first instead of the same one again.
  final _endedOn = <String, String>{};
  bool _doneToday(String type) => _endedOn[type] == fmtApiDate(DateTime.now());

  @override
  void initState() {
    super.initState();
    _tracker = ref.read(tripTrackerProvider);
    _tracker.state.addListener(_onTracker);
    WidgetsBinding.instance.addObserver(this);
    _home = asJson(ref.read(repoProvider).peek(ApiConstants.transportDriverHome)?.data);
    if (_home!.isEmpty) _home = null;
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tracker.state.removeListener(_onTracker);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
  }

  void _onTracker() {
    if (!mounted) return;
    if (_tracker.state.value.tripEnded && jStr(_home, ['activeTrip.id']).isNotEmpty) {
      showToast(context, context.tr('This trip was ended by the school office.'));
      _load();
    }
    setState(() {});
  }

  Json get _trip => asJson(_home?['activeTrip']);

  Future<void> _load() async {
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.transportDriverHome);
      if (!mounted) return;
      setState(() {
        _home = d.map;
        _error = null;
      });
      await _syncTracker();
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  /// Location is shared exactly while the server says a trip is active.
  Future<void> _syncTracker() async {
    final id = jStr(_trip, ['id']);
    if (id.isEmpty) {
      if (_tracker.state.value.sharing) await _tracker.stop();
      return;
    }
    if (_tracker.state.value.tripId == id) return;
    if (!mounted) return;
    await _tracker.start(id, title: context.tr('School van trip in progress'), text: context.tr('Acadivo is sharing the van location with parents.'));
    if (mounted) setState(() {});
  }

  Future<void> _run(Future<void> Function() action, {String? success}) async {
    if (_busy) return;
    setState(() => _busy = true);
    await guard(context, action, success: success);
    if (mounted) {
      setState(() => _busy = false);
      await _load();
    }
  }

  Future<void> _start(String type, List<Json> routes) async {
    final routeId = routes.length > 1 ? (_routeId.isEmpty ? jId(routes.first) : _routeId) : null;
    final done = context.tr('Trip started. Parents were notified.');
    await _run(() => ref.read(actionsProvider).startTrip(type, routeId: routeId), success: done);
  }

  Future<void> _end() async {
    final done = context.tr('Trip ended');
    // Safe wording: say who is still in the van before the driver ends the trip.
    final onBoard = jList(_trip['riders']).where((r) => jStr(r, ['status']) == 'BOARDED').length;
    // ... and who was never marked at all, so nobody is forgotten at a stop.
    final waiting = jList(_trip['riders']).where((r) => jStr(r, ['status'], 'WAITING') == 'WAITING').length;
    final message = [
      if (onBoard > 0) onBoard == 1 ? context.tr('1 student is still marked on board.') : context.tr('{n} students are still marked on board.', {'n': onBoard}),
      if (waiting > 0) waiting == 1 ? context.tr('1 student is still marked waiting.') : context.tr('{n} students are still marked waiting.', {'n': waiting}),
      if (onBoard > 0)
        context.tr('End the trip only when everyone has got off. Parents will stop seeing the van.')
      else if (waiting > 0)
        context.tr('End the trip only when nobody is left to collect. Parents will stop seeing the van.')
      else
        context.tr('Parents will stop seeing the van.'),
    ].join(' ');
    if (!await confirm(context, context.tr('End this trip?'), message: message, yes: context.tr('End trip'), danger: true)) return;
    final id = jStr(_trip, ['id']);
    final type = jStr(_trip, ['type']);
    await _run(() async {
      await ref.read(actionsProvider).endTrip(id);
      await _tracker.stop();
      if (type.isNotEmpty) _endedOn[type] = fmtApiDate(DateTime.now());
    }, success: done);
  }

  Future<void> _delay() async {
    final note = TextEditingController();
    var minutes = 10;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, setD) => AlertDialog(
          scrollable: true, // with the keyboard open little room is left
          title: Text(c.tr('Report a delay')),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(c.tr('How late is the van?')),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final m in const [5, 10, 15, 20, 30, 45])
                ChoiceChip(label: Text(c.tr('{n} min', {'n': m})), selected: minutes == m, onSelected: (_) => setD(() => minutes = m)),
            ]),
            const SizedBox(height: 12),
            TextField(controller: note, maxLength: 200, decoration: InputDecoration(labelText: '${c.tr('Reason')} (${c.tr('optional')})')),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: Text(c.tr('Cancel'))),
            FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(88, 44)), onPressed: () => Navigator.pop(c, true), child: Text(c.tr('Tell parents'))),
          ],
        ),
      ),
    );
    if (ok != true || !mounted) return;
    final id = jStr(_trip, ['id']);
    await _run(() => ref.read(actionsProvider).reportTripDelay(id, minutes, note: note.text), success: context.tr('Parents were told about the delay'));
  }

  Future<void> _mark(String studentId, String status) =>
      _run(() => ref.read(actionsProvider).markRider(jStr(_trip, ['id']), studentId, status));

  @override
  Widget build(BuildContext context) {
    final home = _home;
    if (home == null) {
      return _error != null ? ErrorState(error: _error!, onRetry: _load) : const SkeletonList();
    }
    final vehicles = jList(home['vehicles']);
    final trip = _trip;
    final list = RefreshIndicator(
      onRefresh: _load,
      child: ListView(padding: kPagePadding, children: [
        if (vehicles.isEmpty && trip.isEmpty)
          SizedBox(
            height: 460,
            child: FriendlyEmpty(
                area: Area.marigold,
                picture: SpotPicture.van,
                title: context.tr('No van yet'),
                message: context.tr('No vehicle is assigned to you yet. Ask the school office.')),
          )
        else if (trip.isEmpty)
          ..._idle(context, vehicles)
        else
          ..._running(context, trip),
      ]),
    );
    if (trip.isEmpty) return list;
    // While driving, the two trip actions stay under the thumb.
    return Column(children: [
      Expanded(child: list),
      StickyBar(
        child: Row(children: [
          Expanded(
            child: FilledButton.tonalIcon(
                key: const Key('report-delay'),
                style: FilledButton.styleFrom(minimumSize: const Size(0, 54), padding: const EdgeInsets.symmetric(horizontal: 8)),
                onPressed: _busy ? null : _delay,
                icon: const Icon(Icons.schedule_rounded),
                label: Text(context.tr('Report a delay'), maxLines: 1, overflow: TextOverflow.ellipsis)),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: FilledButton.icon(
                key: const Key('end-trip'),
                style: FilledButton.styleFrom(
                    minimumSize: const Size(0, 54), backgroundColor: AppTheme.danger, foregroundColor: Colors.white, padding: const EdgeInsets.symmetric(horizontal: 8)),
                onPressed: _busy ? null : _end,
                icon: const Icon(Icons.stop_circle_rounded),
                label: Text(context.tr('End trip'), maxLines: 1, overflow: TextOverflow.ellipsis)),
          ),
        ]),
      ),
    ]);
  }

  /// The one giant button of the idle screen: what the driver does right now.
  Widget _startButton(BuildContext context, String type, List<Json> routes, {required bool primary}) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final pickup = type == 'PICKUP';
    final label = context.tr(pickup ? 'Start morning pickup' : 'Start afternoon drop');
    final icon = pickup ? Icons.wb_sunny_rounded : Icons.home_rounded;
    final key = Key(pickup ? 'start-pickup' : 'start-drop');
    if (!primary) {
      return OutlinedButton.icon(
        key: key,
        style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(56)),
        onPressed: _busy ? null : () => _start(type, routes),
        icon: Icon(icon),
        label: Text(label),
      );
    }
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: PressScale(
        enabled: !_busy,
        child: Material(
          key: key,
          color: s.primary,
          borderRadius: BorderRadius.circular(24),
          elevation: s.brightness == Brightness.dark ? 0 : 6,
          shadowColor: s.primary.withValues(alpha: 0.5),
          child: InkWell(
            borderRadius: BorderRadius.circular(24),
            onTap: _busy ? null : () => _start(type, routes),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 132),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 18),
                child: Row(children: [
                  Container(
                    width: 68,
                    height: 68,
                    decoration: BoxDecoration(color: s.onPrimary.withValues(alpha: 0.16), shape: BoxShape.circle),
                    child: _busy
                        ? Padding(padding: const EdgeInsets.all(20), child: CircularProgressIndicator(strokeWidth: 3, color: s.onPrimary))
                        : Icon(icon, size: 38, color: pickup ? AppTheme.marigold : s.onPrimary),
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                      Text(label, style: t.textTheme.headlineSmall?.copyWith(color: s.onPrimary, fontSize: context.isUrdu ? 23 : 22)),
                      const SizedBox(height: 2),
                      Text(context.tr('Tap once. Parents are told the van has started.'),
                          style: t.textTheme.bodyMedium?.copyWith(color: s.onPrimary.withValues(alpha: 0.92))),
                    ]),
                  ),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _idle(BuildContext context, List<Json> vehicles) {
    final t = Theme.of(context);
    final v = vehicles.first;
    final routes = jList(v['routes']);
    final route = routes.isEmpty ? const <String, dynamic>{} : routes.firstWhere((r) => jId(r) == _routeId, orElse: () => routes.first);
    final students = jList(route['students']);
    // The trip for this time of day comes first, unless it was already driven today.
    final byClock = tripForHour(DateTime.now().hour);
    final opposite = byClock == 'PICKUP' ? 'DROP' : 'PICKUP';
    final now = _doneToday(byClock) && !_doneToday(opposite) ? opposite : byClock;
    final other = now == 'PICKUP' ? 'DROP' : 'PICKUP';
    final done = [for (final type in const ['PICKUP', 'DROP']) if (_doneToday(type)) type];
    return [
      AppCard(
        child: Row(children: [
          const AreaIcon(Area.marigold, Icons.directions_bus_rounded, size: 56),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(jStr(v, ['name'], jStr(v, ['plateNumber'])), style: t.textTheme.titleMedium),
              Text(jStr(v, ['plateNumber']), textDirection: TextDirection.ltr, style: t.textTheme.bodyMedium),
              if (routes.isNotEmpty)
                Text(context.dot([jStr(route, ['name']), context.tr('{n} students', {'n': students.length})]), style: t.textTheme.bodySmall),
            ]),
          ),
        ]),
      ),
      if (routes.length > 1) ...[
        const SizedBox(height: 14),
        Text(context.tr('Route'), style: t.textTheme.labelLarge?.copyWith(color: t.colorScheme.onSurfaceVariant)),
        const SizedBox(height: 6),
        // A few routes: big chips, not a drop-down.
        if (routes.length <= 8)
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final r in routes)
              ChoiceChip(
                key: Key('route-${jId(r)}'),
                showCheckmark: false,
                label: Text(jStr(r, ['name'])),
                selected: jId(r) == jId(route),
                onSelected: (_) => setState(() => _routeId = jId(r)),
              ),
          ])
        else
          AppDropdown<String>(
            decoration: InputDecoration(labelText: context.tr('Route')),
            value: jId(route),
            items: [for (final r in routes) DropdownMenuItem(value: jId(r), child: Text(jStr(r, ['name'])))],
            onChanged: (x) => setState(() => _routeId = x ?? ''),
          ),
      ],
      const SizedBox(height: 16),
      if (routes.isEmpty)
        HintStrip(context.tr('Your vehicle has no route yet. Ask the school office.'), tone: Tone.warn)
      else ...[
        if (done.isNotEmpty) ...[
          HintStrip(
            key: const Key('trip-done-today'),
            context.tr(done.length == 2
                ? 'Both trips are done for today.'
                : done.first == 'PICKUP'
                    ? 'The morning pickup is done for today.'
                    : 'The afternoon drop is done for today.'),
            icon: Icons.check_circle_rounded,
            tone: Tone.good,
          ),
          const SizedBox(height: 12),
        ],
        _startButton(context, now, routes, primary: done.length < 2),
        const SizedBox(height: 12),
        _startButton(context, other, routes, primary: false),
        const SizedBox(height: 12),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(Icons.my_location_rounded, size: 18, color: t.colorScheme.onSurfaceVariant),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
                context.tr('While a trip is running, this phone shares the van location with parents and the school. Sharing stops when you end the trip.'),
                style: t.textTheme.bodySmall),
          ),
        ]),
        SectionTitle(context.tr('Stops'), icon: Icons.route_rounded, area: Area.marigold),
        AppCard(
          padding: const EdgeInsetsDirectional.fromSTEB(10, 6, 14, 6),
          child: StopTimeline(
            stops: jList(route['stops']),
            detail: (stop) => students.where((x) => jStr(x, ['stopId']) == jId(stop)).map((x) => jStr(x, ['name'])).join(context.isUrdu ? '، ' : ', '),
          ),
        ),
      ],
    ];
  }

  List<Widget> _running(BuildContext context, Json trip) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final dark = s.brightness == Brightness.dark;
    final type = jStr(trip, ['type'], 'PICKUP');
    final track = _tracker.state.value;
    final riders = jList(trip['riders']);
    final stops = jList(trip['stops']);
    final problem = track.sharing && track.access == LocationAccess.granted ? '' : locationProblem(track.access == LocationAccess.granted ? LocationAccess.denied : track.access);
    int count(String st) => riders.where((r) => jStr(r, ['status'], 'WAITING') == st).length;
    final boarded = count('BOARDED');
    // High contrast: white on deep pine by day, a bordered card at night.
    final bg = dark ? AppTheme.cardColor(s) : const Color(0xFF0D5441);
    final on = dark ? s.onSurface : Colors.white;
    final quiet = on.withValues(alpha: 0.86);
    return [
      Container(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(AppTheme.cardRadius),
          border: dark ? Border.all(color: s.outlineVariant) : null,
          boxShadow: dark ? null : [BoxShadow(color: bg.withValues(alpha: 0.35), blurRadius: 16, offset: const Offset(0, 6))],
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(type == 'DROP' ? Icons.home_rounded : Icons.wb_sunny_rounded, color: AppTheme.marigold, size: 28),
            const SizedBox(width: 10),
            Expanded(child: Text(context.tr(tripTypeLabel(type)), style: t.textTheme.titleLarge?.copyWith(color: on))),
            // "On board" is what a driver counts with their eyes; the breakdown below says the rest.
            Semantics(
              key: const Key('riders-on-board'),
              label: context.tr('{n} of {total} on board', {'n': boarded, 'total': riders.length}),
              excludeSemantics: true,
              child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Text('$boarded / ${riders.length}',
                    textDirection: TextDirection.ltr,
                    style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 30, height: 1.1, fontWeight: FontWeight.w600, color: on)),
                Text(context.tr('on board'), style: t.textTheme.labelMedium?.copyWith(color: quiet)),
              ]),
            ),
          ]),
          const SizedBox(height: 6),
          Text(
            context.tr('{boarded} on board · {waiting} waiting · {dropped} dropped · {absent} absent', {
              'boarded': boarded,
              'waiting': count('WAITING'),
              'dropped': count('DROPPED'),
              'absent': count('ABSENT'),
            }),
            key: const Key('riders-breakdown'),
            style: t.textTheme.bodyMedium?.copyWith(color: quiet),
          ),
          const SizedBox(height: 2),
          Text('${ltrIsolate(jStr(trip, ['vehicle.plateNumber']))} · ${jStr(trip, ['route.name'])} · ${fmtTime(jDate(trip, ['startedAt']))}',
              style: t.textTheme.bodySmall?.copyWith(color: quiet)),
          if (jInt(trip, ['delayMinutes']) > 0)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Container(
                padding: EdgeInsets.symmetric(horizontal: 10, vertical: context.isUrdu ? 0 : 3),
                decoration: BoxDecoration(color: AppTheme.marigold, borderRadius: BorderRadius.circular(999)),
                child: Text(context.tr('Running {n} min late', {'n': jInt(trip, ['delayMinutes'])}),
                    style: t.textTheme.labelSmall?.copyWith(color: const Color(0xFF3B2503), fontWeight: FontWeight.w700)),
              ),
            ),
        ]),
      ),
      const SizedBox(height: 10),
      if (problem.isEmpty)
        HintStrip(
            key: const Key('gps-ok'),
            track.last == null
                ? context.tr('Waiting for GPS…')
                : track.queued > 0
                    ? context.tr('No internet: {n} positions will be sent when it is back', {'n': track.queued})
                    : context.tr('Sharing the van location with parents'),
            icon: track.last == null ? Icons.gps_not_fixed_rounded : (track.queued > 0 ? Icons.cloud_off_rounded : Icons.my_location_rounded),
            tone: track.last == null || track.queued > 0 ? Tone.warn : Tone.good)
      else
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: Tone.bad.soft(s), borderRadius: BorderRadius.circular(14)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(Icons.location_off_rounded, color: Tone.bad.color(s)),
              const SizedBox(width: 10),
              Expanded(
                child: Text(context.tr(problem),
                    key: const Key('gps-problem'), style: t.textTheme.bodyMedium?.copyWith(color: Tone.bad.color(s), fontWeight: FontWeight.w600)),
              ),
            ]),
            const SizedBox(height: 8),
            Row(children: [
              Expanded(
                child: FilledButton(
                    style: FilledButton.styleFrom(minimumSize: const Size(0, 48)),
                    onPressed: () async {
                      await ref.read(locationSourceProvider).openSettings(track.access);
                    },
                    child: Text(context.tr('Open settings'))),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OutlinedButton(
                    style: OutlinedButton.styleFrom(minimumSize: const Size(0, 48)),
                    onPressed: () async {
                      await _tracker.stop();
                      await _syncTracker();
                    },
                    child: Text(context.tr('Try again'))),
              ),
            ]),
          ]),
        ),
      for (final st in stops)
        if (riders.any((r) => jStr(r, ['stopId']) == jId(st))) ...[
          _stopHeading(context, st, type),
          for (final r in riders.where((r) => jStr(r, ['stopId']) == jId(st))) _riderCard(context, r, type),
        ],
      // Riders whose stop was removed after the trip started.
      for (final r in riders.where((r) => !stops.any((st) => jId(st) == jStr(r, ['stopId'])))) _riderCard(context, r, type),
    ];
  }

  Widget _stopHeading(BuildContext context, Json stop, String type) {
    final t = Theme.of(context);
    final tone = context.area(Area.marigold);
    final time = stopTimeWords(jStr(stop, [type == 'DROP' ? 'dropTime' : 'pickupTime']));
    return Padding(
      padding: const EdgeInsets.only(top: 18, bottom: 8),
      child: Row(children: [
        Container(
          width: 30,
          height: 30,
          alignment: Alignment.center,
          decoration: BoxDecoration(color: tone.solid, shape: BoxShape.circle),
          child: Text('${jInt(stop, ['sequence'])}',
              textDirection: TextDirection.ltr,
              style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 14, height: 1, fontWeight: FontWeight.w600, color: tone.on)),
        ),
        const SizedBox(width: 10),
        Expanded(child: Semantics(header: true, child: Text(jStr(stop, ['name']), style: t.textTheme.titleMedium))),
        if (time.isNotEmpty) Text(time, style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
      ]),
    );
  }

  /// One child: a large name and, under it, the one or two things that can happen next as wide buttons.
  Widget _riderCard(BuildContext context, Json r, String type) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final id = jStr(r, ['studentId']);
    final status = jStr(r, ['status'], 'WAITING');
    Widget main(String label, String next, IconData icon) => FilledButton.icon(
        key: Key('rider-$id-$next'),
        style: FilledButton.styleFrom(minimumSize: const Size(0, 54), padding: const EdgeInsets.symmetric(horizontal: 8), textStyle: t.textTheme.titleSmall),
        onPressed: _busy ? null : () => _mark(id, next),
        icon: Icon(icon, size: 22),
        label: Text(context.tr(label), maxLines: 1, overflow: TextOverflow.ellipsis));
    Widget side(String label, String next, {IconData? icon, bool danger = false}) => OutlinedButton.icon(
        key: Key('rider-$id-$next'),
        style: OutlinedButton.styleFrom(
            minimumSize: const Size(0, 54),
            padding: const EdgeInsets.symmetric(horizontal: 8),
            foregroundColor: danger ? Tone.bad.color(s) : null,
            side: danger ? BorderSide(color: Tone.bad.color(s).withValues(alpha: 0.6)) : null),
        onPressed: _busy ? null : () => _mark(id, next),
        icon: Icon(icon ?? Icons.undo_rounded, size: 20),
        label: Text(context.tr(label), maxLines: 1, overflow: TextOverflow.ellipsis));
    final actions = switch (status) {
      'WAITING' => [
          Expanded(flex: 3, child: main('Boarded', 'BOARDED', Icons.login_rounded)),
          const SizedBox(width: 8),
          Expanded(flex: 2, child: side('Absent', 'ABSENT', icon: Icons.person_off_rounded, danger: true)),
        ],
      'BOARDED' => [
          Expanded(flex: 3, child: main(type == 'PICKUP' ? 'Reached school' : 'Dropped', 'DROPPED', Icons.logout_rounded)),
          const SizedBox(width: 8),
          Expanded(flex: 2, child: side('Undo', 'WAITING')),
        ],
      _ => [Expanded(child: side('Undo', status == 'DROPPED' ? 'BOARDED' : 'WAITING'))],
    };
    final settled = status == 'DROPPED' || status == 'ABSENT';
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        color: settled ? s.surfaceContainerHighest.withValues(alpha: 0.6) : null,
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Avatar(name: jStr(r, ['name']), url: jStr(r, ['avatar']), radius: 24),
            const SizedBox(width: 12),
            Expanded(
                child: Text(jStr(r, ['name']),
                    maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium?.copyWith(fontSize: context.isUrdu ? 19 : 18))),
            const SizedBox(width: 8),
            StatusChip(riderLabel(status),
                tone: riderTone(status),
                icon: switch (status) {
                  'BOARDED' => Icons.airline_seat_recline_normal_rounded,
                  'DROPPED' => Icons.check_circle_rounded,
                  'ABSENT' => Icons.person_off_rounded,
                  _ => Icons.hourglass_empty_rounded,
                }),
          ]),
          const SizedBox(height: 10),
          Row(children: actions),
        ]),
      ),
    );
  }
}

/// "My van" for the driver as a pushed screen (More menu).
class DriverTripScreen extends StatelessWidget {
  const DriverTripScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(appBar: AreaAppBar(title: Text(context.tr('My van'))), body: const DriverTripView());
}

// ── Live positions for viewers ─────────────────────────────────────────────

/// Follows vans over Socket.io and keeps the newest position of each.
mixin VanWatcher<T extends ConsumerStatefulWidget> on ConsumerState<T> {
  final positions = <String, Json>{};
  final _watching = <String>{};
  final _subs = <StreamSubscription<Json>>[];
  Timer? _poll;
  RealtimeService? _rt;

  /// Called for trip started / ended / delayed and for boarding changes: reload the REST data.
  void onTransportChange();

  void startWatching() {
    final rt = ref.read(realtimeProvider);
    _rt = rt;
    _subs
      ..add(rt.on(SocketEvents.transportLocation).listen((p) {
        final id = jStr(p, ['vehicleId']);
        if (!_watching.contains(id) || !mounted) return;
        setState(() => positions[id] = p);
      }))
      ..add(rt.on(SocketEvents.transportTrip).listen((p) {
        if (!mounted) return;
        if (jStr(p, ['status']) != 'ACTIVE') positions.remove(jStr(p, ['vehicleId']));
        if (jStr(p, ['event']) != 'snapshot') onTransportChange();
      }))
      ..add(rt.on(SocketEvents.transportRider).listen((_) {
        if (mounted) onTransportChange();
      }));
  }

  void watchVehicles(Iterable<String> ids) {
    final next = ids.where((e) => e.isNotEmpty).toSet();
    for (final id in next.difference(_watching)) {
      _rt?.watchVehicle(id);
    }
    for (final id in _watching.difference(next)) {
      _rt?.unwatchVehicle(id);
      positions.remove(id);
    }
    _watching
      ..clear()
      ..addAll(next);
  }

  /// The ETA comes from the API: refresh gently while a trip runs (also covers a dropped socket).
  void pollWhile(bool active) {
    if (active && _poll == null) {
      _poll = Timer.periodic(const Duration(seconds: 20), (_) => onTransportChange());
    } else if (!active) {
      _poll?.cancel();
      _poll = null;
    }
  }

  void stopWatching() {
    for (final s in _subs) {
      s.cancel();
    }
    _poll?.cancel();
    for (final id in _watching) {
      _rt?.unwatchVehicle(id);
    }
  }
}

// ── Family ─────────────────────────────────────────────────────────────────

class FamilyVanScreen extends ConsumerStatefulWidget {
  const FamilyVanScreen({super.key, this.studentId = '', this.childName = ''});

  /// Parent: the selected child. Empty for a student (self).
  final String studentId;
  final String childName;
  @override
  ConsumerState<FamilyVanScreen> createState() => _FamilyVanScreenState();
}

class _FamilyVanScreenState extends ConsumerState<FamilyVanScreen> with VanWatcher {
  final _view = GlobalKey<ResourceViewState>();

  @override
  void initState() {
    super.initState();
    startWatching();
  }

  @override
  void dispose() {
    stopWatching();
    super.dispose();
  }

  @override
  void onTransportChange() => _view.currentState?.reload();

  @override
  Widget build(BuildContext context) {
    final title = widget.childName.isEmpty ? context.tr('School van') : '${context.tr('School van')} · ${widget.childName}';
    return Scaffold(
      appBar: AreaAppBar(title: Text(title)),
      body: ResourceView(
        key: _view,
        path: ApiConstants.transportMy,
        builder: (context, data, refresh) {
          final rows = data.list().where((r) => widget.studentId.isEmpty || jStr(r, ['studentId']) == widget.studentId).toList();
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (!mounted) return;
            watchVehicles(rows.map((r) => jStr(r, ['vehicle.id'])));
            pollWhile(rows.any((r) => asJson(r['activeTrip']).isNotEmpty));
          });
          if (rows.isEmpty) {
            return ListView(children: [
              SizedBox(
                height: 480,
                child: FriendlyEmpty(
                    area: Area.marigold,
                    picture: SpotPicture.van,
                    title: context.tr('No school van'),
                    message: context.tr('No school van is set up for this student. If they use the van, ask the school office to add them to a route.')),
              ),
            ]);
          }
          return ListView(padding: kPagePadding, children: [
            for (final r in rows) _VanCard(row: r, live: positions[jStr(r, ['vehicle.id'])]),
            SectionTitle(context.tr('Recent trips'), icon: Icons.history_rounded, area: Area.marigold),
            _History(studentId: widget.studentId),
          ]);
        },
      ),
    );
  }
}

/// One child's van: the headline ("About 8 minutes away"), the map while a trip runs,
/// the stops as a line with their own stop marked, and the driver with a call button.
class _VanCard extends StatelessWidget {
  const _VanCard({required this.row, this.live});
  final Json row;
  final Json? live;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final dark = s.brightness == Brightness.dark;
    final tone = context.area(Area.marigold);
    final trip = asJson(row['activeTrip']);
    final stop = asJson(row['stop']);
    final phone = jStr(row, ['driver.phone']);
    final driver = jStr(row, ['driver.name']);
    final livePos = live != null && jStr(live, ['tripId']) == jStr(trip, ['tripId']) ? live! : asJson(trip['last']);
    final minutes = etaMinutes(jNum(trip, ['eta.etaSeconds']));
    final van = jStr(row, ['vehicle.name'], jStr(row, ['vehicle.plateNumber']));
    final stops = jList(row['route'], ['stops']);
    final drop = jStr(trip, ['type']) == 'DROP';
    final riderStatus = jStr(trip, ['riderStatus']);
    final pickup = stopTimeWords(jStr(stop, ['pickupTime']));
    final dropTime = stopTimeWords(jStr(stop, ['dropTime']));

    // The headline: one sentence that answers "where is the van?".
    final String headline;
    if (trip.isEmpty) {
      headline = context.tr('The van is not on a trip right now');
    } else if (riderStatus == 'DROPPED') {
      headline = context.tr(drop ? 'Dropped at the stop' : 'Reached school');
    } else if (riderStatus == 'BOARDED') {
      headline = context.tr(drop ? 'On the van, coming home' : 'On the van, going to school');
    } else if (minutes != null) {
      headline = minutesWordsFor(context.lang, minutes);
    } else {
      headline = context.tr('The van is on its way');
    }
    final on = dark ? s.onSurface : Colors.white;
    final hero = Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        color: trip.isEmpty ? AppTheme.cardColor(s) : null,
        gradient: trip.isEmpty
            ? null
            : dark
                ? LinearGradient(colors: [
                    Color.alphaBlend(tone.solid.withValues(alpha: 0.28), AppTheme.cardColor(s)),
                    Color.alphaBlend(tone.solid.withValues(alpha: 0.12), AppTheme.cardColor(s)),
                  ])
                : LinearGradient(
                    begin: AlignmentDirectional.topStart,
                    end: AlignmentDirectional.bottomEnd,
                    colors: [Color.lerp(tone.solid, Colors.white, 0.10)!, Color.lerp(tone.solid, Colors.black, 0.14)!]),
        border: trip.isEmpty || dark ? Border.all(color: s.outlineVariant) : null,
        boxShadow: trip.isEmpty
            ? AppTheme.cardShadow(s)
            : (dark ? null : [BoxShadow(color: tone.solid.withValues(alpha: 0.3), blurRadius: 16, offset: const Offset(0, 6))]),
      ),
      child: Stack(children: [
        if (trip.isNotEmpty)
          PositionedDirectional(end: -14, bottom: -18, child: Icon(Icons.directions_bus_rounded, size: 120, color: on.withValues(alpha: 0.12))),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
          child: trip.isEmpty
              ? Row(children: [
                  const AreaIcon.soft(Area.marigold, Icons.directions_bus_rounded, size: 48),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(headline, style: t.textTheme.titleMedium),
                      const SizedBox(height: 2),
                      Text(context.tr('You will get a notification when the trip starts. The map shows the van only during a trip.'),
                          style: t.textTheme.bodySmall),
                    ]),
                  ),
                ])
              : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Container(width: 8, height: 8, decoration: BoxDecoration(color: on, shape: BoxShape.circle)),
                    const SizedBox(width: 6),
                    Text('${context.tr('Live')} · ${context.tr(tripTypeLabel(jStr(trip, ['type'])))}',
                        style: t.textTheme.labelMedium?.copyWith(color: on.withValues(alpha: 0.92), fontWeight: FontWeight.w600)),
                  ]),
                  const SizedBox(height: 6),
                  Text(headline,
                      key: const Key('eta'),
                      style: t.textTheme.headlineSmall?.copyWith(color: on, fontSize: context.isUrdu ? 25 : 24, height: context.isUrdu ? 1.8 : 1.2)),
                  if (minutes != null && riderStatus != 'DROPPED')
                    Text(
                        '${context.tr('{km} km away', {'km': kmLabel(jNum(trip, ['eta.distanceMeters']))})}'
                        '${jStr(stop, ['name']).isEmpty ? '' : ' · ${context.tr('Your stop')}: ${jStr(stop, ['name'])}'}',
                        style: t.textTheme.bodyMedium?.copyWith(color: on.withValues(alpha: 0.92))),
                  if (jInt(trip, ['delayMinutes']) > 0 || riderStatus.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Wrap(spacing: 8, runSpacing: 6, children: [
                      if (riderStatus.isNotEmpty) _pill(context, context.tr(riderLabel(riderStatus)), on),
                      if (jInt(trip, ['delayMinutes']) > 0)
                        _pill(context, context.tr('Running {n} min late', {'n': jInt(trip, ['delayMinutes'])}), on, strong: true),
                    ]),
                  ],
                  if (jStr(trip, ['delayNote']).isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Text(jStr(trip, ['delayNote']), textDirection: textDirectionOf(jStr(trip, ['delayNote'])), textAlign: appStart(context), style: t.textTheme.bodySmall?.copyWith(color: on.withValues(alpha: 0.92))),
                    ),
                ]),
        ),
      ]),
    );

    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        hero,
        if (trip.isNotEmpty) ...[
          const SizedBox(height: 10),
          VanMap(
            stops: stops,
            highlightStopId: jId(stop),
            vans: [
              if (livePos.isNotEmpty)
                VanMarker(id: jStr(row, ['vehicle.id']), label: van, lat: (jNum(livePos, ['lat']) ?? 0).toDouble(), lng: (jNum(livePos, ['lng']) ?? 0).toDouble()),
            ],
          ),
          const SizedBox(height: 6),
          IconWords(
              Icons.update_rounded,
              livePos.isEmpty
                  ? context.tr('Waiting for the first GPS position…')
                  : context.tr('Updated {when}', {'when': fmtAgo(jDate(livePos, ['recordedAt']), context.lang)})),
        ],
        const SizedBox(height: 10),
        // Driver and van, with the call button where the school shares the number.
        AppCard(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 10, 10, 10),
          child: Row(children: [
            Avatar(name: driver.isEmpty ? van : driver, radius: 22),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(driver.isEmpty ? van : driver, style: t.textTheme.titleSmall),
                Text(
                    {if (driver.isNotEmpty) context.tr('Driver'), if (van.isNotEmpty) van}.dots(context.isUrdu),
                    style: t.textTheme.bodySmall),
                // The number plate on its own line: beside the call button it used to wrap alone after a dot.
                if (jStr(row, ['vehicle.plateNumber']).isNotEmpty)
                  Text(ltrIsolate(jStr(row, ['vehicle.plateNumber'])), maxLines: 1, style: t.textTheme.bodySmall),
              ]),
            ),
            if (phone.isNotEmpty) ...[
              const SizedBox(width: 8),
              // May take up to half the row; a long label shrinks instead of pushing past the edge.
              Flexible(
                child: FilledButton.tonalIcon(
                    key: const Key('call-driver'),
                    style: FilledButton.styleFrom(minimumSize: const Size(48, 48), padding: const EdgeInsets.symmetric(horizontal: 14)),
                    onPressed: () => launchUrl(Uri(scheme: 'tel', path: phone)),
                    icon: const Icon(Icons.call_rounded, size: 20),
                    label: FittedBox(fit: BoxFit.scaleDown, child: Text(context.tr('Call the driver')))),
              ),
            ],
          ]),
        ),
        const SizedBox(height: 10),
        AppCard(
          padding: const EdgeInsetsDirectional.fromSTEB(10, 10, 14, 8),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Padding(
              padding: const EdgeInsetsDirectional.only(start: 6, bottom: 4),
              child: Row(children: [
                Expanded(child: Text(jStr(row, ['route.name']), style: t.textTheme.titleSmall)),
                if (trip.isNotEmpty) StatusChip(context.tr('Live'), tone: Tone.good, icon: Icons.sensors_rounded),
              ]),
            ),
            if (stops.isNotEmpty)
              StopTimeline(stops: stops, highlightStopId: jId(stop), timeKey: drop ? 'dropTime' : 'pickupTime')
            else
              Padding(
                padding: const EdgeInsetsDirectional.only(start: 6),
                child: InfoRow(context.tr('Your stop'), jStr(stop, ['name'])),
              ),
            if (pickup.isNotEmpty || dropTime.isNotEmpty)
              Padding(
                padding: const EdgeInsetsDirectional.only(start: 6, top: 4, bottom: 4),
                child: Wrap(spacing: 16, runSpacing: 4, children: [
                  if (pickup.isNotEmpty) IconWords(Icons.wb_sunny_rounded, '${context.tr('Pickup time')}: $pickup'),
                  if (dropTime.isNotEmpty) IconWords(Icons.home_rounded, '${context.tr('Drop time')}: $dropTime'),
                ]),
              ),
          ]),
        ),
      ]),
    );
  }

  Widget _pill(BuildContext context, String text, Color on, {bool strong = false}) => Container(
        padding: EdgeInsets.symmetric(horizontal: 10, vertical: context.isUrdu ? 0 : 3),
        decoration: BoxDecoration(
          color: strong ? on : on.withValues(alpha: 0.18),
          borderRadius: BorderRadius.circular(999),
        ),
        child: Text(text,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: strong ? (Theme.of(context).brightness == Brightness.dark ? const Color(0xFF0C1D19) : const Color(0xFF5C3A05)) : on,
                fontWeight: FontWeight.w700)),
      );
}

/// The last 30 days of rides as plain rows (part of the page's own scroll).
class _History extends ConsumerStatefulWidget {
  const _History({required this.studentId});
  final String studentId;
  @override
  ConsumerState<_History> createState() => _HistoryState();
}

class _HistoryState extends ConsumerState<_History> {
  List<Json>? _rows;
  bool _all = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = await ref
          .read(repoProvider)
          .fetch(ApiConstants.transportMyHistory, query: {'days': 30, if (widget.studentId.isNotEmpty) 'studentId': widget.studentId});
      if (mounted) setState(() => _rows = d.list());
    } catch (_) {
      if (mounted) setState(() => _rows = const []);
    }
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    if (rows == null) return const Shimmer(child: SkeletonBox(height: 120, radius: 20));
    if (rows.isEmpty) return FriendlyEmpty(compact: true, area: Area.marigold, picture: SpotPicture.van, message: context.tr('No trips in the last 30 days'));
    final shown = _all ? rows : rows.take(6).toList();
    return Column(children: [
      RowGroup(children: [
        for (final r in shown)
          ListRow(
            area: Area.marigold,
            icon: jStr(r, ['type']) == 'DROP' ? Icons.home_rounded : Icons.wb_sunny_rounded,
            title: '${context.dayWords(jDate(r, ['date']))} · ${context.tr(tripTypeLabel(jStr(r, ['type'])))}',
            subtitle: [jStr(r, ['stop']), fmtTime(jDate(r, ['boardedAt'])), fmtTime(jDate(r, ['droppedAt']))].where((x) => x.isNotEmpty).toSet().dots(context.isUrdu),
            chevron: false,
            trailing: StatusChip(riderLabel(jStr(r, ['status'])), tone: riderTone(jStr(r, ['status']))),
          ),
      ]),
      if (rows.length > shown.length)
        TextButton(onPressed: () => setState(() => _all = true), child: Text(context.tr('Show all {n}', {'n': rows.length}))),
    ]);
  }
}

// ── Staff: live fleet ──────────────────────────────────────────────────────

class FleetScreen extends ConsumerStatefulWidget {
  const FleetScreen({super.key});
  @override
  ConsumerState<FleetScreen> createState() => _FleetScreenState();
}

class _FleetScreenState extends ConsumerState<FleetScreen> with VanWatcher {
  final _view = GlobalKey<ResourceViewState>();

  @override
  void initState() {
    super.initState();
    startWatching();
    pollWhile(true);
  }

  @override
  void dispose() {
    stopWatching();
    super.dispose();
  }

  @override
  void onTransportChange() => _view.currentState?.reload();

  Json _pos(Json trip) {
    final live = positions[jStr(trip, ['vehicleId'])];
    return live != null && jStr(live, ['tripId']) == jStr(trip, ['tripId']) ? live : asJson(trip['last']);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('School vans'))),
      body: ResourceView(
        key: _view,
        path: ApiConstants.transportFleetLive,
        builder: (context, data, refresh) {
          final trips = jList(data.map['trips']);
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted) watchVehicles(trips.map((x) => jStr(x, ['vehicleId'])));
          });
          return ListView(padding: kPagePadding, children: [
            StatGrid([
              StatTile(
                  label: context.tr('On a trip now'),
                  value: '${jInt(data.map, ['onTrip'])}',
                  icon: Icons.sensors_rounded,
                  color: Tone.good.color(t.colorScheme)),
              StatTile(label: context.tr('Vehicles'), value: '${jInt(data.map, ['vehiclesTotal'])}', icon: Icons.directions_bus_rounded, area: Area.marigold),
            ]),
            const SizedBox(height: 12),
            if (trips.isEmpty)
              SizedBox(
                  height: 360,
                  child: FriendlyEmpty(
                      area: Area.marigold,
                      picture: SpotPicture.van,
                      title: context.tr('No van is on a trip right now'),
                      message: context.tr('When a driver starts a trip, the van appears here on the map.')))
            else ...[
              VanMap(
                height: 300,
                vans: [
                  for (final x in trips)
                    if (_pos(x).isNotEmpty)
                      VanMarker(
                          id: jStr(x, ['vehicleId']),
                          label: jStr(x, ['vehicle.name'], jStr(x, ['vehicle.plateNumber'])),
                          lat: (jNum(_pos(x), ['lat']) ?? 0).toDouble(),
                          lng: (jNum(_pos(x), ['lng']) ?? 0).toDouble()),
                ],
              ),
              const SizedBox(height: 4),
              Text(context.tr('Location is shown only while a trip is running.'), style: t.textTheme.bodySmall),
              const SizedBox(height: 8),
              for (final x in trips)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: AppCard(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        const AreaIcon.soft(Area.marigold, Icons.directions_bus_rounded, size: 44),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(jStr(x, ['vehicle.name'], jStr(x, ['vehicle.plateNumber'])), style: t.textTheme.titleSmall),
                            Text([jStr(x, ['route.name']), jStr(x, ['driver.name'])].where((e) => e.isNotEmpty).dots(context.isUrdu), style: t.textTheme.bodySmall),
                          ]),
                        ),
                        StatusChip(context.tr(tripTypeLabel(jStr(x, ['type']))), tone: Tone.info),
                      ]),
                      const SizedBox(height: 10),
                      Text(
                          context.tr('{boarded} on board · {waiting} waiting · {dropped} dropped · {absent} absent', {
                            'boarded': jInt(x, ['counts.boarded']),
                            'waiting': jInt(x, ['counts.waiting']),
                            'dropped': jInt(x, ['counts.dropped']),
                            'absent': jInt(x, ['counts.absent']),
                          }),
                          style: t.textTheme.bodyMedium),
                      if (jInt(x, ['delayMinutes']) > 0)
                        Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: StatusChip(context.tr('Running {n} min late', {'n': jInt(x, ['delayMinutes'])}), tone: Tone.warn)),
                      Text(
                          _pos(x).isEmpty
                              ? context.tr('Waiting for the first GPS position…')
                              : context.tr('Updated {when}', {'when': fmtAgo(jDate(_pos(x), ['recordedAt']), context.lang)}),
                          style: t.textTheme.bodySmall),
                      Align(
                        alignment: AlignmentDirectional.centerEnd,
                        child: TextButton(
                          style: TextButton.styleFrom(foregroundColor: Tone.bad.color(t.colorScheme), minimumSize: const Size(96, 44)),
                          onPressed: () async {
                            if (!await confirm(context, context.tr('End this trip?'),
                                message: context.tr('Parents will stop seeing the van.'), yes: context.tr('End trip'), danger: true)) {
                              return;
                            }
                            if (!context.mounted) return;
                            await guard(context, () => ref.read(actionsProvider).staffEndTrip(jStr(x, ['id'])), success: context.tr('Trip ended'));
                            await refresh();
                          },
                          child: Text(context.tr('End trip')),
                        ),
                      ),
                    ]),
                  ),
                ),
            ],
          ]);
        },
      ),
    );
  }
}
