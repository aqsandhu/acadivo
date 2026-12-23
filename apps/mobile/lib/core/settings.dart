/// User settings kept on the device: language, theme and per-type
/// notification sound switches.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../constants/shared_contract.dart';
import 'providers.dart';
import 'storage.dart';

class AppSettings {
  const AppSettings({
    this.themeMode = ThemeMode.system,
    this.locale = const Locale('en'),
    this.soundEnabled = true,
    this.mutedCategories = const {},
    this.languageChosen = false,
  });

  final ThemeMode themeMode;
  final Locale locale;

  /// Master switch for notification sound.
  final bool soundEnabled;

  /// Notification categories whose sound is switched off.
  final Set<String> mutedCategories;
  final bool languageChosen;

  bool get isUrdu => locale.languageCode == 'ur';

  /// Should a notification of [type] (API NotificationType) play a sound?
  bool soundFor(String? type) => soundEnabled && !mutedCategories.contains(NotificationCategories.forType(type));

  bool categorySound(String category) => !mutedCategories.contains(category);

  AppSettings copyWith({
    ThemeMode? themeMode,
    Locale? locale,
    bool? soundEnabled,
    Set<String>? mutedCategories,
    bool? languageChosen,
  }) =>
      AppSettings(
        themeMode: themeMode ?? this.themeMode,
        locale: locale ?? this.locale,
        soundEnabled: soundEnabled ?? this.soundEnabled,
        mutedCategories: mutedCategories ?? this.mutedCategories,
        languageChosen: languageChosen ?? this.languageChosen,
      );

  Map<String, dynamic> toJson() => {
        'theme': themeMode.name,
        'lang': locale.languageCode,
        'sound': soundEnabled,
        'muted': mutedCategories.toList(),
        'langChosen': languageChosen,
      };

  factory AppSettings.fromJson(dynamic j) {
    if (j is! Map) return const AppSettings();
    final muted = j['muted'];
    return AppSettings(
      themeMode: ThemeMode.values.firstWhere((m) => m.name == j['theme'], orElse: () => ThemeMode.system),
      locale: Locale(j['lang'] == 'ur' ? 'ur' : 'en'),
      soundEnabled: j['sound'] != false,
      mutedCategories: muted is List
          ? muted.map((e) => e.toString()).where(NotificationCategories.all.contains).toSet()
          : const {},
      languageChosen: j['langChosen'] == true,
    );
  }
}

class SettingsController extends StateNotifier<AppSettings> {
  SettingsController(this._store) : super(AppSettings.fromJson(_store.getJson(_key)));
  final KeyValueStore _store;
  static const _key = 'settings.app';

  /// Optional hook: pushes sound preferences to the API (best effort).
  Future<void> Function(AppSettings settings)? onSoundChanged;

  void _set(AppSettings s, {bool sound = false}) {
    state = s;
    _store.putJson(_key, s.toJson());
    if (sound) onSoundChanged?.call(s);
  }

  void setTheme(ThemeMode m) => _set(state.copyWith(themeMode: m));
  void setLocale(Locale l) => _set(state.copyWith(locale: l, languageChosen: true));

  /// Follows the language saved on the account (after sign-in on a device where no language
  /// was picked yet), without marking it as chosen here.
  void applyServerLocale(Locale l) {
    if (l.languageCode != state.locale.languageCode) _set(state.copyWith(locale: l));
  }
  void setSoundEnabled(bool v) => _set(state.copyWith(soundEnabled: v), sound: true);
  void setCategorySound(String category, bool on) {
    final muted = {...state.mutedCategories};
    on ? muted.remove(category) : muted.add(category);
    _set(state.copyWith(mutedCategories: muted), sound: true);
  }

  /// Applies the sound preferences stored on the server (after sign-in),
  /// without echoing them back.
  void applyServerSound({required bool soundEnabled, required Set<String> mutedCategories}) =>
      _set(state.copyWith(soundEnabled: soundEnabled, mutedCategories: mutedCategories));
}

final settingsProvider = StateNotifierProvider<SettingsController, AppSettings>(
  (ref) => SettingsController(ref.watch(kvStoreProvider)),
);
