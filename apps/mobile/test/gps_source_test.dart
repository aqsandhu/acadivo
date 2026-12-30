// The driver's GPS check: Google Play services may be old or broken while the phone's GPS is on.
import 'dart:async';

import 'package:acadivo/core/location.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final messenger = TestWidgetsFlutterBinding.ensureInitialized().defaultBinaryMessenger;
  const google = MethodChannel('flutter.baseflow.com/geolocator');
  const updates = MethodChannel('flutter.baseflow.com/geolocator_updates');
  const phone = MethodChannel('acadivo/location');
  Map<Object?, Object?>? asked;

  /// [google] null = Play services fail to answer.
  void phoneSays({required bool? googleOn, required bool gpsOn}) {
    messenger.setMockMethodCallHandler(google, (call) async {
      if (call.method == 'isLocationServiceEnabled') return googleOn ?? (throw PlatformException(code: 'LOCATION_SERVICES_DISABLED'));
      return 2; // permission: while in use
    });
    messenger.setMockMethodCallHandler(phone, (call) async => gpsOn);
    messenger.setMockMethodCallHandler(updates, (call) async {
      if (call.method == 'listen') asked = call.arguments as Map<Object?, Object?>;
      return null;
    });
  }

  Future<Object?> direct() async {
    asked = null;
    final sub = const GeolocatorSource().positions(title: 'a', text: 'b').listen((_) {});
    await Future<void>.delayed(Duration.zero);
    await sub.cancel();
    return asked?['forceLocationManager'];
  }

  test('Google stops the positions as "off", the phone says on: goes on with the phone\'s own GPS', () async {
    phoneSays(googleOn: true, gpsOn: true);
    expect(await const GeolocatorSource().ensureAccess(), LocationAccess.granted);
    final listens = <Object?>[];
    void send(ByteData? data) => messenger.handlePlatformMessage(updates.name, data, (_) {});
    messenger.setMockMethodCallHandler(updates, (call) async {
      if (call.method != 'listen') return null;
      final direct = (call.arguments as Map)['forceLocationManager'];
      listens.add(direct);
      scheduleMicrotask(() => send(direct == true
          ? const StandardMethodCodec().encodeSuccessEnvelope({'latitude': 31.5, 'longitude': 74.3, 'timestamp': 0})
          : const StandardMethodCodec().encodeErrorEnvelope(code: 'LOCATION_SERVICES_DISABLED')));
      return null;
    });
    final p = await const GeolocatorSource().positions(title: 'a', text: 'b').first.timeout(const Duration(seconds: 5));
    expect((p.lat, p.lng, listens.join(',')), (31.5, 74.3, 'false,true'));
  });

  for (final (googleOn, gpsOn, access, fromPhone) in [
    (true, true, LocationAccess.granted, false),
    (false, true, LocationAccess.granted, true),
    (null, true, LocationAccess.granted, true),
    (false, false, LocationAccess.serviceOff, false),
  ]) {
    test('Google says $googleOn, the phone says $gpsOn: ${access.name}', () async {
      phoneSays(googleOn: googleOn, gpsOn: gpsOn);
      expect(await const GeolocatorSource().ensureAccess(), access);
      if (access == LocationAccess.granted) expect(await direct(), fromPhone);
    });
  }
}
