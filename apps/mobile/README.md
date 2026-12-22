# Acadivo mobile app (Flutter · Android + iOS)

One app for every school, college and institute. A user signs in with the ID and
password given by the school (`STD-LHR001-0123`, `TCH-…`, `PRT-…`, `PRN-…`, `ADM-…`,
`SA-0001`); the app reads the role from the API and shows the matching dashboard.

## Run

```bash
export PATH=/path/to/flutter/bin:$PATH
flutter pub get
# Android emulator talking to an API on your computer (debug builds allow http):
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1
# Production build (HTTPS only):
flutter build apk --release --dart-define=API_BASE_URL=https://api.your-domain.pk/api/v1
```

| `--dart-define` | Default | Meaning |
|---|---|---|
| `API_BASE_URL` | `https://api.acadivo.com/api/v1` | REST base (must end with `/api/v1`) |
| `SOCKET_URL` | origin of `API_BASE_URL` | Socket.io origin, only if it differs |

Checks: `flutter analyze` (0 issues) and `flutter test` (unit + widget tests).

## Push notifications (owner action needed)

Push is **optional at runtime**: without Firebase files the app runs normally and
shows realtime (socket) notifications while it is open. To enable background push:

1. Create a Firebase project, add an Android app with package `com.acadivo.app`
   and an iOS app with your bundle id.
2. Put `google-services.json` in `android/app/` and `GoogleService-Info.plist` in
   `ios/Runner/` (both are git-ignored — **never commit them**).
3. iOS: enable *Push Notifications* + *Background Modes → Remote notifications* in Xcode.
4. Give the API its FCM service-account credentials (see `/.env.example`).

The Google Services Gradle plugin is applied only when `google-services.json` exists.
Android channels: `acadivo_default` (sound) and `acadivo_silent` (no sound) — the
same ids the API uses, so the per-category sound switches also apply to
background pushes.

## Structure

```
lib/
  constants/   api_constants.dart (every API path) · shared_contract.dart (roles, socket events)
  core/        api_client (auth + refresh) · repo (offline cache + write queue) · realtime (socket.io)
               push (FCM + local notifications) · settings · router · theme · storage · json helpers
  l10n/        l10n.dart (tr) · ur.dart (Urdu dictionary; a test fails on any missing string)
  models/      user (roles) · class_section
  features/    auth · shell (dashboards per role, features per role) · notifications · chat · notices
               ads (Offers page) · attendance · homework · qa · reports · results · timetable · fees
               people · compose (send notification) · superadmin · settings · common widgets
test/          API parsing, auth, token refresh, offline cache/queue, role routing, l10n, widget tests
tool/          extract_strings.py (lists UI strings; `--missing` shows untranslated ones)
```

## Behaviour worth knowing

- **Offline**: every screen paints the last saved answer first, then refreshes. With no
  internet a red banner shows and saved data stays readable. Attendance marking and
  student questions are queued on the phone and sent automatically on reconnect.
- **Ads** appear only on the *Offers* page (More → Offers, or by tapping an ad
  notification). Daily-work screens never request or show ads.
- **Languages**: English and Urdu (right-to-left, bundled Noto Nastaliq Urdu, OFL licence
  in `assets/fonts/OFL.txt`). Switch on the sign-in screen or in More → Language.
- **Security**: tokens live in the Keystore/Keychain (`flutter_secure_storage`); the access
  token is refreshed once on 401; cached data is per user and wiped on sign-out.
