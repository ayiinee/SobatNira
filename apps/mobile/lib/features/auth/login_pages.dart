import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/page_header.dart';

class LoginWelcomePage extends StatelessWidget {
  const LoginWelcomePage({required this.onContinue, super.key});

  final VoidCallback onContinue;

  @override
  Widget build(BuildContext context) => AnnotatedRegion<SystemUiOverlayStyle>(
    value: SystemUiOverlayStyle.light.copyWith(
      statusBarColor: Colors.transparent,
      systemNavigationBarColor: niraPaper,
      systemNavigationBarIconBrightness: Brightness.dark,
    ),
    child: Scaffold(
      backgroundColor: niraPaper,
      resizeToAvoidBottomInset: false,
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 520),
          child: LayoutBuilder(builder: _buildContent),
        ),
      ),
    ),
  );

  Widget _buildContent(BuildContext context, BoxConstraints viewport) {
    final compact = viewport.maxHeight < 450;
    // The elliptical edge removes 12 logical pixels of height on average.
    final greenHeight = viewport.maxHeight * .45 + 12;
    final artWidth = math.min(
      viewport.maxWidth * .88,
      math.min(viewport.maxHeight * (compact ? .45 : .61), 356.0),
    );
    final artHeight = artWidth * 3 / 4;
    final logoTop =
        MediaQuery.paddingOf(context).top +
        (viewport.maxHeight * .052).clamp(12.0, 44.0);
    final artTop = math.max(
      logoTop + (compact ? 48 : 58),
      greenHeight - artHeight * (compact ? .64 : .5) - 12,
    );
    final artworkSectionHeight = artTop + artHeight;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(
          child: LayoutBuilder(
            builder: (context, content) => SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SizedBox(
                    height: artworkSectionHeight,
                    child: Stack(
                      clipBehavior: Clip.none,
                      children: [
                        Positioned(
                          top: 0,
                          left: 0,
                          right: 0,
                          height: greenHeight,
                          child: RepaintBoundary(
                            child: CustomPaint(
                              painter: _WelcomeGreenField(
                                shadeHeight: logoTop + 64,
                              ),
                            ),
                          ),
                        ),
                        Positioned(
                          top: logoTop,
                          left: 0,
                          right: 0,
                          child: const SizedBox(
                            height: 48,
                            child: _LoginLogo(width: 122),
                          ),
                        ),
                        Positioned(
                          top: artTop,
                          left: 0,
                          right: 0,
                          child: Center(
                            child: Image.asset(
                              'assets/sobatnira/art/welcome-catat-panen.webp',
                              width: artWidth,
                              height: artHeight,
                              fit: BoxFit.contain,
                              semanticLabel:
                                  'Dua petugas menata dan mencatat tebu',
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  ConstrainedBox(
                    constraints: BoxConstraints(
                      minHeight: math.max(
                        0.0,
                        content.maxHeight - artworkSectionHeight,
                      ),
                    ),
                    child: _WelcomeIntro(compact: compact),
                  ),
                ],
              ),
            ),
          ),
        ),
        _WelcomeEntry(onContinue: onContinue),
      ],
    );
  }
}

class _WelcomeIntro extends StatelessWidget {
  const _WelcomeIntro({required this.compact});

  final bool compact;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(
      NiraSpace.xl,
      NiraSpace.xs,
      NiraSpace.xl,
      NiraSpace.md,
    ),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Semantics(
          header: true,
          child: Text(
            'SobatNira',
            textAlign: TextAlign.center,
            style: niraText(
              compact ? NiraType.metric : NiraType.hero,
              weight: FontWeight.w700,
              height: 1.1,
            ),
          ),
        ),
        const SizedBox(height: NiraSpace.sm),
        ConstrainedBox(
          constraints: BoxConstraints(maxWidth: compact ? 360 : 275),
          child: Text(
            'Pantau kloter, stok, dan hasil produksi tebu.',
            textAlign: TextAlign.center,
            style: niraText(NiraType.body, color: niraLeaf, height: 1.5),
          ),
        ),
      ],
    ),
  );
}

class _WelcomeEntry extends StatelessWidget {
  const _WelcomeEntry({required this.onContinue});

  final VoidCallback onContinue;

  @override
  Widget build(BuildContext context) => ColoredBox(
    color: niraPaper,
    child: SafeArea(
      top: false,
      minimum: const EdgeInsets.fromLTRB(
        NiraSpace.xl,
        NiraSpace.md,
        NiraSpace.xl,
        NiraSpace.xl,
      ),
      child: FilledButton(
        onPressed: onContinue,
        style: FilledButton.styleFrom(
          minimumSize: const Size(0, 52),
          visualDensity: VisualDensity.standard,
          backgroundColor: niraGreen,
          foregroundColor: Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(10),
          ),
          padding: const EdgeInsets.symmetric(
            horizontal: NiraSpace.lg,
            vertical: NiraSpace.sm,
          ),
          textStyle: niraText(NiraType.section, weight: FontWeight.w700),
        ),
        child: const Text('Masuk', textAlign: TextAlign.center),
      ),
    ),
  );
}

class _WelcomeGreenField extends CustomPainter {
  const _WelcomeGreenField({required this.shadeHeight});

  final double shadeHeight;

  @override
  void paint(Canvas canvas, Size size) {
    final bounds = Offset.zero & size;
    final curve = Radius.elliptical(size.width / 2, 56);
    final field = RRect.fromRectAndCorners(
      bounds,
      bottomLeft: curve,
      bottomRight: curve,
    );
    canvas.save();
    canvas.clipRRect(field);
    canvas.drawRect(
      bounds,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF102E24), niraGreen, niraGreenHover],
          stops: [0, .61, 1],
        ).createShader(bounds),
    );
    canvas.drawRect(
      bounds,
      Paint()
        ..shader = const RadialGradient(
          center: Alignment(.7, .15),
          radius: .85,
          colors: [Color(0x55478367), Color(0x00478367)],
        ).createShader(bounds),
    );

    final contours = Paint()
      ..color = const Color(0x17D9E6B8)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1;
    for (var index = 0; index < 6; index++) {
      final shift = index * 19.0;
      canvas.drawPath(
        Path()
          ..moveTo(size.width * .28 + shift, -5)
          ..quadraticBezierTo(
            size.width * .42 + shift,
            size.height * .45,
            size.width + 5,
            size.height * .68 - shift,
          ),
        contours,
      );
      canvas.drawPath(
        Path()
          ..moveTo(-6, size.height * .41 + shift)
          ..quadraticBezierTo(
            size.width * .36,
            size.height * .60 + shift,
            size.width * .73,
            size.height + shift,
          ),
        contours,
      );
    }

    final shade = Rect.fromLTWH(0, 0, size.width, shadeHeight);
    canvas.drawRect(
      shade,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0x66000000), Color(0x3D000000), Colors.transparent],
          stops: [0, .45, 1],
        ).createShader(shade),
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _WelcomeGreenField oldDelegate) =>
      shadeHeight != oldDelegate.shadeHeight;
}

class LoginFormPage extends StatefulWidget {
  const LoginFormPage({
    required this.onSubmit,
    required this.onBack,
    this.busy = false,
    this.message,
    super.key,
  });

  final void Function(String email, String password) onSubmit;
  final VoidCallback onBack;
  final bool busy;
  final String? message;

  @override
  State<LoginFormPage> createState() => _LoginFormPageState();
}

class _LoginFormPageState extends State<LoginFormPage> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _emailFocus = FocusNode();
  final _passwordFocus = FocusNode();
  bool _passwordVisible = false;
  bool _submitted = false;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _emailFocus.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  String? _emailError(String? value) {
    final email = (value ?? '').trim();
    if (email.isEmpty) return 'Masukkan email.';
    if (!RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(email)) {
      return 'Masukkan email dengan format yang benar.';
    }
    return null;
  }

  void _submit() {
    if (widget.busy) return;
    setState(() {
      _submitted = true;
      _passwordVisible = false;
    });
    if (!_form.currentState!.validate()) {
      final focus = _emailError(_email.text) != null
          ? _emailFocus
          : _passwordFocus;
      focus.requestFocus();
      return;
    }
    FocusScope.of(context).unfocus();
    widget.onSubmit(_email.text.trim(), _password.text);
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    onPopInvokedWithResult: (didPop, _) {
      if (!didPop && !widget.busy) widget.onBack();
    },
    child: _LoginScaffold(
      header: NiraPageHeader(
        title: const Text('Masuk ke SobatNira'),
        onBack: widget.onBack,
        backEnabled: !widget.busy,
      ),
      children: [
        const _LoginLogo(width: 200),
        const SizedBox(height: NiraSpace.xl),
        AutofillGroup(
          onDisposeAction: AutofillContextAction.cancel,
          child: Form(
            key: _form,
            autovalidateMode: _submitted
                ? AutovalidateMode.onUserInteraction
                : AutovalidateMode.disabled,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextFormField(
                  controller: _email,
                  focusNode: _emailFocus,
                  readOnly: widget.busy,
                  keyboardType: TextInputType.emailAddress,
                  textInputAction: TextInputAction.next,
                  autofillHints: const [AutofillHints.username],
                  autocorrect: false,
                  enableSuggestions: false,
                  onFieldSubmitted: (_) => _passwordFocus.requestFocus(),
                  validator: _emailError,
                  errorBuilder: _fieldError,
                  decoration: _decoration('Email'),
                ),
                const SizedBox(height: NiraSpace.lg),
                TextFormField(
                  controller: _password,
                  focusNode: _passwordFocus,
                  readOnly: widget.busy,
                  obscureText: !_passwordVisible,
                  textInputAction: TextInputAction.done,
                  autofillHints: const [AutofillHints.password],
                  autocorrect: false,
                  enableSuggestions: false,
                  onFieldSubmitted: (_) => _submit(),
                  validator: (value) =>
                      (value ?? '').isEmpty ? 'Masukkan kata sandi.' : null,
                  errorBuilder: _fieldError,
                  decoration: _decoration(
                    'Kata sandi',
                  ).copyWith(suffixIcon: _passwordToggle()),
                ),
              ],
            ),
          ),
        ),
        if (widget.message case final String message) ...[
          const SizedBox(height: NiraSpace.md),
          Semantics(liveRegion: true, child: Text(message)),
        ],
        const SizedBox(height: NiraSpace.xl),
        Semantics(
          liveRegion: widget.busy,
          child: NiraButton(
            widget.busy ? 'Memeriksa akun…' : 'Masuk',
            widget.busy ? null : _submit,
            shadow: false,
          ),
        ),
      ],
    ),
  );

  Widget _passwordToggle() {
    final label = _passwordVisible
        ? 'Sembunyikan kata sandi'
        : 'Tampilkan kata sandi';
    return Tooltip(
      message: label,
      excludeFromSemantics: true,
      child: IconButton(
        onPressed: widget.busy
            ? null
            : () => setState(() => _passwordVisible = !_passwordVisible),
        icon: Icon(
          _passwordVisible
              ? Icons.visibility_off_outlined
              : Icons.visibility_outlined,
          semanticLabel: label,
        ),
      ),
    );
  }

  InputDecoration _decoration(String label) => InputDecoration(
    labelText: label,
    floatingLabelBehavior: FloatingLabelBehavior.always,
    floatingLabelStyle: niraText(NiraType.section, color: niraLeaf),
    enabledBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(niraRadius),
      borderSide: const BorderSide(color: niraLeaf),
    ),
  );

  Widget _fieldError(BuildContext context, String message) => Semantics(
    liveRegion: true,
    child: Text(
      message,
      style: niraText(
        NiraType.caption,
        color: Theme.of(context).colorScheme.error,
      ),
    ),
  );
}

class _LoginScaffold extends StatelessWidget {
  const _LoginScaffold({required this.children, this.header});

  final Widget? header;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => AnnotatedRegion<SystemUiOverlayStyle>(
    value: SystemUiOverlayStyle.dark.copyWith(
      statusBarColor: Colors.transparent,
      systemNavigationBarColor: Colors.transparent,
      systemNavigationBarIconBrightness: Brightness.dark,
    ),
    child: Scaffold(
      body: SafeArea(
        child: LayoutBuilder(
          builder: (context, constraints) {
            final scrollHeader =
                constraints.maxHeight < 400 ||
                MediaQuery.textScalerOf(context).scale(NiraType.metric) > 36;
            final content = LayoutBuilder(
              builder: (context, available) => SingleChildScrollView(
                child: ConstrainedBox(
                  constraints: BoxConstraints(minHeight: available.maxHeight),
                  child: Padding(
                    padding: EdgeInsets.symmetric(
                      horizontal: niraPageInset(context),
                      vertical: NiraSpace.xl,
                    ),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [if (scrollHeader) ?header, ...children],
                    ),
                  ),
                ),
              ),
            );
            return Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 480),
                child: header != null && !scrollHeader
                    ? Column(
                        children: [
                          header!,
                          Expanded(child: content),
                        ],
                      )
                    : content,
              ),
            );
          },
        ),
      ),
    ),
  );
}

class _LoginLogo extends StatelessWidget {
  const _LoginLogo({required this.width});

  final double width;

  @override
  Widget build(BuildContext context) => Center(
    child: Image.asset(
      'assets/sobatnira/art/ukaisya-logo.png',
      width: width,
      fit: BoxFit.contain,
      semanticLabel: 'Ukaisya, PT Tiga Dewi Timur Raya',
    ),
  );
}
