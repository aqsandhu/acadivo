import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/settings.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../auth/auth_controller.dart';
import '../auth/password_otp_screen.dart';
import '../common/form_page.dart';
import '../common/widgets.dart';

/// Pushes the device's sound switches to the API so background pushes
/// (shown by the system) also follow them.
Future<void> syncSoundSettings(WidgetRef ref, AppSettings s) async {
  try {
    await ref.read(actionsProvider).saveSoundPreferences(
      soundEnabled: s.soundEnabled,
      categorySound: {for (final c in NotificationCategories.all) c: s.categorySound(c)},
    );
  } catch (_) {
    // Offline: the local setting still applies to notifications shown in-app.
  }
}

/// Loads the sound switches saved on the server (called after sign-in).
Future<void> loadSoundSettings(WidgetRef ref) async {
  try {
    final r = await ref.read(apiProvider).get(ApiConstants.notificationPreferences);
    final muted = <String>{
      for (final c in jList(r.data, const ['categories']))
        if (!jBool(c, ['soundEnabled'], true)) jStr(c, ['category']),
    };
    ref
        .read(settingsProvider.notifier)
        .applyServerSound(soundEnabled: jBool(r.data, ['soundEnabled'], true), mutedCategories: muted);
  } catch (_) {}
}

/// Keeps the app language and the account's saved language in step (called after sign-in).
/// The API writes notifications (in-app, push, SMS) in the saved language, so a language picked
/// on this phone is saved on the account; a phone where none was picked follows the account.
Future<void> syncLanguage(WidgetRef ref) async {
  final settings = ref.read(settingsProvider);
  final api = ref.read(apiProvider);
  try {
    if (settings.languageChosen) {
      await api.put(ApiConstants.usersMePreferences, body: {'language': settings.locale.languageCode});
      return;
    }
    final r = await api.get(ApiConstants.usersMePreferences);
    final saved = jStr(r.data, ['language']);
    if (saved == 'ur' || saved == 'en') ref.read(settingsProvider.notifier).applyServerLocale(Locale(saved));
  } catch (_) {
    // Offline: the next sign-in tries again.
  }
}

/// Saves a language switched while signed in.
Future<void> saveLanguage(WidgetRef ref, String code) async {
  try {
    await ref.read(apiProvider).put(ApiConstants.usersMePreferences, body: {'language': code});
  } catch (_) {}
}

const _categoryLabels = {
  NotificationCategories.message: ('Messages', Icons.chat_bubble_outline_rounded),
  NotificationCategories.announcement: ('Announcements and notices', Icons.campaign_outlined),
  NotificationCategories.homework: ('Homework', Icons.menu_book_outlined),
  NotificationCategories.attendance: ('Attendance alerts', Icons.event_busy_outlined),
  NotificationCategories.fee: ('Fee reminders', Icons.payments_outlined),
  NotificationCategories.result: ('Results and reports', Icons.emoji_events_outlined),
  NotificationCategories.event: ('Timetable changes', Icons.schedule_rounded),
  NotificationCategories.system: ('Offers and other', Icons.local_offer_outlined),
};

/// "Notification settings": the user turns the SOUND on/off, per kind of
/// notification. Notifications themselves always arrive and stay in history.
class NotificationSettingsScreen extends ConsumerWidget {
  const NotificationSettingsScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(settingsProvider);
    final ctrl = ref.read(settingsProvider.notifier);
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Notification sound'))),
      body: ListView(padding: kPagePadding, children: [
        AppCard(
          padding: EdgeInsets.zero,
          child: SwitchListTile(
            key: const Key('sound-master'),
            secondary: Icon(s.soundEnabled ? Icons.volume_up_rounded : Icons.volume_off_rounded),
            title: Text(context.tr('Notification sound')),
            subtitle: Text(context.tr('Turn off to receive all notifications silently')),
            value: s.soundEnabled,
            onChanged: (v) {
              ctrl.setSoundEnabled(v);
              syncSoundSettings(ref, ref.read(settingsProvider));
            },
          ),
        ),
        SectionTitle(context.tr('Sound for each kind')),
        AppCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            for (final c in NotificationCategories.all)
              SwitchListTile(
                key: Key('sound-$c'),
                secondary: Icon(_categoryLabels[c]!.$2),
                title: Text(context.tr(_categoryLabels[c]!.$1)),
                value: s.soundEnabled && s.categorySound(c),
                onChanged: s.soundEnabled
                    ? (v) {
                        ctrl.setCategorySound(c, v);
                        syncSoundSettings(ref, ref.read(settingsProvider));
                      }
                    : null,
              ),
          ]),
        ),
        const SizedBox(height: 12),
        Text(
          context.tr('You will still receive every notification. This only changes the sound.'),
          style: Theme.of(context).textTheme.bodySmall,
        ),
      ]),
    );
  }
}

class ChangePasswordScreen extends ConsumerWidget {
  const ChangePasswordScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('Change password'),
        submitLabel: 'Save password',
        successMessage: context.tr('Password changed'),
        fields: const [
          FieldSpec('currentPassword', 'Current password', type: FieldType.text),
          FieldSpec('newPassword', 'New password',
              type: FieldType.password, hint: 'At least 8 characters, with a letter and a number'),
        ],
        onSubmit: (v, _) => ref.read(authProvider.notifier).changePassword(v['currentPassword'], v['newPassword']),
      );
}

/// Optional two-factor authentication (authenticator app).
class TwoFactorSettingsScreen extends ConsumerStatefulWidget {
  const TwoFactorSettingsScreen({super.key});
  @override
  ConsumerState<TwoFactorSettingsScreen> createState() => _TwoFactorSettingsScreenState();
}

class _TwoFactorSettingsScreenState extends ConsumerState<TwoFactorSettingsScreen> {
  final _code = TextEditingController();
  final _password = TextEditingController();
  Json? _setup;
  bool _busy = false;

  @override
  void dispose() {
    _code.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() f, {String? success}) async {
    setState(() => _busy = true);
    await guard(context, f, success: success);
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _showBackupCodes(List<dynamic> codes) => showDialog<void>(
        context: context,
        builder: (c) => AlertDialog(
          title: Text(c.tr('Save your backup codes')),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(c.tr('If you lose your phone, each code lets you sign in once. Keep them somewhere safe.')),
            const SizedBox(height: 12),
            SelectableText(codes.join('\n'),
                textDirection: TextDirection.ltr, style: const TextStyle(fontFamily: 'monospace', fontSize: 16, height: 1.5)),
          ]),
          actions: [
            TextButton(
              onPressed: () {
                Clipboard.setData(ClipboardData(text: codes.join('\n')));
                showToast(context, context.tr('Copied'));
              },
              child: Text(c.tr('Copy')),
            ),
            FilledButton(onPressed: () => Navigator.pop(c), child: Text(c.tr('Done'))),
          ],
        ),
      );

  @override
  Widget build(BuildContext context) {
    final enabled = ref.watch(currentUserProvider)?.twoFactorEnabled ?? false;
    final api = ref.read(apiProvider);
    final auth = ref.read(authProvider.notifier);
    final t = Theme.of(context);
    final secret = jStr(_setup, ['secret', 'base32', 'manualEntryKey']);
    final qr = jStr(_setup, ['qrCode', 'qrCodeDataUrl', 'qr']);
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Two-step sign in'))),
      body: ListView(padding: kPagePadding, children: [
        AppCard(
          child: Row(children: [
            Icon(enabled ? Icons.verified_user_rounded : Icons.shield_outlined, color: t.colorScheme.primary, size: 32),
            const SizedBox(width: 12),
            Expanded(
              child: Text(context.tr(enabled
                  ? 'Two-step sign in is ON. A code from your authenticator app is needed at sign in.'
                  : 'Extra safety (optional): besides your password, a code from an authenticator app is asked at sign in.')),
            ),
          ]),
        ),
        const SizedBox(height: 16),
        if (!enabled && _setup == null)
          BusyButton(
            label: context.tr('Turn on'),
            busy: _busy,
            onPressed: () => _run(() async {
              final r = await api.post(ApiConstants.twoFactorSetup, body: const <String, dynamic>{});
              setState(() => _setup = r.map);
            }),
          ),
        if (!enabled && _setup != null) ...[
          Text(context.tr('1. Add this key to Google Authenticator (or a similar app):')),
          const SizedBox(height: 8),
          if (qr.startsWith('data:image'))
            Center(
              child: Container(
                color: Colors.white,
                padding: const EdgeInsets.all(8),
                child: Image.memory(base64Decode(qr.split(',').last), width: 180, height: 180),
              ),
            ),
          if (secret.isNotEmpty)
            AppCard(
              onTap: () {
                Clipboard.setData(ClipboardData(text: secret));
                showToast(context, context.tr('Copied'));
              },
              child: Row(children: [
                Expanded(
                    child: SelectableText(secret,
                        textDirection: TextDirection.ltr, style: const TextStyle(fontFamily: 'monospace', fontSize: 16))),
                const Icon(Icons.copy_rounded, size: 18),
              ]),
            ),
          const SizedBox(height: 16),
          Text(context.tr('2. Enter the 6-digit code shown in the app:')),
          const SizedBox(height: 8),
          OtpField(controller: _code),
          const SizedBox(height: 12),
          BusyButton(
            label: context.tr('Verify and turn on'),
            busy: _busy,
            onPressed: () => _run(() async {
              final r = await api.post(ApiConstants.twoFactorEnable, body: {'code': _code.text.trim()});
              await auth.refreshProfile();
              _code.clear();
              if (!mounted) return;
              setState(() => _setup = null);
              final codes = jAny(r.data, ['backupCodes', 'recoveryCodes']);
              if (codes is List && codes.isNotEmpty && context.mounted) await _showBackupCodes(codes);
            }, success: context.tr('Two-step sign in is now ON')),
          ),
        ],
        if (enabled) ...[
          Text(context.tr('To turn it off, enter your password and a code from your authenticator app:')),
          const SizedBox(height: 8),
          TextField(
            controller: _password,
            obscureText: true,
            textDirection: TextDirection.ltr,
            decoration: InputDecoration(labelText: context.tr('Password'), prefixIcon: const Icon(Icons.lock_outline_rounded)),
          ),
          const SizedBox(height: 12),
          OtpField(controller: _code),
          const SizedBox(height: 12),
          OutlinedButton(
            onPressed: _busy
                ? null
                : () => _run(() async {
                      await api.post(ApiConstants.twoFactorDisable,
                          body: {'password': _password.text, 'code': _code.text.trim()});
                      await auth.refreshProfile();
                      _code.clear();
                      _password.clear();
                    }, success: context.tr('Two-step sign in is now OFF')),
            child: Text(context.tr('Turn off')),
          ),
        ],
      ]),
    );
  }
}
