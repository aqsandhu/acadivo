import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/settings.dart';
import '../../l10n/l10n.dart';
import '../common/widgets.dart';
import 'auth_controller.dart';
import 'password_otp_screen.dart';

/// Brand header used on the sign-in screens.
class BrandHeader extends StatelessWidget {
  const BrandHeader({super.key, this.subtitle});
  final String? subtitle;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return Column(children: [
      Container(
        width: 84,
        height: 84,
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [s.primary, s.tertiary],
          ),
          borderRadius: BorderRadius.circular(26),
          boxShadow: [BoxShadow(color: s.primary.withValues(alpha: 0.3), blurRadius: 24, offset: const Offset(0, 10))],
        ),
        child: const Icon(Icons.school_rounded, color: Colors.white, size: 44),
      ),
      const SizedBox(height: 16),
      Text('Acadivo',
          style: Theme.of(context)
              .textTheme
              .headlineMedium
              ?.copyWith(fontWeight: FontWeight.w800, letterSpacing: -0.5, fontFamily: 'Roboto', height: 1.2)),
      const SizedBox(height: 4),
      Text(subtitle ?? context.tr('Your school, in your hand'),
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: s.onSurfaceVariant)),
    ]);
  }
}

/// EN / اردو switch shown before sign-in.
class LanguageToggle extends ConsumerWidget {
  const LanguageToggle({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final urdu = ref.watch(settingsProvider.select((s) => s.isUrdu));
    return SegmentedButton<bool>(
      showSelectedIcon: false,
      style: const ButtonStyle(visualDensity: VisualDensity.compact),
      segments: const [
        ButtonSegment(value: false, label: Text('English')),
        ButtonSegment(value: true, label: Text('اردو', style: TextStyle(fontFamily: 'NotoNastaliqUrdu', height: 1.6))),
      ],
      selected: {urdu},
      onSelectionChanged: (v) => ref.read(settingsProvider.notifier).setLocale(Locale(v.first ? 'ur' : 'en')),
    );
  }
}

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});
  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _id = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  bool _hide = true;
  String? _error;

  /// 401 INVALID_CREDENTIALS: the ID may simply have no password yet — offer "First login".
  bool _firstLoginHint = false;

  @override
  void dispose() {
    _id.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    if (!(_form.currentState?.validate() ?? false)) return;
    setState(() {
      _busy = true;
      _error = null;
      _firstLoginHint = false;
    });
    try {
      final outcome = await ref.read(authProvider.notifier).login(_id.text, _password.text);
      if (!mounted) return;
      switch (outcome) {
        case LoginSuccess():
          break; // the router moves to the dashboard
        case LoginNeedsTwoFactor(:final tempToken):
          await push(context, TwoFactorScreen(tempToken: tempToken));
        case LoginNeedsPasswordSetup(:final uniqueId, :final setupToken):
          await _openOtp(OtpMode.firstLogin, uniqueId, setupToken);
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = errorText(context, e);
          _firstLoginHint = e is ApiException && e.code == 'INVALID_CREDENTIALS';
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openOtp(OtpMode mode, [String? id, String setupToken = '']) async {
    final doneId = await push<String>(
        context, PasswordOtpScreen(mode: mode, initialId: id ?? _id.text.trim().toUpperCase(), setupToken: setupToken));
    if (doneId != null && mounted) {
      _id.text = doneId;
      _password.clear();
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 16, 24, 24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Form(
                key: _form,
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  const Align(alignment: AlignmentDirectional.centerEnd, child: LanguageToggle()),
                  const SizedBox(height: 20),
                  const BrandHeader(),
                  const SizedBox(height: 32),
                  TextFormField(
                    key: const Key('login-id'),
                    controller: _id,
                    autocorrect: false,
                    enableSuggestions: false,
                    textCapitalization: TextCapitalization.characters,
                    textDirection: TextDirection.ltr,
                    textInputAction: TextInputAction.next,
                    autofillHints: const [AutofillHints.username],
                    decoration: InputDecoration(
                      labelText: context.tr('Your ID'),
                      hintText: 'STD-LHR001-0123',
                      prefixIcon: const Icon(Icons.badge_outlined),
                    ),
                    validator: (v) => (v ?? '').trim().length < 3 ? context.tr('Enter your ID') : null,
                  ),
                  const SizedBox(height: 14),
                  TextFormField(
                    key: const Key('login-password'),
                    controller: _password,
                    obscureText: _hide,
                    textDirection: TextDirection.ltr,
                    autofillHints: const [AutofillHints.password],
                    onFieldSubmitted: (_) => _submit(),
                    decoration: InputDecoration(
                      labelText: context.tr('Password'),
                      prefixIcon: const Icon(Icons.lock_outline_rounded),
                      suffixIcon: IconButton(
                        tooltip: context.tr(_hide ? 'Show password' : 'Hide password'),
                        icon: Icon(_hide ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                        onPressed: () => setState(() => _hide = !_hide),
                      ),
                    ),
                    validator: (v) => (v ?? '').isEmpty ? context.tr('Enter your password') : null,
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 12),
                    Container(
                      key: const Key('login-error'),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(color: s.errorContainer, borderRadius: BorderRadius.circular(12)),
                      child: Row(children: [
                        Icon(Icons.error_outline_rounded, color: s.onErrorContainer, size: 20),
                        const SizedBox(width: 8),
                        Expanded(child: Text(_error!, style: TextStyle(color: s.onErrorContainer))),
                      ]),
                    ),
                    if (_firstLoginHint) ...[
                      const SizedBox(height: 6),
                      Text(context.tr('New ID, or never set a password? Set your password first with a code to your phone.'),
                          style: Theme.of(context).textTheme.bodySmall?.copyWith(color: s.onSurfaceVariant)),
                      Align(
                        alignment: AlignmentDirectional.centerStart,
                        child: TextButton.icon(
                          key: const Key('login-first-login-hint'),
                          onPressed: _busy ? null : () => _openOtp(OtpMode.firstLogin, _id.text.trim().toUpperCase()),
                          icon: const Icon(Icons.key_rounded, size: 18),
                          label: Text(context.tr('First login / Set password')),
                        ),
                      ),
                    ],
                  ],
                  const SizedBox(height: 20),
                  BusyButton(
                    key: const Key('login-submit'),
                    label: context.tr('Sign in'),
                    icon: Icons.login_rounded,
                    busy: _busy,
                    onPressed: _submit,
                  ),
                  const SizedBox(height: 8),
                  TextButton(
                    onPressed: _busy ? null : () => _openOtp(OtpMode.forgot),
                    child: Text(context.tr('Forgot password?')),
                  ),
                  const SizedBox(height: 12),
                  AppCard(
                    onTap: _busy ? null : () => _openOtp(OtpMode.firstLogin),
                    color: s.secondaryContainer.withValues(alpha: 0.6),
                    child: Row(children: [
                      Icon(Icons.family_restroom_rounded, color: s.onSecondaryContainer),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(context.tr('Parent? First time here?'),
                              style: Theme.of(context).textTheme.titleSmall?.copyWith(color: s.onSecondaryContainer)),
                          Text(context.tr('Set your password with a code sent to your phone'),
                              style: Theme.of(context).textTheme.bodySmall?.copyWith(color: s.onSecondaryContainer)),
                        ]),
                      ),
                      Icon(Icons.chevron_right_rounded, color: s.onSecondaryContainer),
                    ]),
                  ),
                  const SizedBox(height: 20),
                  Text(
                    context.tr('Your ID and password are given by your school.'),
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(color: s.onSurfaceVariant),
                  ),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Second step of sign-in for accounts with two-factor authentication.
class TwoFactorScreen extends ConsumerStatefulWidget {
  const TwoFactorScreen({super.key, required this.tempToken});
  final String tempToken;
  @override
  ConsumerState<TwoFactorScreen> createState() => _TwoFactorScreenState();
}

class _TwoFactorScreenState extends ConsumerState<TwoFactorScreen> {
  final _code = TextEditingController();
  final _backup = TextEditingController();
  bool _useBackup = false;
  bool _busy = false;

  @override
  void dispose() {
    _code.dispose();
    _backup.dispose();
    super.dispose();
  }

  Future<void> _verify() async {
    if (_busy) return;
    final code = _useBackup ? _backup.text.trim().toUpperCase() : _code.text.trim();
    if (_useBackup) {
      // Backup codes look like A1B2C-3D4E5 (10 letters/digits, dash optional).
      if (code.replaceAll(RegExp(r'[\s-]'), '').length != 10) {
        showToast(context, context.tr('Enter the 10-character backup code'), error: true);
        return;
      }
    } else if (code.length != 6) {
      showToast(context, context.tr('Enter the 6-digit code'), error: true);
      return;
    }
    setState(() => _busy = true);
    final ok = await guard(context, () => ref.read(authProvider.notifier).verifyTwoFactor(code, widget.tempToken));
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.of(context).popUntil((r) => r.isFirst);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(context.tr('Security code'))),
        body: SafeArea(
          child: ListView(padding: const EdgeInsets.all(24), children: [
            Icon(_useBackup ? Icons.key_rounded : Icons.verified_user_outlined,
                size: 56, color: Theme.of(context).colorScheme.primary),
            const SizedBox(height: 16),
            Text(
                context.tr(_useBackup
                    ? 'Enter one of the backup codes you saved when you turned on two-step sign in. Each code works once.'
                    : 'Open your authenticator app and enter the 6-digit code.'),
                textAlign: TextAlign.center),
            const SizedBox(height: 24),
            if (_useBackup)
              TextField(
                key: const Key('backup-code-field'),
                controller: _backup,
                autofocus: true,
                textAlign: TextAlign.center,
                textDirection: TextDirection.ltr,
                textCapitalization: TextCapitalization.characters,
                autocorrect: false,
                enableSuggestions: false,
                maxLength: 11,
                inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[A-Za-z0-9-]'))],
                style: const TextStyle(fontSize: 22, letterSpacing: 3, fontWeight: FontWeight.w700, height: 1.2, fontFamily: 'monospace'),
                decoration: const InputDecoration(counterText: '', hintText: 'XXXXX-XXXXX'),
                onSubmitted: (_) => _verify(),
              )
            else
              OtpField(controller: _code, onDone: _verify),
            const SizedBox(height: 24),
            BusyButton(label: context.tr('Verify'), busy: _busy, onPressed: _verify),
            const SizedBox(height: 8),
            TextButton(
              key: const Key('toggle-backup-code'),
              onPressed: _busy ? null : () => setState(() => _useBackup = !_useBackup),
              child: Text(context.tr(_useBackup ? 'Use the authenticator app instead' : 'Lost your phone? Use a backup code')),
            ),
          ]),
        ),
      );
}
