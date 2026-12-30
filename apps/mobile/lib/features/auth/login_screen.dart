import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/settings.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../common/widgets.dart';
import '../shell/sky_header.dart';
import 'auth_controller.dart';
import 'password_otp_screen.dart';

/// The Acadivo mark: a pine tile with the school and the marigold stroke.
class AcadivoMark extends StatelessWidget {
  const AcadivoMark({super.key, this.size = 64});
  final double size;
  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          gradient: const LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [Color(0xFF1C8A6B), Color(0xFF0C5441)],
          ),
          borderRadius: BorderRadius.circular(size * 0.28),
          boxShadow: [BoxShadow(color: const Color(0xFF0B3B2E).withValues(alpha: 0.28), blurRadius: size * 0.28, offset: Offset(0, size * 0.1))],
        ),
        child: Stack(alignment: Alignment.center, children: [
          Positioned(top: size * 0.17, child: Icon(Icons.school_rounded, color: Colors.white, size: size * 0.52)),
          Positioned(
            bottom: size * 0.17,
            child: Container(
              width: size * 0.36,
              height: size * 0.065,
              decoration: BoxDecoration(color: AppTheme.marigold, borderRadius: BorderRadius.circular(size)),
            ),
          ),
        ]),
      );
}

/// Brand header used on the splash and sign-in screens. [onSky]: white text for the sky picture.
class BrandHeader extends StatelessWidget {
  const BrandHeader({super.key, this.subtitle, this.onSky = false});
  final String? subtitle;
  final bool onSky;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    const shadow = [Shadow(color: Color(0x59000000), blurRadius: 10, offset: Offset(0, 1))];
    return Column(mainAxisSize: MainAxisSize.min, children: [
      const AcadivoMark(size: 76),
      const SizedBox(height: 14),
      Text('Acadivo',
          style: TextStyle(
              fontFamily: AppTheme.headingFont,
              fontSize: 30,
              fontWeight: FontWeight.w700,
              letterSpacing: -0.4,
              height: 1.2,
              color: onSky ? Colors.white : s.onSurface,
              shadows: onSky ? shadow : null)),
      const SizedBox(height: 2),
      Text(subtitle ?? context.tr('Your school, in your hand'),
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: onSky ? Colors.white.withValues(alpha: 0.94) : s.onSurfaceVariant,
              fontWeight: onSky ? FontWeight.w500 : null,
              shadows: onSky ? shadow : null)),
    ]);
  }
}

/// EN / اردو switch shown before sign-in: big, because it is the first thing an
/// Urdu reader needs.
class LanguageToggle extends ConsumerWidget {
  const LanguageToggle({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final urdu = ref.watch(settingsProvider.select((s) => s.isUrdu));
    final s = Theme.of(context).colorScheme;
    Widget option(bool value, String label, {bool nastaliq = false}) {
      final on = urdu == value;
      return Semantics(
        button: true,
        selected: on,
        label: label,
        excludeSemantics: true,
        child: GestureDetector(
          key: Key(value ? 'lang-ur' : 'lang-en'),
          behavior: HitTestBehavior.opaque,
          onTap: () {
            Haptics.tick();
            ref.read(settingsProvider.notifier).setLocale(Locale(value ? 'ur' : 'en'));
          },
          child: AnimatedContainer(
            duration: Motion.fast,
            constraints: const BoxConstraints(minWidth: 76, minHeight: 40),
            padding: const EdgeInsets.symmetric(horizontal: 14),
            alignment: Alignment.center,
            decoration: BoxDecoration(color: on ? s.primary : Colors.transparent, borderRadius: BorderRadius.circular(999)),
            child: Text(label,
                style: TextStyle(
                    fontFamily: nastaliq ? AppTheme.urduFont : AppTheme.headingFont,
                    fontSize: nastaliq ? 16 : 14,
                    height: nastaliq ? 1.6 : 1.2,
                    fontWeight: FontWeight.w600,
                    color: on ? s.onPrimary : s.onSurface)),
          ),
        ),
      );
    }

    return Directionality(
      // Always "English | اردو" in this order, whatever the language.
      textDirection: TextDirection.ltr,
      child: Container(
        padding: const EdgeInsets.all(4),
        decoration: BoxDecoration(
          color: AppTheme.cardColor(s).withValues(alpha: 0.96),
          borderRadius: BorderRadius.circular(999),
          boxShadow: const [BoxShadow(color: Color(0x33000000), blurRadius: 12, offset: Offset(0, 3))],
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          option(false, 'English'),
          option(true, 'اردو', nastaliq: true),
        ]),
      ),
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
  final _idFocus = FocusNode();
  final _passwordFocus = FocusNode();
  bool _busy = false;
  bool _hide = true;
  String? _error;

  /// 401 INVALID_CREDENTIALS: the ID may simply have no password yet — offer "First login".
  bool _firstLoginHint = false;

  @override
  void dispose() {
    _id.dispose();
    _password.dispose();
    _idFocus.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    // The button is always enabled: when something is missing it says what, and
    // the cursor jumps to that field.
    if (!(_form.currentState?.validate() ?? false)) {
      Haptics.error();
      (_id.text.trim().length < 3 ? _idFocus : _passwordFocus).requestFocus();
      return;
    }
    FocusScope.of(context).unfocus();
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
    final t = Theme.of(context);
    final s = t.colorScheme;
    final top = MediaQuery.paddingOf(context).top;
    final marigold = context.area(Area.marigold);
    return Scaffold(
      body: SingleChildScrollView(
        padding: EdgeInsets.only(bottom: MediaQuery.paddingOf(context).bottom + 24),
        child: Column(children: [
          // The school-day sky with the brand; the language switch is the first thing on it.
          SkyBanner(
            height: top + 276,
            ground: 56,
            child: Stack(children: [
              PositionedDirectional(top: top + 12, end: 16, child: const LanguageToggle()),
              PositionedDirectional(
                start: 24,
                end: MediaQuery.sizeOf(context).width * (1 - kSkyTextWidth),
                bottom: 74,
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                  const AcadivoMark(size: 52),
                  const SizedBox(height: 10),
                  // The name is one word: on a narrow phone with large text it shrinks, it never breaks.
                  const FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: AlignmentDirectional.centerStart,
                    child: Text('Acadivo',
                        key: Key('login-wordmark'),
                        maxLines: 1,
                        softWrap: false,
                        style: TextStyle(
                            fontFamily: AppTheme.headingFont,
                            fontSize: 30,
                            fontWeight: FontWeight.w700,
                            letterSpacing: -0.4,
                            height: 1.15,
                            color: Colors.white,
                            shadows: [Shadow(color: Color(0x59000000), blurRadius: 10, offset: Offset(0, 1))])),
                  ),
                  Text(context.tr('Your school, in your hand'), style: SkyText.subtitle(context).copyWith(fontSize: context.isUrdu ? 15 : 14)),
                ]),
              ),
            ]),
          ),
          Transform.translate(
            offset: const Offset(0, -40),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 440),
                child: Form(
                  key: _form,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    AppCard(
                      radius: 24,
                      padding: const EdgeInsets.fromLTRB(18, 20, 18, 12),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        Text(context.tr('Welcome'), style: t.textTheme.headlineSmall),
                        Text(context.tr('Your ID and password are given by your school.'), style: t.textTheme.bodySmall),
                        const SizedBox(height: 18),
                        TextFormField(
                          key: const Key('login-id'),
                          controller: _id,
                          focusNode: _idFocus,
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
                          focusNode: _passwordFocus,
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
                                style: t.textTheme.bodySmall),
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
                        const SizedBox(height: 18),
                        BusyButton(
                          key: const Key('login-submit'),
                          label: context.tr('Sign in'),
                          icon: Icons.login_rounded,
                          busy: _busy,
                          onPressed: _submit,
                        ),
                        const SizedBox(height: 4),
                        TextButton(
                          onPressed: _busy ? null : () => _openOtp(OtpMode.forgot),
                          child: Text(context.tr('Forgot password?')),
                        ),
                      ]),
                    ),
                    const SizedBox(height: 14),
                    // First time here: always in sight, never hidden behind an error.
                    AppCard(
                      key: const Key('login-first-time'),
                      onTap: _busy ? null : () => _openOtp(OtpMode.firstLogin),
                      color: Color.alphaBlend(marigold.soft, AppTheme.cardColor(s)),
                      child: Row(children: [
                        const AreaIcon(Area.marigold, Icons.family_restroom_rounded, size: 46),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(context.tr('Parent? First time here?'), style: t.textTheme.titleSmall),
                            Text(context.tr('Set your password with a code sent to your phone'), style: t.textTheme.bodySmall),
                          ]),
                        ),
                        const Chevron(),
                      ]),
                    ),
                  ]),
                ),
              ),
            ),
          ),
        ]),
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
