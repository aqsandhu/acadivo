import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../features/ads/offers_screen.dart';
import '../features/auth/auth_controller.dart';
import '../features/auth/login_screen.dart';
import '../features/chat/chat_screen.dart';
import '../features/common/school_sky.dart';
import '../features/notifications/notifications_screen.dart';
import '../features/shell/home_shell.dart';

class Routes {
  Routes._();
  static const splash = '/';
  static const login = '/login';
  static const home = '/home';
  static const notifications = '/notifications';
  static const offers = '/offers';
  static String chat(String userId, [String name = '']) =>
      '/chat/$userId${name.isEmpty ? '' : '?name=${Uri.encodeComponent(name)}'}';
}

/// Pure redirect rule (unit-tested): where should [location] go for [status]?
String? authRedirect(AuthStatus status, String location) {
  switch (status) {
    case AuthStatus.unknown:
      return location == Routes.splash ? null : Routes.splash;
    case AuthStatus.signedOut:
      return location == Routes.login ? null : Routes.login;
    case AuthStatus.signedIn:
      return location == Routes.splash || location == Routes.login ? Routes.home : null;
  }
}

class _AuthListenable extends ChangeNotifier {
  void ping() => notifyListeners();
}

final routerProvider = Provider<GoRouter>((ref) {
  final refresh = _AuthListenable();
  ref.listen(authProvider.select((s) => s.status), (_, __) => refresh.ping());
  ref.onDispose(refresh.dispose);
  return GoRouter(
    initialLocation: Routes.splash,
    refreshListenable: refresh,
    redirect: (context, state) => authRedirect(ref.read(authProvider).status, state.matchedLocation),
    routes: [
      GoRoute(path: Routes.splash, builder: (_, __) => const SplashScreen()),
      GoRoute(path: Routes.login, builder: (_, __) => const LoginScreen()),
      GoRoute(
        path: Routes.home,
        builder: (_, __) => const HomeShell(),
        routes: const [],
      ),
      GoRoute(path: Routes.notifications, builder: (_, __) => const NotificationsScreen()),
      GoRoute(path: Routes.offers, builder: (_, __) => const OffersScreen()),
      GoRoute(
        path: '/chat/:userId',
        builder: (_, s) => ChatScreen(
          userId: s.pathParameters['userId'] ?? '',
          name: s.uri.queryParameters['name'] ?? '',
        ),
      ),
    ],
  );
});

/// First frame while the saved sign-in is checked: the school under today's sky.
class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});
  @override
  Widget build(BuildContext context) => const Scaffold(
        body: Stack(fit: StackFit.expand, children: [
          SchoolSky(scrim: false, dim: 0.12),
          Align(
            alignment: Alignment(0, -0.35),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              BrandHeader(onSky: true),
              SizedBox(height: 28),
              SizedBox(width: 26, height: 26, child: CircularProgressIndicator(strokeWidth: 2.6, color: Colors.white)),
            ]),
          ),
        ]),
      );
}
