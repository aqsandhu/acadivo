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
3. `android/app/build.gradle` currently signs release builds with the **debug key**
   (`signingConfig = signingConfigs.debug`). Before publishing, add a `release` signing config that
   reads `key.properties` (standard Flutter template:
   <https://docs.flutter.dev/deployment/android#configure-signing-in-gradle>) and use it in `buildTypes.release`.
4. Set the version in `pubspec.yaml` (`version: 1.0.0+1` = name + build number; raise the build
   number for every upload).
5. Build:
   ```bash
   flutter build appbundle --release --dart-define=API_BASE_URL=https://api.your-domain.pk/api/v1
   # → build/app/outputs/bundle/release/app-release.aab  (upload to Google Play Console)
   flutter build apk --release --split-per-abi --dart-define=API_BASE_URL=…   # small APKs for direct sharing
   ```
6. Play Console: enable **Play App Signing**, fill the Data safety form (the app stores name, phone,
   school data; uses push), privacy policy URL, content rating.

## iOS release

1. Apple Developer account → register the bundle id, enable Push Notifications.
2. Open `ios/Runner.xcworkspace` in Xcode → Runner → *Signing & Capabilities*: select the team, set
   the bundle id, add Push Notifications + Background Modes (Remote notifications).
3. The project's iOS deployment target is 12.0; the Firebase Messaging plugin needs **iOS 13+** —
   raise *Minimum Deployments* to 13.0 (and `platform :ios, '13.0'` in the generated `Podfile`).
4. Build and upload:
   ```bash
   flutter build ipa --release --dart-define=API_BASE_URL=https://api.your-domain.pk/api/v1
   # upload build/ios/ipa/*.ipa with Xcode Organizer or Transporter → TestFlight → App Store
   ```

## Behaviour summary

- **Roles**: student, parent (with child switcher for siblings), teacher, principal, administration,
  super admin — each sees only its own feature tiles.
- **Offline**: every screen shows the last saved data first; attendance marking and student
  questions made offline are queued and sent on reconnect. Cached data is per user and wiped on sign-out.
- **Languages**: English and Urdu (right-to-left, bundled Noto Nastaliq Urdu). Dark mode.
- **Ads** appear only on the Offers page (or when an ad notification is tapped), never on work screens.
- **Security**: tokens in Android Keystore / iOS Keychain (`flutter_secure_storage`), automatic token
  refresh, HTTPS-only release builds.
- **Light on old phones**: no heavy animations, cached images, small payloads; `--split-per-abi` APKs.
