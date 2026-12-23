# Acadivo mobile app (Android + iOS)

One Flutter codebase in `apps/mobile`. Users sign in with the same ID and password as on the website;
the app reads the role from the API and shows that role's home screen and features.
App-level details (structure, offline behaviour, tests) are in `apps/mobile/README.md`.

## Requirements

- Flutter **3.24+** (Dart 3.5+). In this repo's cloud workspace: `export PATH=/home/user/flutter/bin:$PATH`.
- Android: Android Studio / SDK 34+, JDK 17. Release package id **`com.acadivo.app`**.
- iOS: macOS with Xcode 15+, CocoaPods, an Apple Developer account. Current bundle id
  `com.acadivo.acadivo` (change it in Xcode to the id you register, e.g. `com.acadivo.app`).

## Run in development

```bash
cd apps/mobile
flutter pub get
flutter analyze && flutter test
# Android emulator → API on your computer (debug builds allow plain http):
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1
# Real phone on the same Wi-Fi: use your computer's LAN IP instead of 10.0.2.2
```

| `--dart-define` | Default | Meaning |
|---|---|---|
| `API_BASE_URL` | `https://api.acadivo.com/api/v1` | REST base URL, must end with `/api/v1`. **Set it for every release build** to your real API domain. |
| `SOCKET_URL` | origin of `API_BASE_URL` | only if realtime is served from another origin |
| `MAP_TILE_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | map tiles for the school-van map; use the same template as the website's `NEXT_PUBLIC_MAP_TILE_URL` when you run your own tile server |

Demo logins (after `npm run db:seed` on the API): see the root [README](../README.md#demo-logins).

## Firebase (push notifications)

Push is optional: without Firebase files the app runs and shows realtime notifications while open.
For background push:

1. Create a Firebase project (owner's Google account) → add an **Android app** with package
   `com.acadivo.app` and an **iOS app** with your bundle id.
2. Download `google-services.json` → `apps/mobile/android/app/`, and `GoogleService-Info.plist` →
   `apps/mobile/ios/Runner/` (add it to the Runner target in Xcode). Both are git-ignored — never commit them.
3. iOS: in Xcode enable *Push Notifications* and *Background Modes → Remote notifications*; upload an
   **APNs auth key** (.p8) in Firebase → Project settings → Cloud Messaging.
4. API side: Firebase → Project settings → Service accounts → *Generate new private key*; put
   `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` in the API `.env`
   (`PUSH_PROVIDER=auto` or `fcm`).

The app registers its token with `POST /api/v1/notifications/device-token` after sign-in and removes it
on sign-out. Android channels `acadivo_default` (with sound) and `acadivo_silent` match the API, so a
user's per-category sound switches (More → Notification settings) also apply to background pushes.

## Location (van drivers only)

Only a user with the **DRIVER** role ever sees a location prompt, and only when they start their first
trip. Code: `lib/core/location.dart`, screens in `lib/features/transport/`.

| Platform | Permissions (already in the project) | Behaviour |
|---|---|---|
| Android | `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `WAKE_LOCK`, `POST_NOTIFICATIONS` | asks **"while using the app"** only — no background-location permission. While a trip runs, a **foreground service** with an ongoing notification ("School van trip in progress") keeps GPS alive with the screen off (geolocator `ForegroundNotificationConfig`). |
| iOS | `NSLocationWhenInUseUsageDescription`, `NSLocationAlwaysAndWhenInUseUsageDescription`, `UIBackgroundModes: location` | "While Using" permission + background updates during the trip; the blue location indicator shows. |

- Positions: OS distance filter 10 m; sent about every 12 s while moving and every 30 s when slow or
  parked, with a 60 s heartbeat; nothing at all outside a trip. Offline points (max 60) are sent as one
  batch when the connection returns.
- If permission is denied or GPS is off the driver sees a red message with **Open settings** / **Try again**.
- Battery: on many Android brands (Xiaomi, Oppo, Vivo, Infinix, Tecno, Realme) drivers should set
  Acadivo's battery usage to **Unrestricted**; the [driver guide](./user-guides/driver.md) explains it.
- Server side, positions are visible only while the trip is ACTIVE and only to the school's staff and
  the families on that route; a trip with no update for 90 minutes is closed automatically.

### Store declarations for location

- **Google Play** → *App content*: the **Location permissions** declaration (foreground only; core
  feature: "school van live tracking for parents during a trip started by the driver") and the
  **Foreground service permissions** declaration for `FOREGROUND_SERVICE_LOCATION` (type: location;
  user-initiated trip; Google asks for a short video of starting a trip and the ongoing notification).
  Mention location in the Data safety form (collected, shared with the school/parents, not sold).
- **Apple**: background location is reviewed carefully — describe the driver-only use in the review
  notes and provide a demo driver account.

## Android release

1. Create an upload key once (keep it and its passwords safe — losing it blocks updates):
   ```bash
   keytool -genkey -v -keystore ~/acadivo-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
   ```
2. Create `apps/mobile/android/key.properties` (do **not** commit it; add `key.properties` and `*.jks`
   to `apps/mobile/.gitignore`):
   ```properties
   storePassword=…
   keyPassword=…
   keyAlias=upload
   storeFile=/home/you/acadivo-upload.jks
   ```
3. `android/app/build.gradle` signs release builds with that key when `android/key.properties` exists
   (`key.properties` and `*.jks` are already git-ignored). **Without the file it falls back to the debug
   key** so `flutter run --release` works on a developer machine — never upload such a build.
4. Set the version in `pubspec.yaml` (`version: 1.0.0+1` = name + build number; raise the build
   number for every upload).
5. Build:
   ```bash
   flutter build appbundle --release --dart-define=API_BASE_URL=https://api.your-domain.pk/api/v1
   # → build/app/outputs/bundle/release/app-release.aab  (upload to Google Play Console)
   flutter build apk --release --split-per-abi --dart-define=API_BASE_URL=…   # small APKs for direct sharing
   ```
6. Play Console: enable **Play App Signing**, fill the Data safety form (the app stores name, phone,
   school data; uses push; **collects precise location — only from van drivers, only during a trip, shared
   with the school and the parents on that van**), privacy policy URL, content rating, and the
   **sensitive permission declarations** below.

## iOS release

1. Apple Developer account → register the bundle id, enable Push Notifications.
2. Open `ios/Runner.xcworkspace` in Xcode → Runner → *Signing & Capabilities*: select the team, set
   the bundle id, add Push Notifications + Background Modes (Remote notifications).
3. The project's iOS deployment target is 12.0; the Firebase Messaging plugin needs **iOS 13+** —
   raise *Minimum Deployments* to 13.0 (and `platform :ios, '13.0'` in the generated `Podfile`).
   The bundle id in the project is still `com.acadivo.acadivo`.
4. `Info.plist` already has the location texts (`NSLocationWhenInUseUsageDescription`,
   `NSLocationAlwaysAndWhenInUseUsageDescription`) and `UIBackgroundModes` = `remote-notification`,
   `location`. In *App Store Connect → App Review Information* explain that background location is used
   only by school-van drivers during a trip they started, and give the reviewer a demo driver login
   (create one on a demo server: Transport → Drivers).
5. Build and upload:
   ```bash
   flutter build ipa --release --dart-define=API_BASE_URL=https://api.your-domain.pk/api/v1
   # upload build/ios/ipa/*.ipa with Xcode Organizer or Transporter → TestFlight → App Store
   ```

## Release checklist

1. API live on HTTPS and reachable from a phone on mobile data.
2. Firebase files in place (`google-services.json`, `GoogleService-Info.plist`), APNs key uploaded.
3. Version raised in `pubspec.yaml`.
4. Build with every `--dart-define` you need: `API_BASE_URL` (always), `MAP_TILE_URL` (own tile server),
   `SOCKET_URL` (only if realtime is elsewhere).
5. Test on a real low-end Android phone: sign in for each role, a push notification with the app closed,
   a driver trip with the screen off for 10 minutes (the van moves on a parent's phone), an online class
   join, Urdu + dark mode.
6. Store listings: name, Urdu + English description, screenshots, privacy policy URL (must mention
   location for drivers, children's data and push), support email, content rating.
7. Upload to an internal / TestFlight track first, then production.

## Behaviour summary

- **Roles**: student, parent (with child switcher for siblings), teacher, principal, administration,
  super admin, **van driver** (My van: start/end trips, mark riders, report delays) and **alumni**
  (events, directory, jobs, mentorship, profile) — each sees only its own feature tiles.
- **Online classes and online PTMs** open the Jitsi room (or the teacher's Zoom/Meet link) in the browser
  or the Jitsi Meet app; recordings open in the browser.
- **AI**: teachers get "write / improve with AI" on the answer screen, students "Check & explain with AI",
  parents the **AI study helper** tile, principals/administration **Plan & billing**, super admins
  **AI & pricing**.
- **Offline**: every screen shows the last saved data first; attendance marking and student
  questions made offline are queued and sent on reconnect. Cached data is per user and wiped on sign-out.
- **Languages**: English and Urdu (right-to-left, bundled Noto Nastaliq Urdu). Dark mode.
- **Ads** appear only on the Offers page (or when an ad notification is tapped), never on work screens.
- **Security**: tokens in Android Keystore / iOS Keychain (`flutter_secure_storage`), automatic token
  refresh, HTTPS-only release builds.
- **Light on old phones**: no heavy animations, cached images, small payloads; `--split-per-abi` APKs.
