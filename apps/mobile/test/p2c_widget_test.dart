import 'dart:async';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/constants/shared_contract.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/core/location.dart';
import 'package:acadivo/core/realtime.dart';
import 'package:acadivo/features/alumni/alumni_screens.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/features/transport/transport_screens.dart';
import 'package:acadivo/features/transport/van_map.dart';
import 'package:acadivo/models/user.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

class _SignedIn extends ConsumerStatefulWidget {
  const _SignedIn({required this.child});
  final Widget child;
  @override
  ConsumerState<_SignedIn> createState() => _SignedInState();
}

class _SignedInState extends ConsumerState<_SignedIn> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(authProvider.notifier).login('X', 'Secret123'));
  }

  @override
  Widget build(BuildContext context) => ref.watch(authProvider).isSignedIn ? widget.child : const SizedBox.shrink();
}

typedef _Route = (int, Object?) Function(RequestOptions r);

FakeAdapter _adapter(String role, Map<String, _Route> routes) => FakeAdapter((r) {
      if (r.path == ApiConstants.login) return (200, ok(loginPayload(role)));
      final h = routes['${r.method} ${r.path}'];
      if (h != null) return h(r);
      return (200, ok(<String, dynamic>{}));
    });

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
  await tester.pumpAndSettle();
}

Future<void> _tall(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1080, 5200);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

/// GPS for tests: the test decides the permission and pushes positions.
class FakeLocation implements LocationSource {
  FakeLocation([this.access = LocationAccess.granted]);
  LocationAccess access;
  final points = StreamController<GeoPoint>.broadcast();
  int asked = 0;
  final opened = <LocationAccess>[];

  @override
  Future<LocationAccess> ensureAccess() async {
    asked++;
    return access;
  }

  @override
  Stream<GeoPoint> positions({required String title, required String text}) => points.stream;

  @override
  Future<void> openSettings(LocationAccess reason) async => opened.add(reason);
}

GeoPoint _p(double lat, {double speed = 8, DateTime? at}) => GeoPoint(lat: lat, lng: 74.3, speed: speed, heading: 90, accuracy: 5, at: at ?? DateTime.utc(2026, 12, 22, 7));

const _stops = [
  {'id': 'st1', 'name': 'Model Town C Block', 'lat': 31.4805, 'lng': 74.3239, 'sequence': 1, 'pickupTime': '07:00', 'dropTime': '14:30'},
  {'id': 'st2', 'name': 'Faisal Town Chowk', 'lat': 31.4699, 'lng': 74.3061, 'sequence': 2, 'pickupTime': '07:10', 'dropTime': '14:20'},
];

Json _driverHome({Json? trip}) => {
      'vehicles': [
        {
          'id': 'v1',
          'plateNumber': 'LEA 1234',
          'name': 'Van 1',
          'capacity': 12,
          'routes': [
            {
              'id': 'r1',
              'name': 'Model Town route',
              'stops': _stops,
              'students': [
                {'studentId': 's1', 'name': 'Ali Raza', 'avatar': null, 'stopId': 'st1'},
                {'studentId': 's2', 'name': 'Sara Raza', 'avatar': null, 'stopId': 'st2'},
              ],
            },
          ],
        },
      ],
      'activeTrip': trip,
    };

Json _trip({String s1 = 'WAITING', String s2 = 'WAITING', int delay = 0}) => {
      'id': 't1',
      'tripId': 't1',
      'vehicleId': 'v1',
      'routeId': 'r1',
      'type': 'PICKUP',
      'status': 'ACTIVE',
      'startedAt': '2026-12-22T02:00:00.000Z',
      'delayMinutes': delay,
      'vehicle': {'id': 'v1', 'plateNumber': 'LEA 1234', 'name': 'Van 1'},
      'route': {'id': 'r1', 'name': 'Model Town route'},
      'stops': _stops,
      'riders': [
        {'studentId': 's1', 'name': 'Ali Raza', 'stopId': 'st1', 'status': s1},
        {'studentId': 's2', 'name': 'Sara Raza', 'stopId': 'st2', 'status': s2},
      ],
    };

void main() {
  setUp(() => debugDisableMapTiles = true);

  group('roles', () {
    test('DRIVER and ALUMNI are known roles with their own narrow feature lists', () {
      expect(UserRole.fromApi('DRIVER'), UserRole.driver);
      expect(UserRole.fromApi('alumni'), UserRole.alumni);
      expect(IdPrefixes.roleOf('DRV-LHR001-0003'), RoleNames.driver);
      expect(IdPrefixes.roleOf('alm-lhr001-0123'), RoleNames.alumni);
      List<String> ids(String role) => featuresFor(AppUser.fromJson(userJson(role)), child: const {'id': 'c1', 'firstName': 'Ali'}).map((f) => f.id).toList();
      expect(ids('DRIVER'), ['my-van']);
      expect(ids('ALUMNI'), ['alumni-feed', 'alumni-directory', 'alumni-jobs', 'alumni-mentorship', 'alumni-profile']);
      // nothing from school life leaks into the narrow roles
      for (final role in ['DRIVER', 'ALUMNI']) {
        expect(ids(role).any((id) => const ['homework', 'fees', 'attendance', 'results', 'notices', 'people', 'notify'].contains(id)), isFalse, reason: role);
      }
      expect(ids('STUDENT'), containsAll(['transport', 'alumni']));
      expect(ids('PARENT'), contains('transport'));
      expect(ids('PARENT'), isNot(contains('alumni')));
      expect(ids('PRINCIPAL'), containsAll(['transport', 'alumni']));
      expect(ids('ADMIN'), containsAll(['transport', 'alumni']));
      expect(ids('TEACHER').any((id) => id == 'transport' || id == 'alumni'), isFalse);
    });

    test('socket event names match the server', () {
      expect(SocketEvents.transportSubscribe, 'transport:subscribe');
      expect(SocketEvents.transportLocation, 'transport:location');
      expect(SocketEvents.transportTrip, 'transport:trip');
      expect(SocketEvents.transportRider, 'transport:rider');
      expect(NotificationTypes.all, contains('TRANSPORT'));
      expect(ApiConstants.transportTripRider('t 1', 's1'), '/transport/driver/trips/t 1/riders/s1');
    });
  });

  group('TripTracker (the driver phone shares GPS only during a trip)', () {
    late FakeLocation gps;
    late List<(String, List<Json>)> sent;
    late DateTime now;
    Object? failWith;
    late TripTracker tracker;

    setUp(() {
      gps = FakeLocation();
      sent = [];
      failWith = null;
      now = DateTime.utc(2026, 12, 22, 7);
      tracker = TripTracker(
        source: gps,
        clock: () => now,
        send: (trip, points) async {
          if (failWith != null) throw failWith!;
          sent.add((trip, points));
        },
      );
    });
    tearDown(() => tracker.dispose());

    Future<void> tick() => Future<void>.delayed(Duration.zero);

    test('permission denied: nothing is shared, the reason is kept for the screen', () async {
      for (final a in [LocationAccess.denied, LocationAccess.deniedForever, LocationAccess.serviceOff]) {
        gps.access = a;
        expect(await tracker.start('t1', title: 'x', text: 'y'), a);
        expect(tracker.state.value.sharing, isFalse);
        expect(tracker.state.value.access, a);
        gps.points.add(_p(31.5));
        await tick();
        expect(sent, isEmpty);
      }
    });

    test('sends the first point at once, then every 12 s while moving and every 30 s when slow', () async {
      expect(await tracker.start('t1', title: 'x', text: 'y'), LocationAccess.granted);
      gps.points.add(_p(31.50));
      await tick();
      expect(sent, hasLength(1));
      expect(sent.first.$1, 't1');
      expect(sent.first.$2.single, containsPair('lat', 31.5));
      expect(sent.first.$2.single.keys, containsAll(['lng', 'speed', 'heading', 'accuracy', 'recordedAt']));

      now = now.add(const Duration(seconds: 5));
      gps.points.add(_p(31.51));
      await tick();
      expect(sent, hasLength(1), reason: 'too soon');

      now = now.add(const Duration(seconds: 8)); // 13 s since the last send, moving
      gps.points.add(_p(31.52));
      await tick();
      expect(sent, hasLength(2));

      now = now.add(const Duration(seconds: 20)); // slow: needs 30 s
      gps.points.add(_p(31.53, speed: 0.2));
      await tick();
      expect(sent, hasLength(2));
      now = now.add(const Duration(seconds: 11));
      gps.points.add(_p(31.53, speed: 0.2));
      await tick();
      expect(sent, hasLength(3));
      expect(tracker.intervalFor(_p(1, speed: 9)), TripTracker.movingInterval);
      expect(tracker.intervalFor(_p(1, speed: 0)), TripTracker.slowInterval);
    });

    test('no internet: points wait (max 60) and go out as one batch', () async {
      await tracker.start('t1', title: 'x', text: 'y');
      failWith = ApiException('offline', isNetwork: true);
      for (var i = 0; i < 70; i++) {
        now = now.add(const Duration(seconds: 13));
        gps.points.add(_p(31.5 + i / 1000));
        await tick();
      }
      expect(sent, isEmpty);
      expect(tracker.state.value.queued, TripTracker.maxQueued);
      failWith = null;
      await tracker.flush();
      expect(sent.single.$2, hasLength(TripTracker.maxQueued));
      expect(tracker.state.value.queued, 0);
    });

    test('the trip was ended elsewhere (409): sharing stops by itself', () async {
      await tracker.start('t1', title: 'x', text: 'y');
      failWith = ApiException('This trip has ended', statusCode: 409, code: 'TRIP_NOT_ACTIVE');
      gps.points.add(_p(31.5));
      await tick();
      await tick();
      expect(tracker.state.value.sharing, isFalse);
      expect(tracker.state.value.tripEnded, isTrue);
      failWith = null;
      gps.points.add(_p(31.6));
      await tick();
      expect(sent, isEmpty);
    });

    test('stop() ends sharing; a rejected point is dropped without stopping the trip', () async {
      await tracker.start('t1', title: 'x', text: 'y');
      failWith = ApiException('bad clock', statusCode: 400);
      gps.points.add(_p(31.5));
      await tick();
      await tick();
      expect(tracker.state.value.sharing, isTrue);
      expect(tracker.state.value.queued, 0);
      await tracker.stop();
      expect(tracker.state.value.sharing, isFalse);
      failWith = null;
      gps.points.add(_p(31.6));
      await tick();
      expect(sent, isEmpty);
    });

    test('points are sent in the shape the API validates', () {
      final j = GeoPoint(lat: 31.5, lng: 74.3, speed: 150, heading: 400, accuracy: -1, at: DateTime.utc(2026, 12, 22, 7)).toJson();
      expect(j['speed'], 70); // clamped to the API maximum
      expect(j.containsKey('heading'), isFalse);
      expect(j.containsKey('accuracy'), isFalse);
      expect(j['recordedAt'], '2026-12-22T07:00:00.000Z');
    });
  });

  group('driver screen', () {
    testWidgets('start a pickup, share GPS, mark boarding, report a delay, end the trip', (tester) async {
      await _tall(tester);
      final gps = FakeLocation();
      Json? trip;
      final adapter = _adapter('DRIVER', {
        'GET ${ApiConstants.transportDriverHome}': (_) => (200, ok(_driverHome(trip: trip))),
        'POST ${ApiConstants.transportDriverTrips}': (r) {
          trip = _trip();
          return (201, ok(trip));
        },
        'POST ${ApiConstants.transportTripRider('t1', 's1')}': (r) {
          trip = _trip(s1: (r.data as Map)['status'] as String);
          return (200, ok({'status': (r.data as Map)['status']}));
        },
        'POST ${ApiConstants.transportTripDelay('t1')}': (r) {
          trip = _trip(s1: 'BOARDED', delay: (r.data as Map)['minutes'] as int);
          return (200, ok({'notified': 1}));
        },
        'POST ${ApiConstants.transportDriverTripEnd('t1')}': (_) {
          trip = null;
          return (200, ok({'status': 'COMPLETED'}));
        },
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: Scaffold(body: DriverTripView())), adapter: adapter, overrides: [locationSourceProvider.overrideWithValue(gps)]));
      await _settle(tester);

      // No trip: the plan and the two start buttons; GPS has not been asked for.
      expect(find.text('Van 1'), findsOneWidget);
      expect(find.text('Model Town C Block'), findsOneWidget);
      expect(find.textContaining('7:00 AM'), findsWidgets);
      expect(find.text('Ali Raza'), findsOneWidget);
      expect(gps.asked, 0);

      await tester.tap(find.byKey(const Key('start-pickup')));
      await _settle(tester);
      expect((adapter.to(ApiConstants.transportDriverTrips).single.data as Map)['type'], 'PICKUP');
      expect(gps.asked, 1);
      expect(find.text('Morning pickup'), findsOneWidget);
      expect(find.text('Waiting for GPS…'), findsOneWidget);
      // The counter says how many are on board now (not how many are finished).
      expect(find.text('0 / 2'), findsOneWidget);
      expect(find.text('0 on board · 2 waiting · 0 dropped · 0 absent'), findsOneWidget);

      gps.points.add(_p(31.5));
      await _settle(tester);
      expect(find.text('Sharing the van location with parents'), findsOneWidget);
      final posted = adapter.to(ApiConstants.transportTripLocation('t1')).single.data as Map;
      expect(posted['lat'], 31.5);

      await tester.tap(find.byKey(const Key('rider-s1-BOARDED')));
      await _settle(tester);
      expect((adapter.to(ApiConstants.transportTripRider('t1', 's1')).single.data as Map)['status'], 'BOARDED');
      expect(find.text('On board'), findsOneWidget);
      expect(find.byKey(const Key('rider-s1-DROPPED')), findsOneWidget);
      expect(find.text('1 / 2'), findsOneWidget);
      expect(find.text('1 on board · 1 waiting · 0 dropped · 0 absent'), findsOneWidget);

      // The "saved" toast floats over the bottom bar for a few seconds; wait until it has gone.
      await tester.pump(const Duration(seconds: 5));
      await _settle(tester);
      await tester.tap(find.byKey(const Key('report-delay')));
      await _settle(tester);
      await tester.tap(find.text('15 min'));
      await tester.tap(find.text('Tell parents'));
      await _settle(tester);
      expect((adapter.to(ApiConstants.transportTripDelay('t1')).single.data as Map)['minutes'], 15);
      expect(find.text('Running 15 min late'), findsOneWidget);

      await tester.pump(const Duration(seconds: 5));
      await _settle(tester);
      await tester.tap(find.byKey(const Key('end-trip')));
      await _settle(tester);
      await tester.tap(find.widgetWithText(FilledButton, 'End trip').last);
      await _settle(tester);
      expect(adapter.to(ApiConstants.transportDriverTripEnd('t1')), hasLength(1));
      expect(find.byKey(const Key('start-pickup')), findsOneWidget);
      // After the trip nothing more is shared.
      gps.points.add(_p(31.9));
      await _settle(tester);
      expect(adapter.to(ApiConstants.transportTripLocation('t1')), hasLength(1));
    });

    testWidgets('location not allowed: the trip still runs and the driver is told why (Urdu)', (tester) async {
      await _tall(tester);
      final gps = FakeLocation(LocationAccess.deniedForever);
      final adapter = _adapter('DRIVER', {
        'GET ${ApiConstants.transportDriverHome}': (_) => (200, ok(_driverHome(trip: _trip()))),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: Scaffold(body: DriverTripView())),
          adapter: adapter, locale: const Locale('ur'), overrides: [locationSourceProvider.overrideWithValue(gps)]));
      await _settle(tester);
      expect(find.byKey(const Key('gps-problem')), findsOneWidget);
      expect(find.textContaining('لوکیشن کی اجازت نہیں'), findsOneWidget);
      expect(find.byKey(const Key('rider-s1-BOARDED')), findsOneWidget); // boarding still works
      await tester.tap(find.text('سیٹنگز کھولیں'));
      await _settle(tester);
      expect(gps.opened, [LocationAccess.deniedForever]);
      expect(adapter.requests.where((r) => r.path.contains('/location')), isEmpty);
    });

    testWidgets('no vehicle yet', (tester) async {
      final adapter = _adapter('DRIVER', {
        'GET ${ApiConstants.transportDriverHome}': (_) => (200, ok({'vehicles': <dynamic>[], 'activeTrip': null})),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: Scaffold(body: DriverTripView())), adapter: adapter, overrides: [locationSourceProvider.overrideWithValue(FakeLocation())]));
      await _settle(tester);
      expect(find.text('No vehicle is assigned to you yet. Ask the school office.'), findsOneWidget);
    });
  });

  group('the school van for a family', () {
    Json row(Json? trip) => {
          'studentId': 'kid-1',
          'studentName': 'Ali Raza',
          'route': {'id': 'r1', 'name': 'Model Town route', 'stops': _stops},
          'stop': _stops.first,
          'vehicle': {'id': 'v1', 'plateNumber': 'LEA 1234', 'name': 'Van 1'},
          'driver': {'name': 'Rashid Driver', 'phone': '+923001234567'},
          'activeTrip': trip,
        };

    testWidgets('outside a trip there is no map — only the plan and the driver', (tester) async {
      await _tall(tester);
      final adapter = _adapter('PARENT', {
        'GET ${ApiConstants.transportMy}': (_) => (200, ok([row(null), {...row(null), 'studentId': 'kid-2', 'route': {'id': 'r9', 'name': 'Other child route', 'stops': _stops}}])),
        'GET ${ApiConstants.transportMyHistory}': (_) => (200, ok(<dynamic>[])),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: FamilyVanScreen(studentId: 'kid-1', childName: 'Ali')), adapter: adapter));
      await _settle(tester);
      expect(find.text('School van · Ali'), findsOneWidget);
      expect(find.text('Model Town route'), findsOneWidget);
      expect(find.text('Other child route'), findsNothing); // only the selected child
      expect(find.text('The van is not on a trip right now'), findsOneWidget);
      expect(find.byType(VanMap), findsNothing);
      expect(find.byKey(const Key('call-driver')), findsOneWidget);
      expect(find.text('No trips in the last 30 days'), findsOneWidget);
      expect(adapter.to(ApiConstants.transportMyHistory).first.queryParameters['studentId'], 'kid-1');
    });

    testWidgets('during a trip: ETA, status, delay, the map — and the van moves with live events', (tester) async {
      await _tall(tester);
      final trip = {
        'tripId': 't1',
        'vehicleId': 'v1',
        'type': 'PICKUP',
        'status': 'ACTIVE',
        'delayMinutes': 10,
        'delayNote': 'Traffic at Kalma Chowk',
        'riderStatus': 'WAITING',
        'last': {'vehicleId': 'v1', 'tripId': 't1', 'lat': 31.5, 'lng': 74.33, 'recordedAt': DateTime.now().toUtc().toIso8601String()},
        'eta': {'distanceMeters': 2600, 'etaSeconds': 400},
      };
      final adapter = _adapter('PARENT', {
        'GET ${ApiConstants.transportMy}': (_) => (200, ok([row(trip)])),
        'GET ${ApiConstants.transportMyHistory}': (_) => (200, ok(<dynamic>[])),
      });
      late FakeRealtime rt;
      await tester.pumpWidget(testApp(const _SignedIn(child: FamilyVanScreen(studentId: 'kid-1')),
          adapter: adapter, overrides: [realtimeProvider.overrideWith((ref) => rt = FakeRealtime())]));
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.byKey(const Key('eta')), findsOneWidget);
      expect(find.text('About 7 minutes away'), findsOneWidget);
      expect(find.textContaining('2.6 km away'), findsOneWidget);
      expect(find.text('Running 10 min late'), findsOneWidget);
      expect(find.text('Traffic at Kalma Chowk'), findsOneWidget);
      expect(find.text('Waiting'), findsOneWidget);
      expect(find.byType(VanMap), findsOneWidget);
      VanMap map() => tester.widget<VanMap>(find.byType(VanMap));
      expect(map().vans.single.lat, 31.5);
      expect(map().highlightStopId, 'st1');

      // A position for another van is ignored; this van's moves the marker.
      rt.emitLocal(SocketEvents.transportLocation, {'vehicleId': 'other', 'tripId': 't9', 'lat': 10.0, 'lng': 10.0});
      rt.emitLocal(SocketEvents.transportLocation, {'vehicleId': 'v1', 'tripId': 't1', 'lat': 31.49, 'lng': 74.325, 'recordedAt': DateTime.now().toUtc().toIso8601String()});
      await tester.pump(const Duration(milliseconds: 100));
      expect(map().vans.single.lat, 31.49);

      // Leaving the screen stops the 20 s refresh.
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(seconds: 1));
    });
  });

  group('alumni', () {
    test('only https links open', () {
      expect(safeHttps('https://www.linkedin.com/in/a'), isNotNull);
      for (final bad in ['http://www.linkedin.com/in/a', 'javascript:alert(1)', 'https://u:p@evil.example', 'ftp://x', '', 'not a link']) {
        expect(safeHttps(bad), isNull, reason: bad);
      }
    });

    testWidgets('a directory card shows exactly what the alumnus shared', (tester) async {
      final adapter = _adapter('ALUMNI', {
        'GET ${ApiConstants.alumniDirectory}': (_) => (
              200,
              ok([
                {'id': 'a1', 'name': 'Ayesha Malik', 'batchYear': 2024, 'currentCity': 'Karachi', 'occupation': null, 'organization': null, 'university': null, 'linkedinUrl': 'http://insecure.example', 'mentorshipOptIn': false},
              ], meta: {'page': 1, 'limit': 20, 'total': 1, 'totalPages': 1})
            ),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: AlumniDirectoryScreen()), adapter: adapter));
      await _settle(tester);
      expect(find.text('Ayesha Malik'), findsOneWidget);
      expect(find.text('Batch of 2024'), findsOneWidget);
      expect(find.text('Karachi'), findsOneWidget);
      expect(find.text('LinkedIn'), findsNothing); // not https → no button
      await tester.enterText(find.byKey(const Key('directory-search')), 'ayesh');
      await tester.testTextInput.receiveAction(TextInputAction.search);
      await _settle(tester);
      expect(adapter.to(ApiConstants.alumniDirectory).last.queryParameters['q'], 'ayesh');
    });

    testWidgets('profile: nothing is public by default; saving sends the switches', (tester) async {
      await _tall(tester);
      Json profile = {
        'id': 'a1',
        'uniqueId': 'ALM-LHR001-0123',
        'formerStudentId': 'STD-LHR001-0123',
        'name': 'Ayesha Malik',
        'batchYear': 2024,
        'currentCity': 'Karachi',
        'privacy': {'showInDirectory': false, 'showCity': false, 'showOccupation': false, 'showOrganization': false, 'showUniversity': false, 'showLinkedin': false},
        'mentorshipOptIn': false,
      };
      final adapter = _adapter('ALUMNI', {
        'GET ${ApiConstants.alumniMe}': (_) => (200, ok(profile)),
        'PUT ${ApiConstants.alumniMe}': (r) => (200, ok(profile)),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: AlumniProfileScreen()), adapter: adapter));
      await _settle(tester);
      expect(find.textContaining('ALM-LHR001-0123'), findsOneWidget);
      SwitchListTile sw(String k) => tester.widget<SwitchListTile>(find.byKey(Key('switch-$k')));
      expect(sw('showInDirectory').value, isFalse);
      expect(sw('showCity').onChanged, isNull, reason: 'details cannot be shown while not listed');

      await tester.enterText(find.byKey(const Key('profile-linkedinUrl')), 'http://linkedin.com/in/ayesha');
      await tester.tap(find.byKey(const Key('profile-save')));
      await _settle(tester);
      expect(adapter.requests.where((r) => r.method == 'PUT'), isEmpty);
      expect(find.text('Must start with https:// and be on linkedin.com'), findsWidgets);

      await tester.enterText(find.byKey(const Key('profile-linkedinUrl')), 'https://www.linkedin.com/in/ayesha');
      await tester.tap(find.byKey(const Key('switch-showInDirectory')));
      await tester.pump();
      await tester.tap(find.byKey(const Key('switch-showCity')));
      await tester.pump();
      await tester.tap(find.byKey(const Key('profile-save')));
      await _settle(tester);
      final body = adapter.requests.firstWhere((r) => r.method == 'PUT').data as Map;
      expect(body['showInDirectory'], isTrue);
      expect(body['showCity'], isTrue);
      expect(body['showOccupation'], isFalse);
      expect(body['linkedinUrl'], 'https://www.linkedin.com/in/ayesha');
      expect(body['occupation'], isNull); // empty text is cleared, not sent as ""
      expect(body['currentCity'], 'Karachi');
    });

    testWidgets('an alumnus answers an event invitation', (tester) async {
      await _tall(tester);
      final adapter = _adapter('ALUMNI', {
        'GET ${ApiConstants.alumniPosts}': (r) => (
              200,
              ok(r.queryParameters['kind'] == 'EVENT'
                  ? [
                      {'id': 'p1', 'kind': 'EVENT', 'status': 'APPROVED', 'title': 'Reunion 2027', 'content': 'Dinner at the school lawn', 'eventAt': '2027-03-14T14:00:00Z', 'goingCount': 4, 'commentCount': 2, 'myRsvp': null, 'author': {'name': 'Principal'}},
                    ]
                  : <dynamic>[], meta: {'page': 1, 'limit': 15, 'total': 1, 'totalPages': 1})
            ),
        'POST ${ApiConstants.alumniPostRsvp('p1')}': (_) => (200, ok({'myRsvp': 'GOING', 'goingCount': 5})),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: AlumniFeedScreen()), adapter: adapter));
      await _settle(tester);
      expect(find.text('Reunion 2027'), findsOneWidget);
      expect(find.text('4 going'), findsOneWidget);
      await tester.tap(find.byKey(const Key('rsvp-p1-GOING')));
      await _settle(tester);
      expect((adapter.to(ApiConstants.alumniPostRsvp('p1')).single.data as Map)['status'], 'GOING');
    });

    testWidgets('a student asks a mentor; the request goes to the school first', (tester) async {
      await _tall(tester);
      final adapter = _adapter('STUDENT', {
        'GET ${ApiConstants.alumniMentors}': (_) => (
              200,
              ok([
                {'id': 'm1', 'name': 'Ayesha Malik', 'batchYear': 2023, 'mentorshipOptIn': true, 'mentorshipTopics': 'Computer science'},
              ], meta: {'page': 1, 'limit': 20, 'total': 1, 'totalPages': 1})
            ),
        'POST ${ApiConstants.alumniRequests}': (_) => (201, ok({'id': 'r1', 'status': 'PENDING_ADMIN'})),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: StudentAlumniScreen()), adapter: adapter));
      await _settle(tester);
      expect(find.textContaining('Computer science'), findsOneWidget);
      await tester.tap(find.byKey(const Key('ask-m1')));
      await _settle(tester);
      expect(find.text('Ask Ayesha Malik for guidance'), findsOneWidget);
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), 'Admissions');
      await tester.enterText(fields.at(1), 'How should I prepare for the entry test?');
      await tester.tap(find.text('Send request'));
      await _settle(tester);
      final body = adapter.to(ApiConstants.alumniRequests).firstWhere((r) => r.method == 'POST').data as Map;
      expect(body, {'mentorId': 'm1', 'topic': 'Admissions', 'message': 'How should I prepare for the entry test?'});
    });

    testWidgets('staff approve a mentorship request with a note', (tester) async {
      await _tall(tester);
      final adapter = _adapter('ADMIN', {
        'GET ${ApiConstants.alumniPosts}': (_) => (200, ok(<dynamic>[], meta: {'page': 1, 'limit': 15, 'total': 0, 'totalPages': 1})),
        'GET ${ApiConstants.alumniRequests}': (_) => (
              200,
              ok([
                {'id': 'r1', 'topic': 'Medical college', 'message': 'How did you prepare?', 'status': 'PENDING_ADMIN', 'student': {'id': 's1', 'name': 'Usman Malik', 'className': 'Class 10'}, 'mentor': {'id': 'm1', 'name': 'Ayesha Malik'}},
              ], meta: {'page': 1, 'limit': 20, 'total': 1, 'totalPages': 1})
            ),
        'POST ${ApiConstants.alumniRequestDecide('r1')}': (_) => (200, ok({'status': 'PENDING_MENTOR'})),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: AlumniReviewScreen()), adapter: adapter));
      await _settle(tester);
      expect(find.text('Nothing is waiting for review'), findsOneWidget);
      await tester.tap(find.text('Mentorship requests'));
      await _settle(tester);
      expect(find.text('Medical college'), findsOneWidget);
      expect(find.textContaining('From Usman Malik · Class 10'), findsOneWidget);
      await tester.tap(find.byKey(const Key('approve-request-r1')));
      await _settle(tester);
      await tester.enterText(find.byKey(const Key('note-field')), 'Good question');
      await tester.tap(find.byKey(const Key('note-ok')));
      await _settle(tester);
      expect(adapter.to(ApiConstants.alumniRequestDecide('r1')).single.data, {'decision': 'APPROVE', 'note': 'Good question'});
    });
  });
}
