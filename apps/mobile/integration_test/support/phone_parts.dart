// Stand-ins for what belongs to the phone and not to the app: the camera and gallery, the file
// picker, the PDF viewer, the browser / dialer another app opens, and the GPS. The app's own
// screens, uploads and downloads stay real; only the last step "the phone does it" is noted here
// instead of leaving the app. A real camera, viewer or GPS is still tried by hand.
// ignore_for_file: depend_on_referenced_packages
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/constants/shared_contract.dart';
import 'package:acadivo/features/common/attachments.dart' show absoluteUrl;
import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator_platform_interface/geolocator_platform_interface.dart';
import 'package:image_picker_platform_interface/image_picker_platform_interface.dart';
import 'package:path_provider/path_provider.dart';
import 'package:path_provider_platform_interface/path_provider_platform_interface.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;
import 'package:url_launcher_platform_interface/link.dart';
import 'package:url_launcher_platform_interface/url_launcher_platform_interface.dart';

import 'e2e.dart';

/// Every address the app asked the phone to open (web page, video room, tel:…).
final openedLinks = <String>[];

/// How often the camera / the gallery / the file picker was opened.
final picked = <String>[];

const _png = 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAAt0lEQVR42u3RMQ3AMBRDwSApkoDoXBCdC/HDCYSS8GSd9Aj4vK7viXRmR5p9R9rvRFqAAAECBAgQIECAAAECBAgQIECAAAECBAgQIECAKoBah6WOBwQIECBAgAABAgQIECBAgAABAgQIECBAgAABAtQB1DosdTwgQIAAAQIECBAgQIAAAQIECBAgQIAAAQIECBCgDqDWYanjAQECBAgQIECAAAECBAgQIECAAAECBAgQIECAAFUA/bRw/O9KDkEdAAAAAElFTkSuQmCC';

late Directory _dir;

/// Puts the stand-ins in place (once per test, before the first use).
Future<void> usePhoneParts(WidgetTester t) async {
  openedLinks.clear();
  picked.clear();
  UrlLauncherPlatform.instance = _Links();
  ImagePickerPlatform.instance = _Pictures();
  FilePicker.platform = _Files();
  if (onDevice) {
    // The PDF viewer: the phone answers "opened".
    t.binding.defaultBinaryMessenger.setMockMethodCallHandler(const MethodChannel('open_file'), (_) async => jsonEncode({'type': 0, 'message': 'done'}));
    addTearDown(() => t.binding.defaultBinaryMessenger.setMockMethodCallHandler(const MethodChannel('open_file'), null));
    _dir = await getTemporaryDirectory();
  } else {
    final dir = _dir = Directory.systemTemp.createTempSync('acadivo-e2e');
    PathProviderPlatform.instance = _Paths(dir.path);
    addTearDown(() => dir.deleteSync(recursive: true));
  }
}

/// Null when "open this file" can be answered here; otherwise why not.
String? get needsViewer =>
    onDevice || (Platform.environment['PATH'] ?? '').contains('support/host') ? null : 'run with integration_test/support/host in PATH (stands in for the PDF viewer)';

/// After a tap on a PDF button: waits until the file is on the phone, whole and a real PDF, and
/// the app did not complain. Returns its size in bytes.
Future<int> savedPdf(WidgetTester t, {int seconds = 40}) async {
  final before = DateTime.now().subtract(const Duration(seconds: 8));
  File? file;
  await t.until(() {
    file = _dir.listSync().whereType<File>().where((f) => f.path.endsWith('.pdf') && f.lengthSync() > 500 && f.lastModifiedSync().isAfter(before)).firstOrNull;
    return file != null;
  }, seconds: seconds);
  expect(file, isNotNull, reason: 'no PDF was saved; the app says "${await t.toast(seconds: 1)}"');
  await t.wait(1500);
  final bytes = file!.readAsBytesSync();
  expect(latin1.decode(bytes.sublist(0, 5)), '%PDF-', reason: 'the file is a PDF');
  expect(latin1.decode(bytes.sublist(bytes.length - 32)), contains('%%EOF'), reason: 'and it is whole');
  expect(await t.toast(seconds: 1), isNot(tr('No app found to open PDF files.')));
  final size = bytes.length;
  note('PDF ${file!.uri.pathSegments.last}: $size bytes');
  file!.deleteSync();
  await t.wait(3000);
  return size;
}

/// What GET answers at a file's address (as nobody in particular): its size, to prove an upload.
Future<int> sizeAt(String url) async {
  final client = HttpClient();
  try {
    final r = await (await client.getUrl(Uri.parse(absoluteUrl(url)))).close();
    if (r.statusCode != 200) return -r.statusCode;
    return (await r.fold<int>(0, (n, c) => n + c.length));
  } finally {
    client.close();
  }
}

/// The size of the test picture.
int get pictureBytes => base64Decode(_png).length;

class _Links extends UrlLauncherPlatform {
  @override
  LinkDelegate? get linkDelegate => null;
  @override
  Future<bool> canLaunch(String url) async => true;
  @override
  Future<bool> launchUrl(String url, LaunchOptions options) async {
    openedLinks.add(url);
    return true;
  }
}

class _Pictures extends ImagePickerPlatform {
  @override
  Future<XFile?> getImageFromSource({required ImageSource source, ImagePickerOptions options = const ImagePickerOptions()}) async {
    picked.add(source.name);
    final f = File('${_dir.path}/e2e-${source.name}.png')..writeAsBytesSync(base64Decode(_png));
    return XFile(f.path, name: f.uri.pathSegments.last);
  }
}

class _Files extends FilePicker {
  @override
  Future<FilePickerResult?> pickFiles({
    String? dialogTitle,
    String? initialDirectory,
    FileType type = FileType.any,
    List<String>? allowedExtensions,
    Function(FilePickerStatus)? onFileLoading,
    bool allowCompression = true,
    int compressionQuality = 30,
    bool allowMultiple = false,
    bool withData = false,
    bool withReadStream = false,
    bool lockParentWindow = false,
    bool readSequential = false,
  }) async {
    picked.add('file');
    final f = File('${_dir.path}/e2e-notes.txt')..writeAsStringSync('E2E notes $stamp\n' * 20);
    return FilePickerResult([PlatformFile(name: 'e2e-notes.txt', path: f.path, size: f.lengthSync())]);
  }
}

class _Paths extends PathProviderPlatform {
  _Paths(this.path);
  final String path;
  @override
  Future<String?> getTemporaryPath() async => path;
  @override
  Future<String?> getApplicationDocumentsPath() async => path;
  @override
  Future<String?> getApplicationSupportPath() async => path;
}

/// A phone in a driving van: a new position every two seconds (real GPS on a device).
class DrivingPhone extends GeolocatorPlatform {
  var _lat = 31.4690;
  int positions = 0;
  @override
  Future<bool> isLocationServiceEnabled() async => true;
  @override
  Future<LocationPermission> checkPermission() async => LocationPermission.whileInUse;
  @override
  Future<LocationPermission> requestPermission() async => LocationPermission.whileInUse;
  @override
  Stream<Position> getPositionStream({LocationSettings? locationSettings}) => Stream.periodic(const Duration(seconds: 2), (_) {
        _lat += 0.0008;
        positions++;
        return Position(
            latitude: _lat, longitude: 74.2720, timestamp: DateTime.now(), accuracy: 6, altitude: 210, altitudeAccuracy: 3, heading: 10, headingAccuracy: 5, speed: 9, speedAccuracy: 1);
      });
}

/// Gives a bare test machine a GPS that drives.
DrivingPhone? useDrivingPhone() {
  if (onDevice) return null;
  final phone = DrivingPhone();
  GeolocatorPlatform.instance = phone;
  return phone;
}

/// Another person's phone with the app open: signed in and on the live channel.
class SecondPhone {
  SecondPhone._(this._socket);
  final io.Socket _socket;

  static Future<SecondPhone> open(WidgetTester t, String id) async {
    final token = '${(await apiAs(id)).options.headers['authorization']}'.replaceFirst('Bearer ', '');
    final s = io.io(ApiConstants.socketUrl, io.OptionBuilder().setTransports(['websocket']).disableAutoConnect().enableForceNew().setAuth({'token': token}).build());
    s.connect();
    expect(await t.until(() => s.connected, seconds: 20), isTrue, reason: 'the second phone is on the live channel');
    return SecondPhone._(s);
  }

  void typing(String to, bool on) => _socket.emit(SocketEvents.typing, {'to': to, 'isTyping': on});

  void close() => _socket.dispose();
}

/// A class of 5-A given by the demo teacher that starts in [minutes] (the window to join is open).
Future<Map<String, dynamic>> liveClassSoon(String title, {int minutes = 5}) async {
  final teacher = await apiAs(ids['teacher']!);
  final (classId, sectionId) = await classOf('teacher', 'Class 5', 'A');
  final other = (await serverRows(ids['teacher']!, ApiConstants.liveClasses, query: {'when': 'upcoming', 'limit': 50})).firstWhere((c) => jsonHas(c, sectionId));
  final start = DateTime.now().toUtc().add(Duration(minutes: minutes));
  final r = await teacher.post<dynamic>(ApiConstants.liveClasses, data: {
    'classId': classId,
    'sectionId': sectionId,
    'subjectId': other['subjectId'] ?? (other['subject'] as Map)['id'],
    'title': title,
    'startAt': start.toIso8601String(),
    'endAt': start.add(const Duration(minutes: 30)).toIso8601String(),
    'provider': 'JITSI',
  });
  expect(r.statusCode, lessThan(300), reason: '${r.data}');
  return rowsOf(r).isNotEmpty ? rowsOf(r).first : Map<String, dynamic>.from(body(r) as Map);
}
