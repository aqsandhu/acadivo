import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../l10n/l10n.dart';
import '../common/form_page.dart';
import '../common/widgets.dart';
import 'auth_controller.dart';

/// firstLogin: a parent (or any new account) sets a password for the first time.
/// forgot: any user resets a forgotten password.
/// Both: enter ID → code sent to the phone saved by the school → new password.
enum OtpMode { firstLogin, forgot }

class OtpField extends StatelessWidget {
  const OtpField({super.key, required this.controller, this.onDone});
  final TextEditingController controller;
  final VoidCallback? onDone;
  @override
  Widget build(BuildContext context) => TextField(
        key: const Key('otp-field'),
        controller: controller,
        keyboardType: TextInputType.number,
        textAlign: TextAlign.center,
        textDirection: TextDirection.ltr,
        maxLength: 6,
        autofillHints: const [AutofillHints.oneTimeCode],
        inputFormatters: [FilteringTextInputFormatter.digitsOnly],
        style: const TextStyle(fontSize: 28, letterSpacing: 10, fontWeight: FontWeight.w700, height: 1.2),
        decoration: const InputDecoration(counterText: '', hintText: '••••••'),
        onChanged: (v) {
          if (v.length == 6) onDone?.call();
        },
      );
}

class PasswordOtpScreen extends ConsumerStatefulWidget {
  const PasswordOtpScreen({super.key, required this.mode, this.initialId = ''});
  final OtpMode mode;
  final String initialId;
  @override
  ConsumerState<PasswordOtpScreen> createState() => _PasswordOtpScreenState();
}

class _PasswordOtpScreenState extends ConsumerState<PasswordOtpScreen> {
  late final _id = TextEditingController(text: widget.initialId);
  final _otp = TextEditingController();
  final _pass = TextEditingController();
  final _pass2 = TextEditingController();
  final _form = GlobalKey<FormState>();
  bool _codeSent = false;
  bool _busy = false;
  bool _hide = true;
  String _sentTo = '';
  int _wait = 0;
  Timer? _timer;

  bool get _first => widget.mode == OtpMode.firstLogin;

  @override
  void dispose() {
    _timer?.cancel();
    _id.dispose();
    _otp.dispose();
    _pass.dispose();
    _pass2.dispose();
    super.dispose();
  }

  void _startWait() {
    _timer?.cancel();
    setState(() => _wait = 60);
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) return t.cancel();
      setState(() => _wait--);
      if (_wait <= 0) t.cancel();
    });
  }

  Future<void> _sendCode() async {
    if (_id.text.trim().length < 3) {
      showToast(context, context.tr('Enter your ID'), error: true);
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() => _busy = true);
    final auth = ref.read(authProvider.notifier);
    final ok = await guard(context, () async {
      _sentTo = _first ? await auth.requestParentOtp(_id.text) : await auth.requestPasswordReset(_id.text);
    });
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (ok) _codeSent = true;
    });
    if (ok) _startWait();
  }

  Future<void> _save() async {
    if (!(_form.currentState?.validate() ?? false)) return;
    if (_otp.text.trim().length != 6) {
      showToast(context, context.tr('Enter the 6-digit code'), error: true);
      return;
    }
    setState(() => _busy = true);
    final auth = ref.read(authProvider.notifier);
    final nav = Navigator.of(context);
    var signedIn = false;
    final ok = await guard(context, () async {
      if (_first) {
        signedIn = await auth.setParentPassword(uniqueId: _id.text, otp: _otp.text, password: _pass.text);
      } else {
        await auth.resetPassword(uniqueId: _id.text, code: _otp.text, password: _pass.text);
      }
    });
    if (!ok) {
      if (mounted) setState(() => _busy = false);
      return;
    }
    if (signedIn) return; // the router has already opened the dashboard
    if (!mounted) return;
    setState(() => _busy = false);
    showToast(context, context.tr('Password saved. Please sign in.'));
    nav.pop(_id.text.trim().toUpperCase());
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(context.tr(_first ? 'Set your password' : 'Reset password'))),
      body: SafeArea(
        child: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(24), children: [
            _StepHeader(
              number: 1,
              title: context.tr('Enter your ID'),
              subtitle: context.tr(_first
                  ? 'Parent ID is on the admission slip (starts with PRT-).'
                  : 'The ID you use to sign in.'),
              done: _codeSent,
            ),
            const SizedBox(height: 12),
            TextFormField(
              key: const Key('otp-id'),
              controller: _id,
              enabled: !_codeSent,
              autocorrect: false,
              textCapitalization: TextCapitalization.characters,
              textDirection: TextDirection.ltr,
              decoration: InputDecoration(
                labelText: context.tr('Your ID'),
                hintText: _first ? 'PRT-LHR001-0123' : 'STD-LHR001-0123',
                prefixIcon: const Icon(Icons.badge_outlined),
              ),
            ),
            const SizedBox(height: 12),
            if (!_codeSent)
              BusyButton(
                key: const Key('otp-send'),
                label: context.tr('Send code to my phone'),
                icon: Icons.sms_outlined,
                busy: _busy,
                onPressed: _sendCode,
              )
            else ...[
              const SizedBox(height: 12),
              _StepHeader(
                number: 2,
                title: context.tr('Enter the code'),
                subtitle: _sentTo.isEmpty
                    ? context.tr('We sent a 6-digit code to the phone number saved by your school.')
                    : context.tr('We sent a 6-digit code to {phone}.', {'phone': _sentTo}),
              ),
              const SizedBox(height: 12),
              OtpField(controller: _otp),
              Align(
                alignment: AlignmentDirectional.centerEnd,
                child: TextButton(
                  onPressed: _wait > 0 || _busy ? null : _sendCode,
                  child: Text(_wait > 0
                      ? context.tr('Send again in {s}s', {'s': _wait})
                      : context.tr('Send code again')),
                ),
              ),
              _StepHeader(number: 3, title: context.tr('Choose a new password')),
              const SizedBox(height: 12),
              TextFormField(
                key: const Key('otp-password'),
                controller: _pass,
                obscureText: _hide,
                textDirection: TextDirection.ltr,
                decoration: InputDecoration(
                  labelText: context.tr('New password'),
                  prefixIcon: const Icon(Icons.lock_outline_rounded),
                  helperText: context.tr('At least 8 characters, with a letter and a number'),
                  helperMaxLines: 2,
                  suffixIcon: IconButton(
                    icon: Icon(_hide ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                    onPressed: () => setState(() => _hide = !_hide),
                  ),
                ),
                validator: (v) {
                  final p = passwordProblem(v ?? '');
                  return p == null ? null : context.tr(p);
                },
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _pass2,
                obscureText: _hide,
                textDirection: TextDirection.ltr,
                decoration: InputDecoration(
                  labelText: context.tr('Type the password again'),
                  prefixIcon: const Icon(Icons.lock_outline_rounded),
                ),
                validator: (v) => v != _pass.text ? context.tr('Passwords do not match') : null,
              ),
              const SizedBox(height: 20),
              BusyButton(
                key: const Key('otp-save'),
                label: context.tr('Save password'),
                icon: Icons.check_rounded,
                busy: _busy,
                onPressed: _save,
              ),
              TextButton(
                onPressed: _busy ? null : () => setState(() => _codeSent = false),
                child: Text(context.tr('Change ID')),
              ),
            ],
            const SizedBox(height: 16),
            Text(
              context.tr('No code? Ask your school office to check your phone number.'),
              textAlign: TextAlign.center,
              style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurfaceVariant),
            ),
          ]),
        ),
      ),
    );
  }
}

class _StepHeader extends StatelessWidget {
  const _StepHeader({required this.number, required this.title, this.subtitle, this.done = false});
  final int number;
  final String title;
  final String? subtitle;
  final bool done;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      CircleAvatar(
        radius: 14,
        backgroundColor: done ? s.primary : s.primaryContainer,
        child: done
            ? Icon(Icons.check_rounded, size: 16, color: s.onPrimary)
            : Text('$number', style: TextStyle(color: s.onPrimaryContainer, fontWeight: FontWeight.w700, fontSize: 13, height: 1.1)),
      ),
      const SizedBox(width: 12),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: Theme.of(context).textTheme.titleMedium),
          if (subtitle != null)
            Text(subtitle!, style: Theme.of(context).textTheme.bodySmall?.copyWith(color: s.onSurfaceVariant)),
        ]),
      ),
    ]);
  }
}
