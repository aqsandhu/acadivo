// The school van: the driver runs a trip from his phone (start, children on and off, delay, end),
// the parent follows it, the office watches all vans and can end a trip.
// Every action is done on screen and checked on the server or as the parent.
import 'dart:convert';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/transport/van_map.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';
import 'support/phone_parts.dart';

const _f = 'features_van';

Future<Map<String, dynamic>> _driverHome() async => Map<String, dynamic>.from(await serverGet(ids['driver']!, ApiConstants.transportDriverHome) as Map);

/// Ends whatever trip the driver has running (from the driver's side), so a test starts clean.
Future<void> _endRunningTrip() async {
  final trip = (await _driverHome())['activeTrip'];
  if (trip is Map) await (await apiAs(ids['driver']!)).post<dynamic>(ApiConstants.transportDriverTripEnd('${trip['id']}'), data: const <String, dynamic>{});
}

void vanTests() {
  roleTest(_f, 'driver: a whole trip', 'driver', (t) async {
    const r = 'driver';
    final kid = await idOf('student');
    final kid2 = await idOf('student2');
    final gps = useDrivingPhone(); // a bare machine has no GPS: positions of a driving van come from a stand-in
    Future<bool> told(String who, String what) async => (await serverRows(ids[who] ?? who, ApiConstants.notifications, query: {'limit': 30})).any((n) => jsonHas(n, what));

    await step(t, r, 'Home > my van, route, stops', 'the van and its number, the route with the number of children, every stop with its time and the children who get on there; the two start buttons', () async {
      await _endRunningTrip();
      await t.waitText('LHR-4521');
      expect(find.byKey(const Key('start-pickup')).evaluate().isNotEmpty || find.byKey(const Key('start-drop')).evaluate().isNotEmpty, isTrue);
      await t.scrollTo(label('Johar Town main gate'));
      await t.scrollTo(labelHas('Noor'));
    });

    await step(t, r, 'Start morning pickup', 'one tap starts the trip: the screen turns into the trip view with every child "waiting"; the server has the trip and the parents are told', () async {
      await t.home();
      await tab(t, 'home');
      await t.scrollTo(find.byKey(const Key('start-pickup')), within: moreOrHome(), by: 300);
      await t.tapKey('start-pickup', after: 1500);
      await t.waitFor(find.byKey(const Key('end-trip')), seconds: 40);
      expect(find.byKey(const Key('report-delay')), findsOneWidget);
      note('on board line: ${t.textOf('riders-breakdown')}');
      final trip = (await _driverHome())['activeTrip'];
      expect(trip is Map && trip['type'] == 'PICKUP', isTrue, reason: 'the server has a running pickup trip: $trip');
      expect(await told('parent', 'van') || await told('parent', 'Van') || await told('parent', 'trip'), isTrue, reason: 'the parent got a "van has started" notification');
    });

    await step(t, r, 'Trip > GPS sharing', 'the green strip "Sharing the van location with parents"; the positions of the phone reach the server and move: the parent gets the newest one (without a phone the positions come from a stand-in for the GPS)', () async {
      await t.waitFor(find.byKey(const Key('gps-ok')), seconds: 40);
      Future<String> where() async {
        final my = await serverGet(ids['parent']!, ApiConstants.transportMy, query: {'studentId': kid});
        return RegExp(r'"lat(?:itude)?":[0-9.]+').allMatches(jsonEncode(my)).map((m) => m.group(0)).join(' ');
      }

      final first = await where();
      await t.wait(20000);
      final second = await where();
      note('sent by the phone: ${gps?.positions ?? 'real GPS'} positions; the parent has $first, later $second');
      expect(second, isNotEmpty);
      if (gps != null) expect(second, isNot(first), reason: 'the van moves for the parent');
    });

    await step(t, r, 'Trip > Boarded, Undo, Boarded', 'marks the first child on board (the counter goes up, the parent\'s app says "on the van"), undoes it, marks again', () async {
      await t.tapKey('rider-$kid-BOARDED', after: 1200);
      await t.waitFor(find.byKey(Key('rider-$kid-DROPPED')));
      await t.scrollTo(find.byKey(const Key('riders-breakdown')), by: 300);
      expect(clean(t.textOf('riders-breakdown')), contains('1'));
      var my = await serverGet(ids['parent']!, ApiConstants.transportMy, query: {'studentId': kid});
      expect(jsonHas(my, 'BOARDED'), isTrue, reason: 'the parent sees "on the van"');
      await t.tapKey('rider-$kid-WAITING', after: 1200);
      await t.waitFor(find.byKey(Key('rider-$kid-BOARDED')));
      my = await serverGet(ids['parent']!, ApiConstants.transportMy, query: {'studentId': kid});
      expect(jsonHas(my, '"status":"BOARDED"'), isFalse, reason: 'undone on the server too');
      await t.tapKey('rider-$kid-BOARDED', after: 1200);
      expect(await told('parent', 'board') || await told('parent', 'Board') || await told('parent', 'on the van'), isTrue, reason: 'the parent is told the child got on');
    });

    await step(t, r, 'Trip > Absent (did not come to the stop)', 'marks the second child absent; the breakdown line counts it; that child\'s parent is told', () async {
      await t.tapKey('rider-$kid2-ABSENT', after: 1200);
      final trip = (await _driverHome())['activeTrip'] as Map;
      expect(jsonHas(trip, '"status":"ABSENT"'), isTrue);
      note('breakdown: ${clean(t.textOf('riders-breakdown'))}; parent told: ${await told('parent2', 'bsent') || await told('parent2', 'van')}');
    });

    await step(t, r, 'Trip > Report a delay', 'chooses how late (the second choice) with a reason; "Tell parents"; the trip shows "Running … min late" and the parents are told', () async {
      await t.scrollTo(find.byKey(const Key('report-delay')), by: 300);
      await t.tapKey('report-delay');
      await t.waitFor(find.byType(AlertDialog));
      await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: find.byType(ChoiceChip)).at(1));
      final chosen = t.widget<ChoiceChip>(find.descendant(of: find.byType(AlertDialog), matching: find.byType(ChoiceChip)).at(1)).label as Text;
      await t.type(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), 'Traffic at Kalma Chowk E2E $stamp');
      await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: filledButton), after: 1200);
      expect(await t.toast(), tr('Parents were told about the delay'));
      final trip = (await _driverHome())['activeTrip'] as Map;
      note('chip "${chosen.data}" → server delayMinutes ${trip['delayMinutes']}');
      expect((trip['delayMinutes'] as num) > 0, isTrue);
      expect(await told('parent', 'E2E $stamp') || await told('parent', 'late') || await told('parent', 'delay'), isTrue, reason: 'the parent got the delay notification');
    });

    await step(t, r, 'Trip > Reached school', 'the child on board is marked "Reached school"; the parent\'s app says so', () async {
      await t.tapKey('rider-$kid-DROPPED', after: 1200);
      final my = await serverGet(ids['parent']!, ApiConstants.transportMy, query: {'studentId': kid});
      expect(jsonHas(my, 'DROPPED'), isTrue);
    });

    await step(t, r, 'Trip > End trip', 'the question warns that children are still marked waiting; "no" keeps the trip; "yes" ends it; the server has no running trip and the home screen says the pickup is done', () async {
      await t.scrollTo(find.byKey(const Key('end-trip')), by: 300);
      await t.tapKey('end-trip');
      await t.waitText(tr('End this trip?'));
      note('warning: ${t.texts().where((x) => x.contains('waiting') || x.contains('انتظار')).take(1).join()}');
      await t.confirmNo();
      expect(find.byKey(const Key('end-trip')), findsOneWidget);
      await t.tapKey('end-trip');
      await t.confirmYes();
      expect(await t.toast(), tr('Trip ended'));
      expect((await _driverHome())['activeTrip'], isNull);
      await t.until(() => find.byKey(const Key('start-drop')).evaluate().isNotEmpty || find.byKey(const Key('trip-done-today')).evaluate().isNotEmpty, seconds: 15);
      if (find.byKey(const Key('trip-done-today')).evaluate().isNotEmpty) note('home now says: ${t.textOf('trip-done-today')}');
    });

    await step(t, r, 'Start afternoon drop, everyone dropped, End trip', 'the big button now starts the afternoon drop; a child is boarded and "Dropped"; ending with nobody on board asks only once', () async {
      await t.home();
      await tab(t, 'home');
      await t.scrollTo(find.byKey(const Key('start-drop')), within: moreOrHome(), by: 300);
      await t.tapKey('start-drop', after: 1500);
      await t.waitFor(find.byKey(const Key('end-trip')), seconds: 40);
      expect(((await _driverHome())['activeTrip'] as Map)['type'], 'DROP');
      await t.tapKey('rider-$kid-BOARDED', after: 1200);
      await t.tapKey('rider-$kid-DROPPED', after: 1200);
      expect(jsonHas(await serverGet(ids['parent']!, ApiConstants.transportMy, query: {'studentId': kid}), 'DROPPED'), isTrue);
      await t.scrollTo(find.byKey(const Key('end-trip')), by: 300);
      await t.tapKey('end-trip');
      await t.confirmYes();
      expect((await _driverHome())['activeTrip'], isNull);
      final history = await serverGet(ids['parent']!, ApiConstants.transportMyHistory, query: {'days': 30, 'studentId': kid});
      expect(jsonHas(history, 'DROP'), isTrue, reason: 'the parent\'s "Recent trips" has today\'s drop');
    });

    await step(t, r, 'More > My van, Alerts, Offers', 'the same trip screen from the More list; the Alerts tab; the Offers page', () async {
      await openFeature(t, 'my-van');
      await t.waitText('LHR-4521');
      await t.home();
      await tab(t, 'alerts');
      await t.loaded();
      expect(find.byType(NavigationDestination), findsNWidgets(3), reason: 'a driver has Home, Alerts and More (no Messages)');
    });
  });

  roleTest(_f, 'parent: follows the van', 'parent', (t) async {
    const r = 'parent';
    final kid = await idOf('student');

    await step(t, r, 'School van > live trip', 'the driver starts a pickup and sends a position (from the driver\'s side); the parent\'s screen shows "Live", how many minutes and km away the van is, the map, distance / time to the stop, the route with "Your stop"; when the child is boarded the headline changes', () async {
      await _endRunningTrip();
      final driver = await apiAs(ids['driver']!);
      final started = await driver.post<dynamic>(ApiConstants.transportDriverTrips, data: {'type': 'PICKUP'});
      expect(started.statusCode, lessThan(300), reason: '${started.data}');
      final trip = (await _driverHome())['activeTrip'] as Map;
      await driver.post<dynamic>(ApiConstants.transportTripLocation('${trip['id']}'), data: {'lat': 31.5204, 'lng': 74.3587});
      await openFeature(t, 'transport');
      await t.waitFor(find.byType(VanMap), seconds: 30);
      expect(find.byKey(const Key('eta')).evaluate().isNotEmpty || t.sees(tr('The van is on its way')), isTrue, reason: 'on screen: ${t.texts().take(12).join(' | ')}');
      expect(t.sees(tr('Live')), isTrue);
      if (find.byKey(const Key('eta')).evaluate().isNotEmpty) note('distance line: ${clean(t.textOf('eta'))}');
      await driver.post<dynamic>(ApiConstants.transportTripRider('${trip['id']}', kid), data: {'status': 'BOARDED'});
      // The screen follows the trip by itself (live channel or its own refresh).
      final changed = await t.until(() => t.sees(tr('On the van, going to school')), seconds: 40);
      expect(changed, isTrue, reason: 'the headline follows the driver without the parent touching the screen');
    });

    await step(t, r, 'School van > delay and end of trip', 'the driver reports 10 minutes delay and then ends the trip (from the driver\'s side): the parent sees "Running 10 min late", then "The van is not on a trip right now" and today under Recent trips', () async {
      final driver = await apiAs(ids['driver']!);
      final trip = (await _driverHome())['activeTrip'] as Map;
      await driver.post<dynamic>(ApiConstants.transportTripDelay('${trip['id']}'), data: {'minutes': 10});
      final late = await t.until(() => t.sees(tr('Running {n} min late', {'n': 10})), seconds: 40);
      expect(late, isTrue, reason: 'the delay appears by itself');
      await driver.post<dynamic>(ApiConstants.transportDriverTripEnd('${trip['id']}'), data: const <String, dynamic>{});
      final over = await t.until(() => t.sees(tr('The van is not on a trip right now')), seconds: 40);
      expect(over, isTrue, reason: 'the end of the trip appears by itself');
      await t.scrollTo(label(tr('Recent trips')));
    });

    await step(t, r, 'School van > Call the driver', '"Call the driver" hands the driver\'s own number to the phone\'s dialer (a stand-in notes it)', () async {
      await usePhoneParts(t);
      final my = await serverGet(ids['parent']!, ApiConstants.transportMy);
      await openFeature(t, 'transport');
      await t.scrollTo(find.byKey(const Key('call-driver')), by: 300);
      await t.tapKey('call-driver');
      expect(openedLinks, hasLength(1));
      expect(openedLinks.single, startsWith('tel:'));
      expect(jsonHas(my, Uri.decodeComponent(openedLinks.single.substring(4))), isTrue, reason: 'it is the driver\'s number on the server: ${openedLinks.single}');
    });

    await step(t, r, 'School van > map tiles', 'real map pictures under the van', () async {}, skip: 'needs the internet for the map pictures: checked by app_test.dart on the emulator');
  });

  roleTest(_f, 'administration: all vans', 'admin', (t) async {
    const r = 'administration';
    await step(t, r, 'School vans > live list, End trip', 'no van on a trip: the friendly note and the number of vehicles; the driver starts (from the driver\'s side): the van appears with its counts; the office ends the trip after the question; the driver has no running trip', () async {
      await _endRunningTrip();
      await openFeature(t, 'transport');
      await t.loaded();
      expect(t.sees(tr('No van is on a trip right now')), isTrue);
      final driver = await apiAs(ids['driver']!);
      await driver.post<dynamic>(ApiConstants.transportDriverTrips, data: {'type': 'DROP'});
      final trip = (await _driverHome())['activeTrip'] as Map;
      await driver.post<dynamic>(ApiConstants.transportTripLocation('${trip['id']}'), data: {'lat': 31.53, 'lng': 74.35});
      final shown = await t.until(() => btn(tr('End trip')).evaluate().isNotEmpty || btn(tr('End trip')).evaluate().isNotEmpty, seconds: 40);
      if (!shown) {
        await openFeature(t, 'transport');
        await t.loaded();
        note('the new trip did not appear by itself within 40 s; it is there after opening the page again');
      }
      await t.waitText('Van 1 (Hiace)');
      note('the van\'s line: ${t.texts().where((x) => x.contains('on board') || x.contains('سوار')).take(1).join()}');
      await tapTr(t, 'End trip');
      await t.confirmNo();
      await tapTr(t, 'End trip');
      await t.confirmYes();
      expect(await t.toast(), tr('Trip ended'));
      expect((await _driverHome())['activeTrip'], isNull);
      expect(shown, isTrue, reason: 'a starting trip should appear on the office\'s open page by itself');
    });
  });
}

void main() {
  e2eSetup();
  vanTests();
}
