// The driver's GPS check: Google Play services may be old or broken while the phone's GPS is on.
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
