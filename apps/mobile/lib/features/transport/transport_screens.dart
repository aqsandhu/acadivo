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
    if (!await confirm(context, context.tr('End this trip?'), message: context.tr('Parents will stop seeing the van.'), yes: context.tr('End trip'), danger: true)) return;
    final id = jStr(_trip, ['id']);
    await _run(() async {
      await ref.read(actionsProvider).endTrip(id);
      await _tracker.stop();
    }, success: done);
  }

  Future<void> _delay() async {
    final note = TextEditingController();
    var minutes = 10;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, setD) => AlertDialog(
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
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(padding: kPagePadding, children: [
        if (vehicles.isEmpty && trip.isEmpty)
          SizedBox(
            height: 420,
            child: EmptyState(message: context.tr('No vehicle is assigned to you yet. Ask the school office.'), icon: Icons.directions_bus_outlined),
          )
        else if (trip.isEmpty)
          ..._idle(context, vehicles)
        else
          ..._running(context, trip),
      ]),
    );
  }

  List<Widget> _idle(BuildContext context, List<Json> vehicles) {
    final t = Theme.of(context);
    final v = vehicles.first;
    final routes = jList(v['routes']);
    final route = routes.isEmpty ? const <String, dynamic>{} : routes.firstWhere((r) => jId(r) == _routeId, orElse: () => routes.first);
    final students = jList(route['students']);
    return [
      AppCard(
        child: Row(children: [
          Icon(Icons.directions_bus_rounded, size: 36, color: t.colorScheme.primary),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(jStr(v, ['name'], jStr(v, ['plateNumber'])), style: t.textTheme.titleMedium),
              Text(jStr(v, ['plateNumber']), textDirection: TextDirection.ltr, style: t.textTheme.bodySmall),
              if (routes.isNotEmpty) Text('${jStr(route, ['name'])} · ${context.tr('{n} students', {'n': students.length})}', style: t.textTheme.bodySmall),
            ]),
          ),
        ]),
      ),
      if (routes.length > 1) ...[
        const SizedBox(height: 10),
        AppDropdown<String>(
          decoration: InputDecoration(labelText: context.tr('Route')),
          value: jId(route),
          items: [for (final r in routes) DropdownMenuItem(value: jId(r), child: Text(jStr(r, ['name'])))],
          onChanged: (x) => setState(() => _routeId = x ?? ''),
        ),
      ],
      const SizedBox(height: 14),
      if (routes.isEmpty)
        AppCard(child: Text(context.tr('Your vehicle has no route yet. Ask the school office.')))
      else ...[
        BusyButton(
            key: const Key('start-pickup'),
            label: context.tr('Start morning pickup'),
            icon: Icons.wb_sunny_outlined,
            busy: _busy,
            onPressed: () => _start('PICKUP', routes)),
        const SizedBox(height: 10),
        BusyButton(
            key: const Key('start-drop'),
            label: context.tr('Start afternoon drop'),
            icon: Icons.home_outlined,
            busy: _busy,
            onPressed: () => _start('DROP', routes)),
        const SizedBox(height: 10),
        Text(context.tr('While a trip is running, this phone shares the van location with parents and the school. Sharing stops when you end the trip.'),
            style: t.textTheme.bodySmall),
        SectionTitle(context.tr('Stops')),
        for (final s in jList(route['stops']))
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: AppCard(
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                CircleAvatar(radius: 14, child: Text('${jInt(s, ['sequence'])}', style: const TextStyle(fontSize: 12, height: 1))),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text([jStr(s, ['name']), jStr(s, ['pickupTime'])].where((x) => x.isNotEmpty).join(' · '), style: t.textTheme.titleSmall),
                    Text(students.where((x) => jStr(x, ['stopId']) == jId(s)).map((x) => jStr(x, ['name'])).join(', '), style: t.textTheme.bodySmall),
                  ]),
                ),
              ]),
            ),
          ),
      ],
    ];
  }

  List<Widget> _running(BuildContext context, Json trip) {
    final t = Theme.of(context);
    final type = jStr(trip, ['type'], 'PICKUP');
    final track = _tracker.state.value;
    final riders = jList(trip['riders']);
    final stops = jList(trip['stops']);
    final problem = track.sharing && track.access == LocationAccess.granted ? '' : locationProblem(track.access == LocationAccess.granted ? LocationAccess.denied : track.access);
    int count(String st) => riders.where((r) => jStr(r, ['status'], 'WAITING') == st).length;
    final boarded = count('BOARDED');
    return [
      AppCard(
        color: t.colorScheme.primaryContainer.withValues(alpha: 0.45),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(Icons.sensors_rounded, color: problem.isEmpty ? AppTheme.success : AppTheme.danger),
            const SizedBox(width: 8),
            Expanded(child: Text(context.tr(tripTypeLabel(type)), style: t.textTheme.titleMedium)),
            // "On board" is what a driver counts with their eyes; the breakdown below says the rest.
            Semantics(
              key: const Key('riders-on-board'),
              label: context.tr('{n} of {total} on board', {'n': boarded, 'total': riders.length}),
              excludeSemantics: true,
              child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Text('$boarded / ${riders.length}', textDirection: TextDirection.ltr, style: t.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
                Text(context.tr('on board'), style: t.textTheme.labelSmall),
              ]),
            ),
          ]),
          const SizedBox(height: 2),
          Text(
            context.tr('{boarded} on board · {waiting} waiting · {dropped} dropped · {absent} absent', {
              'boarded': boarded,
              'waiting': count('WAITING'),
              'dropped': count('DROPPED'),
              'absent': count('ABSENT'),
            }),
            key: const Key('riders-breakdown'),
            style: t.textTheme.bodySmall,
          ),
          const SizedBox(height: 4),
          Text('${jStr(trip, ['vehicle.plateNumber'])} · ${jStr(trip, ['route.name'])} · ${fmtTime(jDate(trip, ['startedAt']))}', style: t.textTheme.bodySmall),
          const SizedBox(height: 8),
          if (problem.isEmpty)
            Text(
                key: const Key('gps-ok'),
                track.last == null
                    ? context.tr('Waiting for GPS…')
                    : track.queued > 0
                        ? context.tr('No internet: {n} positions will be sent when it is back', {'n': track.queued})
                        : context.tr('Sharing the van location with parents'),
                style: t.textTheme.bodyMedium)
          else ...[
            Text(context.tr(problem), key: const Key('gps-problem'), style: t.textTheme.bodyMedium?.copyWith(color: AppTheme.danger)),
            const SizedBox(height: 6),
            Wrap(spacing: 8, children: [
              OutlinedButton(
                  onPressed: () async {
                    await ref.read(locationSourceProvider).openSettings(track.access);
                  },
                  child: Text(context.tr('Open settings'))),
              OutlinedButton(
                  onPressed: () async {
                    await _tracker.stop();
                    await _syncTracker();
                  },
                  child: Text(context.tr('Try again'))),
            ]),
          ],
          if (jInt(trip, ['delayMinutes']) > 0)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: StatusChip(context.tr('Running {n} min late', {'n': jInt(trip, ['delayMinutes'])}), tone: Tone.warn),
            ),
        ]),
      ),
      const SizedBox(height: 10),
      Row(children: [
        Expanded(
          child: OutlinedButton.icon(
              key: const Key('report-delay'), onPressed: _busy ? null : _delay, icon: const Icon(Icons.schedule_rounded), label: Text(context.tr('Report a delay'))),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: FilledButton.icon(
              key: const Key('end-trip'),
              style: FilledButton.styleFrom(backgroundColor: AppTheme.danger),
              onPressed: _busy ? null : _end,
              icon: const Icon(Icons.stop_circle_outlined),
              label: Text(context.tr('End trip'))),
        ),
      ]),
      for (final s in stops)
        if (riders.any((r) => jStr(r, ['stopId']) == jId(s))) ...[
          SectionTitle('${jInt(s, ['sequence'])}. ${jStr(s, ['name'])}${jStr(s, [type == 'DROP' ? 'dropTime' : 'pickupTime']).isEmpty ? '' : ' · ${jStr(s, [type == 'DROP' ? 'dropTime' : 'pickupTime'])}'}'),
          for (final r in riders.where((r) => jStr(r, ['stopId']) == jId(s))) _riderCard(context, r, type),
        ],
      // Riders whose stop was removed after the trip started.
      for (final r in riders.where((r) => !stops.any((s) => jId(s) == jStr(r, ['stopId'])))) _riderCard(context, r, type),
    ];
  }

  Widget _riderCard(BuildContext context, Json r, String type) {
    final id = jStr(r, ['studentId']);
    final status = jStr(r, ['status'], 'WAITING');
    Widget btn(String label, String next, {bool primary = false, IconData? icon}) => primary
        ? FilledButton.icon(
            key: Key('rider-$id-$next'), onPressed: _busy ? null : () => _mark(id, next), icon: Icon(icon ?? Icons.check_rounded, size: 18), label: Text(context.tr(label)))
        : OutlinedButton(key: Key('rider-$id-$next'), onPressed: _busy ? null : () => _mark(id, next), child: Text(context.tr(label)));
    final actions = switch (status) {
      'WAITING' => [btn('Boarded', 'BOARDED', primary: true, icon: Icons.login_rounded), btn('Absent', 'ABSENT')],
      'BOARDED' => [btn(type == 'PICKUP' ? 'Reached school' : 'Dropped', 'DROPPED', primary: true, icon: Icons.logout_rounded), btn('Undo', 'WAITING')],
      _ => [btn('Undo', status == 'DROPPED' ? 'BOARDED' : 'WAITING')],
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AppCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Avatar(name: jStr(r, ['name']), url: jStr(r, ['avatar']), radius: 18),
            const SizedBox(width: 10),
            Expanded(child: Text(jStr(r, ['name']), style: Theme.of(context).textTheme.titleSmall)),
            StatusChip(riderLabel(status), tone: riderTone(status)),
          ]),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: actions),
        ]),
      ),
    );
  }
}

/// "My van" for the driver as a pushed screen (More menu).
class DriverTripScreen extends StatelessWidget {
  const DriverTripScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(appBar: AppBar(title: Text(context.tr('My van'))), body: const DriverTripView());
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
      appBar: AppBar(title: Text(title)),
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
                height: 420,
                child: EmptyState(
                    message: context.tr('No school van is set up for this student. If they use the van, ask the school office to add them to a route.'),
                    icon: Icons.directions_bus_outlined),
              ),
            ]);
          }
          return ListView(padding: kPagePadding, children: [
            for (final r in rows) _VanCard(row: r, live: positions[jStr(r, ['vehicle.id'])]),
            SectionTitle(context.tr('Recent trips')),
            _History(studentId: widget.studentId),
          ]);
        },
      ),
    );
  }
}

class _VanCard extends StatelessWidget {
  const _VanCard({required this.row, this.live});
  final Json row;
  final Json? live;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final trip = asJson(row['activeTrip']);
    final stop = asJson(row['stop']);
    final phone = jStr(row, ['driver.phone']);
    final livePos = live != null && jStr(live, ['tripId']) == jStr(trip, ['tripId']) ? live! : asJson(trip['last']);
    final minutes = etaMinutes(jNum(trip, ['eta.etaSeconds']));
    final van = jStr(row, ['vehicle.name'], jStr(row, ['vehicle.plateNumber']));
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: AppCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text(jStr(row, ['route.name']), style: t.textTheme.titleMedium)),
            if (trip.isNotEmpty) StatusChip(context.tr('Live'), tone: Tone.good),
          ]),
          InfoRow(context.tr('Your stop'), jStr(stop, ['name'])),
          if (jStr(stop, ['pickupTime']).isNotEmpty) InfoRow(context.tr('Pickup time'), jStr(stop, ['pickupTime'])),
          if (jStr(stop, ['dropTime']).isNotEmpty) InfoRow(context.tr('Drop time'), jStr(stop, ['dropTime'])),
          if (van.isNotEmpty) InfoRow(context.tr('Van'), '$van · ${jStr(row, ['vehicle.plateNumber'])}'),
          if (jStr(row, ['driver.name']).isNotEmpty) InfoRow(context.tr('Driver'), jStr(row, ['driver.name'])),
          if (phone.isNotEmpty)
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                  key: const Key('call-driver'),
                  onPressed: () => launchUrl(Uri(scheme: 'tel', path: phone)),
                  icon: const Icon(Icons.call_outlined),
                  label: Text(context.tr('Call the driver'))),
            ),
          const Divider(height: 22),
          if (trip.isEmpty) ...[
            Row(children: [
              Icon(Icons.location_off_outlined, color: t.colorScheme.onSurfaceVariant),
              const SizedBox(width: 8),
              Expanded(child: Text(context.tr('The van is not on a trip right now'), style: t.textTheme.titleSmall)),
            ]),
            const SizedBox(height: 4),
            Text(context.tr('You will get a notification when the trip starts. The map shows the van only during a trip.'), style: t.textTheme.bodySmall),
          ] else ...[
            Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
              StatusChip(context.tr(tripTypeLabel(jStr(trip, ['type']))), tone: Tone.info),
              if (jStr(trip, ['riderStatus']).isNotEmpty) StatusChip(riderLabel(jStr(trip, ['riderStatus'])), tone: riderTone(jStr(trip, ['riderStatus']))),
              if (jInt(trip, ['delayMinutes']) > 0) StatusChip(context.tr('Running {n} min late', {'n': jInt(trip, ['delayMinutes'])}), tone: Tone.warn),
            ]),
            if (minutes != null) ...[
              const SizedBox(height: 8),
              Text(context.tr('About {n} min to your stop', {'n': minutes}), key: const Key('eta'), style: t.textTheme.titleMedium),
              Text(context.tr('{km} km away', {'km': kmLabel(jNum(trip, ['eta.distanceMeters']))}), style: t.textTheme.bodySmall),
            ],
            if (jStr(trip, ['delayNote']).isNotEmpty) Text(jStr(trip, ['delayNote']), style: t.textTheme.bodySmall),
            const SizedBox(height: 10),
            VanMap(
              stops: jList(row['route'], ['stops']),
              highlightStopId: jId(stop),
              vans: [
                if (livePos.isNotEmpty)
                  VanMarker(id: jStr(row, ['vehicle.id']), label: van, lat: (jNum(livePos, ['lat']) ?? 0).toDouble(), lng: (jNum(livePos, ['lng']) ?? 0).toDouble()),
              ],
            ),
            const SizedBox(height: 6),
            Text(
                livePos.isEmpty
                    ? context.tr('Waiting for the first GPS position…')
                    : context.tr('Updated {when}', {'when': fmtAgo(jDate(livePos, ['recordedAt']), context.lang)}),
                style: t.textTheme.bodySmall),
          ],
        ]),
      ),
    );
  }
}

class _History extends StatelessWidget {
  const _History({required this.studentId});
  final String studentId;
  @override
  Widget build(BuildContext context) => SizedBox(
        height: 360,
        child: ResourceView(
          path: ApiConstants.transportMyHistory,
          query: {'days': 30, if (studentId.isNotEmpty) 'studentId': studentId},
          builder: (context, data, _) {
            final rows = data.list();
            if (rows.isEmpty) return ListView(children: [EmptyState(message: context.tr('No trips in the last 30 days'), icon: Icons.history_rounded)]);
            return ListView(children: [
              for (final r in rows)
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  title: Text('${fmtDate(jDate(r, ['date']), context.lang)} · ${context.tr(tripTypeLabel(jStr(r, ['type'])))}'),
                  subtitle: Text([jStr(r, ['stop']), fmtTime(jDate(r, ['boardedAt'])), fmtTime(jDate(r, ['droppedAt']))].where((x) => x.isNotEmpty).join(' · ')),
                  trailing: StatusChip(riderLabel(jStr(r, ['status'])), tone: riderTone(jStr(r, ['status']))),
                ),
            ]);
          },
        ),
      );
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
      appBar: AppBar(title: Text(context.tr('School vans'))),
      body: ResourceView(
        key: _view,
        path: ApiConstants.transportFleetLive,
        builder: (context, data, refresh) {
          final trips = jList(data.map['trips']);
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted) watchVehicles(trips.map((x) => jStr(x, ['vehicleId'])));
          });
          return ListView(padding: kPagePadding, children: [
            Row(children: [
              Expanded(child: StatTile(label: context.tr('On a trip now'), value: '${jInt(data.map, ['onTrip'])}', icon: Icons.sensors_rounded, color: AppTheme.success)),
              const SizedBox(width: 10),
              Expanded(child: StatTile(label: context.tr('Vehicles'), value: '${jInt(data.map, ['vehiclesTotal'])}', icon: Icons.directions_bus_outlined, color: AppTheme.info)),
            ]),
            const SizedBox(height: 12),
            if (trips.isEmpty)
              SizedBox(height: 320, child: EmptyState(message: context.tr('No van is on a trip right now'), icon: Icons.directions_bus_outlined))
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
                        Expanded(child: Text(jStr(x, ['vehicle.name'], jStr(x, ['vehicle.plateNumber'])), style: t.textTheme.titleSmall)),
                        StatusChip(context.tr(tripTypeLabel(jStr(x, ['type']))), tone: Tone.info),
                      ]),
                      Text([jStr(x, ['route.name']), jStr(x, ['driver.name'])].where((e) => e.isNotEmpty).join(' · '), style: t.textTheme.bodySmall),
                      const SizedBox(height: 4),
                      Text(context.tr('{boarded} on board · {waiting} waiting · {dropped} dropped · {absent} absent', {
                        'boarded': jInt(x, ['counts.boarded']),
                        'waiting': jInt(x, ['counts.waiting']),
                        'dropped': jInt(x, ['counts.dropped']),
                        'absent': jInt(x, ['counts.absent']),
                      })),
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
