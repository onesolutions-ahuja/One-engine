// Platform login screen, copying the web login look
// (apps/web authentication/Login: authTokens.css colours,
// standaloneLogin.css card, loginView.tsx words): dark gradient,
// white card radius 24 max-width 465, eyebrow, "Welcome back",
// Email/Password, show/hide password, MFA code step. One parent
// login for every app; a custom domain shows its app instead of the
// workspace eyebrow.
import 'package:flutter/material.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({
    super.key,
    required this.busy,
    this.message,
    this.appLabel,
    this.mfa = false,
    this.mfaEnrollmentRequired = false,
    this.mfaSetupSecret,
    this.onLogin,
    this.onMfa,
    this.onBack,
  });

  final bool busy;
  final String? message;

  /// Custom-domain app name; null = platform workspace login.
  final String? appLabel;
  final bool mfa;
  final bool mfaEnrollmentRequired;
  final String? mfaSetupSecret;
  final void Function(String email, String password)? onLogin;
  final void Function(String code)? onMfa;
  final VoidCallback? onBack;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final TextEditingController _email = TextEditingController();
  final TextEditingController _password = TextEditingController();
  final TextEditingController _code = TextEditingController();
  bool _passwordVisible = false;
  String? _fieldError;

  static const Color _primary = Color(0xFF0B57D0);
  static const Color _ink = Color(0xFF192230);
  static const Color _text = Color(0xFF475569);
  static const Color _controlBorder = Color(0xFF94A3B8);
  static const Color _errorText = Color(0xFF9B332C);

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  void _submit() {
    if (widget.mfa) {
      if (_code.text.trim().isEmpty) {
        setState(
            () => _fieldError = 'Enter your authenticator or backup code.');
        return;
      }
      widget.onMfa?.call(_code.text.trim());
      return;
    }
    final String email = _email.text.trim();
    if (email.isEmpty || !email.contains('@')) {
      setState(() => _fieldError = 'Enter a valid email address.');
      return;
    }
    if (_password.text.isEmpty) {
      setState(() => _fieldError = 'Password is required.');
      return;
    }
    setState(() => _fieldError = null);
    widget.onLogin?.call(email, _password.text);
  }

  InputDecoration _decoration(String hint) => InputDecoration(
        hintText: hint,
        filled: true,
        fillColor: Colors.white,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: _controlBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: _controlBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(10),
          borderSide: const BorderSide(color: _primary, width: 2),
        ),
      );

  Widget _label(String text) => Padding(
        padding: const EdgeInsets.only(bottom: 6, top: 14),
        child: Text(text,
            style: const TextStyle(
                fontSize: 13, fontWeight: FontWeight.w600, color: _ink)),
      );

  @override
  Widget build(BuildContext context) {
    final String? error = _fieldError ?? widget.message;
    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [Color(0xFF0B162B), Color(0xFF132B46), Color(0xFF07111E)],
          ),
        ),
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 465),
              child: Container(
                padding: const EdgeInsets.all(40),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(24),
                  border: Border.all(color: const Color(0xFFE8EDF3)),
                  boxShadow: const [
                    BoxShadow(
                        color: Color(0x40000000),
                        blurRadius: 80,
                        offset: Offset(0, 26)),
                  ],
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      widget.appLabel == null
                          ? 'UNEENGINE WORKSPACE'
                          : widget.appLabel!.toUpperCase(),
                      style: const TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w800,
                          letterSpacing: 1.4,
                          color: Color(0xFF1769D2)),
                    ),
                    const SizedBox(height: 10),
                    Text(
                      widget.mfa
                          ? (widget.mfaEnrollmentRequired
                              ? 'Set up your authenticator'
                              : 'Verify your login')
                          : 'Welcome back',
                      style: const TextStyle(
                          fontSize: 28,
                          fontWeight: FontWeight.w700,
                          letterSpacing: -0.5,
                          color: Color(0xFF17243A)),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      widget.mfa
                          ? 'Enter the code from your authenticator app.'
                          : 'Sign in to manage your organization’s '
                              'metadata and workflows.',
                      style: const TextStyle(fontSize: 13, color: _text),
                    ),
                    if (widget.mfaSetupSecret != null) ...[
                      const SizedBox(height: 12),
                      Text('Add this key to your authenticator app: '
                          '${widget.mfaSetupSecret}'),
                    ],
                    if (error != null) ...[
                      const SizedBox(height: 16),
                      Text(error,
                          style:
                              const TextStyle(color: _errorText, fontSize: 13)),
                    ],
                    if (widget.mfa) ...[
                      _label('Authenticator or backup code'),
                      TextField(
                        controller: _code,
                        autofocus: true,
                        maxLength: 23,
                        decoration: _decoration('123456'),
                        onSubmitted: (_) => _submit(),
                      ),
                    ] else ...[
                      _label('Email'),
                      TextField(
                        controller: _email,
                        keyboardType: TextInputType.emailAddress,
                        autofillHints: const [AutofillHints.username],
                        decoration: _decoration('you@company.com'),
                      ),
                      _label('Password'),
                      TextField(
                        controller: _password,
                        obscureText: !_passwordVisible,
                        autofillHints: const [AutofillHints.password],
                        decoration: _decoration('Password').copyWith(
                          suffixIcon: IconButton(
                            icon: Icon(_passwordVisible
                                ? Icons.visibility_off
                                : Icons.visibility),
                            tooltip: _passwordVisible
                                ? 'Hide password'
                                : 'Show password',
                            onPressed: () => setState(
                                () => _passwordVisible = !_passwordVisible),
                          ),
                        ),
                        onSubmitted: (_) => _submit(),
                      ),
                    ],
                    const SizedBox(height: 22),
                    FilledButton(
                      onPressed: widget.busy ? null : _submit,
                      style: FilledButton.styleFrom(
                        backgroundColor: _primary,
                        minimumSize: const Size.fromHeight(48),
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(10)),
                      ),
                      child: widget.busy
                          ? const SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(
                                  strokeWidth: 2, color: Colors.white))
                          : Text(widget.mfa ? 'Verify' : 'Sign in'),
                    ),
                    if (widget.mfa && widget.onBack != null)
                      TextButton(
                          onPressed: widget.onBack,
                          child: const Text('Start again')),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
