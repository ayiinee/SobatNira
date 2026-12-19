import 'dart:async';

import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/nira_loading.dart';
import '../../widgets/page_frame.dart';
import '../pengaturan/settings_widgets.dart' show SettingsMessage;
import 'login_pages.dart';
import 'admin_invitation_page.dart';
import 'admin_invitation_stub.dart'
    if (dart.library.js_interop) 'admin_invitation_web.dart';
import '../pekerjaan/review_api.dart';

typedef FactoryHomeBuilder =
    Widget Function(
      ReviewApi api,
      List<FactoryScope> factories,
      FactoryScope scope,
      ValueChanged<FactoryScope> selectFactory,
      VoidCallback signOut,
      bool synthetic,
      ValueChanged<bool> onSyntheticChanged,
    );

class ConnectedSessionGate extends StatefulWidget {
  const ConnectedSessionGate({
    super.key,
    this.signIn = ReviewApi.signIn,
    this.invalidConfiguration = const [],
    required this.homeBuilder,
  });
  final Future<ReviewApi> Function(String email, String password) signIn;
  final List<String> invalidConfiguration;
  final FactoryHomeBuilder homeBuilder;

  @override
  State<ConnectedSessionGate> createState() => _ConnectedSessionGateState();
}

class _ConnectedSessionGateState extends State<ConnectedSessionGate> {
  final _syntheticTenants = <String>{};
  ReviewApi? _api;
  ReviewApi? _verifyingSession;
  List<FactoryScope>? _factories;
  FactoryScope? _scope;
  bool _checkingAccess = false;
  final _loginFeedback = ValueNotifier<({bool busy, String? message})>((
    busy: false,
    message: null,
  ));
  ModalBottomSheetRoute<void>? _loginRoute;
  String? _invitationToken;
  Timer? _splashTimer;

  @override
  void initState() {
    super.initState();
    _invitationToken = takeAdminInvitation();
    if (_invitationToken == null && widget.invalidConfiguration.isEmpty) {
      _splashTimer = Timer(const Duration(seconds: 2), _openLogin);
    }
  }

  @override
  void dispose() {
    _splashTimer?.cancel();
    _loginFeedback.dispose();
    _api?.close();
    super.dispose();
  }

  void _openLogin({String? message}) {
    if (!mounted ||
        _api != null ||
        _loginRoute != null ||
        _invitationToken != null ||
        widget.invalidConfiguration.isNotEmpty) {
      return;
    }
    final navigator = Navigator.of(context);
    _loginFeedback.value = (busy: false, message: message);
    final route = ModalBottomSheetRoute<void>(
      isScrollControlled: true,
      useSafeArea: true,
      enableDrag: false,
      isDismissible: false,
      backgroundColor: Colors.transparent,
      modalBarrierColor: const Color(0x75101F16),
      barrierLabel: 'Form masuk',
      builder: (context) => ValueListenableBuilder(
        valueListenable: _loginFeedback,
        builder: (context, feedback, _) => LoginFormSheet(
          busy: feedback.busy,
          message: feedback.message,
          onSubmit: _signIn,
        ),
      ),
    );
    _loginRoute = route;
    unawaited(
      navigator.push(route).then((_) {
        if (identical(_loginRoute, route)) _loginRoute = null;
      }),
    );
  }

  void _openLoginAfterBuild({String? message}) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _openLogin(message: message);
    });
  }

  Future<void> _signIn(String email, String password) async {
    final route = _loginRoute;
    if (route == null || _loginFeedback.value.busy || _api != null) return;
    _loginFeedback.value = (busy: true, message: null);
    try {
      final api = await widget.signIn(email, password);
      if (!mounted || !identical(_loginRoute, route) || !route.isActive) {
        api.close();
        return;
      }
      _api = api;
      route.navigator?.removeRoute(route);
      unawaited(_checkAccess(api));
    } catch (error) {
      if (mounted && identical(_loginRoute, route)) {
        _loginFeedback.value = (
          busy: false,
          message: switch (error) {
            ReviewApiError(status: 429) =>
              'Terlalu banyak percobaan. Tunggu sebentar sebelum mencoba lagi.',
            ReviewApiError(authCode: 'invalid_credentials') =>
              'Email atau kata sandi tidak cocok.',
            ReviewApiError(authCode: 'email_not_confirmed') =>
              'Email belum dikonfirmasi. Periksa kotak masuk atau hubungi pengelola pabrik.',
            ReviewApiError(authCode: 'user_banned') =>
              'Akun ini tidak bisa digunakan. Hubungi pengelola pabrik.',
            ReviewApiError(status: >= 500) || TimeoutException() =>
              'Belum bisa masuk. Periksa koneksi dan coba lagi.',
            _ => 'Belum bisa masuk. Coba lagi atau hubungi pengelola pabrik.',
          },
        );
      }
    } finally {
      if (mounted &&
          identical(_loginRoute, route) &&
          _loginFeedback.value.busy) {
        _loginFeedback.value = (busy: false, message: null);
      }
    }
  }

  Future<void> _checkAccess(ReviewApi api) async {
    if (_checkingAccess) return;
    final hadAccessResponse = api.onUnauthorized != null;
    setState(() {
      _checkingAccess = true;
      _factories = null;
    });
    try {
      final factories = await api.factories();
      if (!mounted || !identical(_api, api)) return;
      api.onUnauthorized = () {
        if (!_checkingAccess) unawaited(_verifySession(api));
      };
      setState(() {
        _factories = factories;
        _scope = factories.firstOrNull;
      });
    } on ReviewApiError catch (error) {
      if (error.status == 401 && mounted && identical(_api, api)) {
        _endSession(
          message: hadAccessResponse
              ? 'Sesi berakhir. Masuk kembali.'
              : 'Server menolak sesi login yang baru. Hubungi pengelola untuk memeriksa koneksi autentikasi.',
        );
      }
    } catch (_) {
      // Access stays unloaded so the user can retry.
    } finally {
      if (mounted && identical(_api, api)) {
        setState(() => _checkingAccess = false);
      }
    }
  }

  Future<void> _verifySession(ReviewApi api) async {
    if (!mounted ||
        !identical(_api, api) ||
        identical(_verifyingSession, api)) {
      return;
    }
    _verifyingSession = api;
    try {
      // A single feature can reject a request while the main session is valid.
      if (await api.rejectsSession() && mounted && identical(_api, api)) {
        _endSession(message: 'Sesi berakhir. Masuk kembali.');
      }
    } catch (_) {
      // A network failure cannot establish that the session was rejected.
    } finally {
      if (identical(_verifyingSession, api)) _verifyingSession = null;
    }
  }

  void _endSession({String? message}) {
    _syntheticTenants.clear();
    Navigator.of(context).popUntil((route) => route.isFirst);
    _api?.close();
    setState(() {
      _api = null;
      _factories = null;
      _scope = null;
      _checkingAccess = false;
    });
    _openLoginAfterBuild(message: message);
  }

  @override
  Widget build(BuildContext context) {
    final api = _api;
    if (widget.invalidConfiguration.isNotEmpty) {
      return NiraPageScaffold(
        title: const Text('SobatNira'),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(NiraSpace.lg),
            children: [
              const Text('Layanan masuk belum dikonfigurasi.'),
              const Text('Hubungi pengelola SobatNira untuk bantuan.'),
              Text('Periksa ${widget.invalidConfiguration.join(', ')}.'),
            ],
          ),
        ),
      );
    }
    if (api == null) {
      if (_invitationToken case final token?) {
        return AdminInvitationPage(
          token: token,
          onDone: () {
            setState(() => _invitationToken = null);
            _openLoginAfterBuild(
              message: 'Kata sandi tersimpan. Masuk dengan akun admin Anda.',
            );
          },
        );
      }
      return LoginWelcomePage(onContinue: _openLogin, showEntry: false);
    }
    return NiraLoading(
      busy: _checkingAccess,
      finish: _scope != null,
      label: 'Memeriksa akses pabrik…',
      loadingBuilder: (_, indicator) => _centerAccess(indicator),
      child: _authenticated(api),
    );
  }

  Widget _authenticated(ReviewApi api) {
    final scope = _scope;
    if (scope != null) {
      void selectFactory(FactoryScope selected) {
        if (selected != _scope && _factories!.contains(selected)) {
          setState(() => _scope = selected);
        }
      }

      final synthetic = _syntheticTenants.contains(scope.tenantId);
      void changeSynthetic(bool value) {
        if (value) {
          _syntheticTenants.add(scope.tenantId);
        } else {
          _syntheticTenants.remove(scope.tenantId);
        }
      }

      return widget.homeBuilder(
        api,
        _factories!,
        scope,
        selectFactory,
        _endSession,
        synthetic,
        changeSynthetic,
      );
    }
    if (_factories == null) return _accessPending(api);
    return NiraPageScaffold(
      title: const Text('Akses pabrik'),
      actionsWidth: MediaQuery.textScalerOf(context).scale(48) + 24,
      actions: [
        TextButton(onPressed: _endSession, child: const Text('Keluar')),
      ],
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(NiraSpace.lg),
          children: _noAccess(api),
        ),
      ),
    );
  }

  Widget _centerAccess(Widget body) => Scaffold(
    backgroundColor: niraPaper,
    body: SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: niraMaxContentWidth),
          child: body,
        ),
      ),
    ),
  );

  Widget _accessPending(ReviewApi api) => _centerAccess(
    SingleChildScrollView(
      padding: const EdgeInsets.all(NiraSpace.lg),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Semantics(
            liveRegion: true,
            child: const Text(
              'Akses pabrik belum dapat diperiksa. Periksa koneksi dan coba lagi.',
              textAlign: TextAlign.center,
            ),
          ),
          const SizedBox(height: NiraSpace.lg),
          NiraButton('Coba lagi', () => _checkAccess(api), shadow: false),
        ],
      ),
    ),
  );

  List<Widget> _noAccess(ReviewApi api) => [
    if (api.accountEmail case final email? when email.isNotEmpty) ...[
      SelectableText('Masuk sebagai $email', style: niraText(NiraType.body)),
      const SizedBox(height: NiraSpace.md),
    ],
    Semantics(
      liveRegion: true,
      child: const SettingsMessage(
        icon: Icons.factory_outlined,
        title: 'Akun ini belum memiliki akses pabrik aktif.',
        message: 'Hubungi pengelola pabrik untuk mendapatkan akses.',
      ),
    ),
    const SizedBox(height: NiraSpace.lg),
    Align(
      alignment: Alignment.centerLeft,
      child: NiraButton(
        'Muat ulang akses',
        () => _checkAccess(api),
        shadow: false,
      ),
    ),
  ];
}
