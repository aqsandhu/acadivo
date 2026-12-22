# Acadivo release shrinking rules (R8). Flutter and the plugins ship their own
# consumer rules; these cover the reflection-based pieces only.
-keep class io.flutter.plugins.** { *; }
-dontwarn io.flutter.embedding.**
# flutter_local_notifications stores scheduled notifications with Gson.
-keep class com.dexterous.** { *; }
-keepattributes Signature
-keepattributes *Annotation*
# Play Core is referenced by the Flutter engine but not bundled.
-dontwarn com.google.android.play.core.**
