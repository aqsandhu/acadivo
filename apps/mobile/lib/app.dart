import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/json.dart';
import 'core/providers.dart';
import 'core/router.dart';
import 'core/settings.dart';
import 'core/theme.dart';
import 'features/auth/auth_controller.dart';
import 'l10n/l10n.dart';

class AcadivoApp extends ConsumerStatefulWidget {
  const AcadivoApp({super.key});
  @override
  ConsumerState<AcadivoApp> createState() => _AcadivoAppState();
}

class _AcadivoAppState extends ConsumerState<AcadivoApp> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(authProvider.notifier).bootstrap());
  }

  @override
  Widget build(BuildContext context) {
    final settings = ref.watch(settingsProvider);
    ref.read(apiProvider).languageCode = settings.locale.languageCode;
    moneyLanguage = settings.locale.languageCode;
    return MaterialApp.router(
      title: 'Acadivo',
      debugShowCheckedModeBanner: false,
      routerConfig: ref.watch(routerProvider),
      theme: AppTheme.light(settings.locale),
      darkTheme: AppTheme.dark(settings.locale),
      themeMode: settings.themeMode,
      locale: settings.locale,
      supportedLocales: const [Locale('en'), Locale('ur')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      builder: (context, child) {
        // Respect the user's font size, but keep layouts intact on tiny screens.
        final mq = MediaQuery.of(context);
        return MediaQuery(
          data: mq.copyWith(textScaler: mq.textScaler.clamp(minScaleFactor: 0.9, maxScaleFactor: 1.3)),
          child: OfflineBanner(child: child ?? const SizedBox.shrink()),
        );
      },
    );
  }
}

/// Red strip on top of every screen while the phone has no internet.
class OfflineBanner extends ConsumerWidget {
  const OfflineBanner({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final online = ref.watch(onlineProvider);
    // Screen readers: say it once when the connection drops or comes back
    // (the banner is also a live region, for platforms that read those).
    ref.listen<bool>(onlineProvider, (was, now) {
      if (was == now) return;
      // Android and the web read the banner's live region by themselves; iOS has no live
      // regions, so it is told. "Back online" has no banner left to read, so it is always told.
      if (!now && (kIsWeb || defaultTargetPlatform != TargetPlatform.iOS)) return;
      SemanticsService.announce(
        now ? context.tr('Back online') : context.tr('No internet. Showing saved data.'),
        Directionality.maybeOf(context) ?? TextDirection.ltr,
      );
    });
    return Column(children: [
      if (!online)
        Semantics(
          container: true,
          liveRegion: true,
          label: context.tr('No internet. Showing saved data.'),
          excludeSemantics: true,
          child: Material(
            color: AppTheme.danger,
            child: SafeArea(
              bottom: false,
              child: Padding(
                key: const Key('offline-banner'),
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                  const Icon(Icons.wifi_off_rounded, color: Colors.white, size: 16),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(context.tr('No internet. Showing saved data.'),
                        style: const TextStyle(color: Colors.white, fontSize: 13, fontWeight: FontWeight.w600)),
                  ),
                ]),
              ),
            ),
          ),
        ),
      Expanded(
        // Its own semantics container: the routes' BlockSemantics would otherwise hide the
        // banner above from screen readers.
        child: Semantics(
          container: true,
          child: online ? child : MediaQuery.removePadding(context: context, removeTop: true, child: child),
        ),
      ),
    ]);
  }
}
