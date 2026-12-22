import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:hive_flutter/hive_flutter.dart';
import 'package:intl/date_symbol_data_local.dart';

import 'app.dart';
import 'core/providers.dart';
import 'core/push.dart';
import 'core/storage.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await initializeDateFormatting();

  // Offline cache + settings (plain JSON strings, no generated adapters).
  KeyValueStore store;
  try {
    await Hive.initFlutter();
    store = HiveStore(await Hive.openBox<String>('acadivo'));
  } catch (_) {
    store = MemoryStore(); // storage broken/full: still usable, just no cache
  }

  // Push is optional: works without Firebase config files.
  final push = PushService();
  await push.init();

  runApp(ProviderScope(
    overrides: [
      kvStoreProvider.overrideWithValue(store),
      tokenStoreProvider.overrideWithValue(SecureTokenStore()),
      pushProvider.overrideWithValue(push),
    ],
    child: const AcadivoApp(),
  ));
}
