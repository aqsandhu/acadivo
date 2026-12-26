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

### Tests against a real API (every role's write flows)

`test/live_api_test.dart` drives the app's own service layer (`lib/services/app_actions.dart`,
the same code the screens call) against a running API with the seeded demo data: attendance,
homework + file upload + grading, exam marks, Q&A, report request → PDF, chat with attachments
and read receipts, individual/collective notifications, new teacher/student (STD ↔ PRT IDs),
fee payment, timetable editing with clash, device token, sound preferences, ads, plans,
subscriptions and super-admin permissions. It **changes data**: use a throw-away database.

```bash
ACADIVO_LIVE_API=http://localhost:5000/api/v1 flutter test \
  --dart-define=API_BASE_URL=http://localhost:5000/api/v1 test/live_api_test.dart
```

The `--dart-define` also runs the real-socket test (presence, typing, `message:new`, `message:read`);
without it that one test is skipped.

Start that API with a high `RATE_LIMIT_AUTH_MAX` (the tests sign in as many accounts).

### Screenshots without a phone

```bash
ACADIVO_SCREENSHOTS=/tmp/shots flutter test test/screenshots_test.dart
```

renders the key screens with the real fonts (English/Urdu, light/dark, 360 dp wide) to PNG files.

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

## Release build (owner action needed)

**Android**

1. Create an upload keystore once and keep it safe (never in git):
   `keytool -genkey -v -keystore ~/acadivo-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload`
2. Copy `android/key.properties.example` to `android/key.properties` (git-ignored) and fill in the
   path and passwords. Without this file a release build is signed with the debug key and
   **must not** be uploaded to Google Play.
3. `flutter build appbundle --release --dart-define=API_BASE_URL=https://api.your-domain.pk/api/v1`
   (or `flutter build apk --release --split-per-abi …` for direct installs on old phones).

Already set up: app name "Acadivo", package `com.acadivo.app`, minSdk 21 (Android 5.0+), adaptive
launcher icon + splash, R8 shrinking, backups off, **HTTPS only in release**
(`android/app/src/main/res/xml/network_security_config.xml`; debug builds may use http for a
local API). Permissions: internet, network state, notifications, vibrate - no camera or storage
permission is needed (the system camera / photo picker / file chooser are used).

**iOS** (needs a Mac with Xcode and an Apple developer account)

1. Open `ios/Runner.xcworkspace`, set your Team and bundle identifier under *Signing & Capabilities*.
2. For push: add *Push Notifications* and *Background Modes → Remote notifications*.
3. `flutter build ipa --release --dart-define=API_BASE_URL=https://api.your-domain.pk/api/v1`.

`Info.plist` already has the camera / photo usage texts and `ITSAppUsesNonExemptEncryption=false`.

**Icon**: `python3 tool/make_icons.py` redraws every launcher/splash size from code
(`assets/branding/app_icon_1024.png` is the 1024 px store icon).

## Structure

```
lib/
  constants/   api_constants.dart (every API path) · shared_contract.dart (roles, socket events)
  services/    app_actions.dart - every write the app sends (one place, covered by the live tests)
  core/        api_client (auth + refresh) · repo (offline cache + write queue) · realtime (socket.io, presence)
               push (FCM + local notifications) · settings · router · theme · storage · json helpers
  l10n/        l10n.dart (tr) · ur.dart (Urdu dictionary; a test fails on any missing string)
               ur_reports.dart (Urdu names of report / analytics fields)
  models/      user (roles) · class_section
  features/    auth · shell (dashboards per role, features per role) · notifications · chat · notices
               ads (Offers page) · attendance · homework · qa · reports · results · timetable · fees
               (view + administration editor with clash messages) · people · compose (send notification)
               superadmin (schools, announcements, ads with picture, plans & subscriptions, team
               permissions) · settings · common widgets
test/          API parsing, auth, token refresh, offline cache/queue, role routing, l10n, widget tests
tool/          extract_strings.py (lists UI strings; `--missing` shows untranslated ones) · make_icons.py
```

## Behaviour worth knowing

- **Offline**: every screen paints the last saved answer first, then refreshes. With no
  internet a red banner shows and saved data stays readable. Attendance marking and
  student questions are queued on the phone and sent automatically on reconnect.
- **Ads** appear only on the *Offers* page (More → Offers, or by tapping an ad
  notification). Daily-work screens never request or show ads.
- **Languages**: English and Urdu (right-to-left, bundled Noto Nastaliq Urdu, OFL licence
  in `assets/fonts/OFL-*.txt`). Switch on the sign-in screen or in More → Language. In Urdu,
  names, IDs, numbers and times stay in the Latin faces (Lexend / Figtree, bundled, OFL); what people type (chat,
  notifications) is shown in its own direction.
- **Chat**: text, photos and files (uploaded through `POST /upload/file`), ✓ sent / ✓✓ seen,
  "typing…", and Online / Last seen (socket `presence:subscribe`).
- **Two-step sign in**: authenticator code, or one of the backup codes ("Lost your phone?").
- **Super admin**: the owner sees everything, including *Super admin team* (who may do what);
  other super admins see only the sections their permissions allow.
- **Security**: tokens live in the Keystore/Keychain (`flutter_secure_storage`); the access
  token is refreshed once on 401; cached data is per user and wiped on sign-out.

## Look ("School day")

The app follows `docs/DESIGN_SYSTEM.md`, the same as the website.

- `lib/core/theme.dart`: hand-built light/dark colour schemes (pine on mist), Lexend + Figtree, component themes.
- `lib/core/areas.dart`: `Area`, `AreaColors` (theme extension) and `kFeatureStyles`, the ONE map from a
  feature id to its colour, icon and home group. Never pick a colour for a feature anywhere else.
- `lib/features/common/widgets.dart` exports every shared block: `AreaIcon`, `FeatureTile(Grid)`, `NeedsYouCard`,
  `StatTile`/`StatGrid`, `AppCard`, `RowGroup`/`ListRow`/`PersonRow`, `FriendlyEmpty`, `SuccessSheet`,
  `ProgressRing`, `SkeletonList`, `PressScale`, `Entrance`, `SchoolSky`.
- `lib/features/shell/`: `sky_header.dart` (home header), `needs.dart` (what needs you now), `dashboards.dart`.
- Looping motion (kites, clouds, shimmer) stops with reduced motion and in tests (`Motion.ambient`).
- Review pictures without a phone:
  `ACADIVO_SCREENSHOTS=/tmp/shots flutter test test/design_gallery_test.dart`.
