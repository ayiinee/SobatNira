import 'dart:async';
import 'dart:convert';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/auth/login_pages.dart';
import 'package:sobatnira/features/kloter/demo_production.dart' show formatDate;
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/main.dart';
import 'package:sobatnira/widgets/adaptive_value.dart';
import 'package:sobatnira/sobatnira_ui.dart';

import '../../support/demo_login.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('aset sambutan tersedia di bundle Flutter', () async {
    for (final file in ['ukaisya-logo.png', 'welcome-catat-panen.webp']) {
      final asset = await rootBundle.load('assets/sobatnira/art/$file');
      expect(asset.lengthInBytes, greaterThan(0));
    }
  });

  testWidgets('tepi atas sambutan menyatu dengan warna status bar', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    const preview = ValueKey('welcome-preview');
    await tester.pumpWidget(
      MaterialApp(
        home: RepaintBoundary(
          key: preview,
          child: LoginWelcomePage(onContinue: () {}),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final region = tester.widget<AnnotatedRegion<SystemUiOverlayStyle>>(
      find.byType(AnnotatedRegion<SystemUiOverlayStyle>).first,
    );
    final boundary = tester.renderObject<RenderRepaintBoundary>(
      find.byKey(preview),
    );
    final image = boundary.toImageSync();
    try {
      final bytes = await tester.runAsync(
        () => image.toByteData(format: ui.ImageByteFormat.rawRgba),
      );
      for (final x in [1, image.width ~/ 2, image.width - 2]) {
        final offset = x * 4;
        expect(
          Color.fromARGB(
            bytes!.getUint8(offset + 3),
            bytes.getUint8(offset),
            bytes.getUint8(offset + 1),
            bytes.getUint8(offset + 2),
          ),
          region.value.statusBarColor,
        );
      }
    } finally {
      image.dispose();
    }
  });

  for (final (size, scale) in [
    (const Size(470, 610), 1.0),
    (const Size(320, 420), 2.0),
  ]) {
    testWidgets('sambutan dapat dibuka pada $size dengan skala $scale', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(size);
      addTearDown(() => tester.binding.setSurfaceSize(null));
      var visits = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(scale)),
            child: child!,
          ),
          home: LoginWelcomePage(onContinue: () => visits++),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('SobatNira'), findsOneWidget);
      final action = find.widgetWithText(FilledButton, 'Masuk');
      expect(action.hitTestable(), findsOneWidget);
      expect(tester.getSize(action).height, greaterThanOrEqualTo(52));
      await tester.tap(action);
      expect(visits, 1);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('entri utama meminta konfigurasi saat API belum disiapkan', (
    tester,
  ) async {
    await tester.pumpWidget(
      const SobatNiraApp(configurationErrors: ['SUPABASE_URL']),
    );
    await tester.pumpAndSettle();
    expect(find.text('Layanan masuk belum dikonfigurasi.'), findsOneWidget);
    expect(find.text('Tebu diterima (kg)'), findsNothing);
  });

  testWidgets('demo offline langsung membuka Beranda', (tester) async {
    await tester.binding.setSurfaceSize(const Size(393, 853));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(const SobatNiraApp(connected: false));
    await tester.pumpAndSettle();
    final caneSummary = find.text('Tebu diterima (kg)');
    expect(caneSummary, findsOneWidget);
    expect(find.text(formatDate(DateTime.now())), findsOneWidget);
    expect(
      find.byWidgetPredicate(
        (widget) => widget is NiraValue && widget.value == '17.990',
      ),
      findsOneWidget,
    );
    expect(find.byType(LoginWelcomePage), findsNothing);
    expect(find.byType(LoginFormSheet), findsNothing);
    expect(Navigator.of(tester.element(caneSummary)).canPop(), isFalse);
    await tester.pumpWidget(
      const SobatNiraApp(key: ValueKey('restart'), connected: false),
    );
    await tester.pumpAndSettle();
    expect(caneSummary, findsOneWidget);
    expect(find.byType(LoginWelcomePage), findsNothing);
    expect(find.byType(LoginFormSheet), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('panel bisa digulir saat keyboard memakai ruang layar', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 568);
    tester.platformDispatcher.textScaleFactorTestValue = 1.5;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpWidget(const SobatNiraApp(configurationErrors: []));
    await _openLogin(tester);
    final welcomeTitle = find.text('SobatNira');
    final titlePosition = tester.getCenter(welcomeTitle);
    tester.view.viewInsets = const FakeViewPadding(bottom: 305);
    await tester.pumpAndSettle();
    expect(tester.getCenter(welcomeTitle), titlePosition);

    final submit = loginSheetButton('Masuk');
    expect(submit.hitTestable(), findsNothing);
    await tester.ensureVisible(submit);
    await tester.pumpAndSettle();
    expect(submit.hitTestable(), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('mode terhubung membuka form dan bisa kembali ke sambutan', (
    tester,
  ) async {
    await tester.pumpWidget(const SobatNiraApp(configurationErrors: []));
    expect(find.byType(LoginWelcomePage), findsOneWidget);
    await _openLogin(tester);
    expect(find.byType(LoginWelcomePage), findsOneWidget);
    expect(find.byIcon(Icons.mail_outline_rounded), findsOneWidget);
    expect(find.byIcon(Icons.lock_outline_rounded), findsOneWidget);
    await tester.tap(find.text('Batalkan'));
    await tester.pumpAndSettle();
    expect(find.byType(LoginFormSheet), findsNothing);
    await _openLogin(tester);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byType(LoginWelcomePage), findsOneWidget);
    expect(find.byType(LoginFormSheet), findsNothing);
  });

  testWidgets(
    'form fokus pada input yang salah dan mengendalikan visibilitas sandi',
    (tester) async {
      final submissions = <(String, String)>[];
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: LoginFormSheet(
            onBack: () {},
            onSubmit: (email, password) => submissions.add((email, password)),
          ),
        ),
      );
      await tester.tap(loginSheetButton('Masuk'));
      await tester.pumpAndSettle();
      expect(find.text('Masukkan email.'), findsOneWidget);
      expect(find.text('Masukkan kata sandi.'), findsOneWidget);
      expect(_editable(tester, 0).focusNode.hasFocus, isTrue);
      await tester.enterText(find.byType(TextFormField).first, 'bukan-email');
      await tester.pumpAndSettle();
      expect(
        find.text('Masukkan email dengan format yang benar.'),
        findsOneWidget,
      );
      expect(submissions, isEmpty);

      await tester.enterText(
        find.byType(TextFormField).first,
        '  admin@example.invalid  ',
      );
      await tester.tap(loginSheetButton('Masuk'));
      await tester.pumpAndSettle();
      expect(_editable(tester, 1).focusNode.hasFocus, isTrue);
      await tester.enterText(find.byType(TextFormField).last, ' sandi contoh ');
      expect(_editable(tester, 1).obscureText, isTrue);
      await tester.tap(find.byTooltip('Tampilkan kata sandi'));
      await tester.pump();
      expect(_editable(tester, 1).obscureText, isFalse);
      await tester.tap(find.byTooltip('Sembunyikan kata sandi'));
      await tester.pump();
      expect(_editable(tester, 1).obscureText, isTrue);
      await tester.tap(loginSheetButton('Masuk'));
      expect(submissions, [('admin@example.invalid', ' sandi contoh ')]);
    },
  );

  testWidgets('hanya satu permintaan aktif dan error masuk dibedakan', (
    tester,
  ) async {
    final attempts = <Completer<ReviewApi>>[];
    await tester.pumpWidget(
      SobatNiraApp(
        configurationErrors: const [],
        signIn: (_, _) {
          final attempt = Completer<ReviewApi>();
          attempts.add(attempt);
          return attempt.future;
        },
      ),
    );
    await _openLogin(tester);
    await _fillCredentials(tester);
    await tester.tap(loginSheetButton('Masuk'));
    await tester.tap(loginSheetButton('Masuk'));
    await tester.pump();
    expect(attempts, hasLength(1));
    expect(
      tester
          .widget<FilledButton>(loginSheetButton('Memeriksa akun…'))
          .onPressed,
      isNull,
    );
    expect(find.text('Memeriksa akun…'), findsOneWidget);
    expect(
      tester
          .widget<TextButton>(find.widgetWithText(TextButton, 'Batalkan'))
          .onPressed,
      isNull,
    );
    await tester.binding.handlePopRoute();
    await tester.pump();
    expect(find.byType(LoginFormSheet), findsOneWidget);
    const fallback =
        'Belum bisa masuk. Coba lagi atau hubungi pengelola pabrik.';
    final cases = [
      (
        http.Response('{"error_code":"invalid_credentials"}', 400),
        'Email atau kata sandi tidak cocok.',
      ),
      (
        http.Response('{"error_code":"email_not_confirmed"}', 400),
        'Email belum dikonfirmasi. Periksa kotak masuk atau hubungi pengelola pabrik.',
      ),
      (
        http.Response('{"error_code":"user_banned"}', 403),
        'Akun ini tidak bisa digunakan. Hubungi pengelola pabrik.',
      ),
      (
        http.Response('Too many requests', 429),
        'Terlalu banyak percobaan. Tunggu sebentar sebelum mencoba lagi.',
      ),
      (
        http.Response('{"error_code":"unknown","msg":"Raw error"}', 401),
        fallback,
      ),
      (http.Response('<html>Raw error</html>', 400), fallback),
      (
        http.Response('{}', 503),
        'Belum bisa masuk. Periksa koneksi dan coba lagi.',
      ),
    ];
    for (final (response, message) in cases) {
      if (attempts.last.isCompleted) {
        await tester.tap(loginSheetButton('Masuk'));
      }
      attempts.last.completeError(ReviewApiError.fromSignInResponse(response));
      await tester.pumpAndSettle();
      expect(find.text(message), findsOneWidget);
      expect(find.textContaining('Raw error'), findsNothing);
    }
    expect(attempts, hasLength(cases.length));
  });

  testWidgets(
    'ulang pemeriksaan akses memakai sesi yang sama dan akun tanpa akses bisa keluar',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(393, 853));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final firstCheck = Completer<http.Response>();
      var checks = 0;
      var signIns = 0;
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          expect(request.url.path, '/auth/me');
          expect(request.headers['Authorization'], 'Bearer fixture');
          checks++;
          return checks == 1
              ? firstCheck.future
              : _json({
                  'user': {'email': 'owner@example.invalid'},
                  'access': [],
                });
        }),
      );
      await tester.pumpWidget(
        SobatNiraApp(
          configurationErrors: const [],
          signIn: (_, _) async {
            signIns++;
            return api;
          },
        ),
      );
      await _openLogin(tester);
      expect(
        find.textContaining('untuk bantuan akun atau kata sandi'),
        findsNothing,
      );
      await _fillCredentials(tester);
      await tester.tap(loginSheetButton('Masuk'));
      await tester.pump();
      expect(find.text('Memeriksa akses pabrik…'), findsOneWidget);
      expect(find.text('Akses pabrik'), findsNothing);
      expect(find.text('Keluar'), findsNothing);
      firstCheck.complete(http.Response('{}', 503));
      await tester.pumpAndSettle();
      final message = find.text(
        'Akses pabrik belum dapat diperiksa. Periksa koneksi dan coba lagi.',
      );
      final retry = find.widgetWithText(FilledButton, 'Coba lagi');
      expect(find.text('Akses pabrik'), findsNothing);
      expect(find.text('Keluar'), findsNothing);
      expect(tester.getCenter(retry).dx, closeTo(393 / 2, 1));
      expect(
        (tester.getTopLeft(message).dy + tester.getBottomLeft(retry).dy) / 2,
        closeTo(853 / 2, 2),
      );
      await tester.tap(retry);
      await tester.pumpAndSettle();
      expect(checks, 2);
      expect(signIns, 1);
      expect(
        find.text('Akun ini belum memiliki akses pabrik aktif.'),
        findsOneWidget,
      );
      expect(find.text('Tambah kloter'), findsNothing);
      expect(find.text('Masuk sebagai owner@example.invalid'), findsOneWidget);
      await tester.tap(find.text('Muat ulang akses'));
      await tester.pumpAndSettle();
      expect(checks, 3);
      expect(signIns, 1);
      await tester.tap(find.text('Keluar'));
      await tester.pumpAndSettle();
      expect(find.byType(LoginFormSheet), findsOneWidget);
      expect(_editable(tester, 1).controller.text, isEmpty);
    },
  );

  testWidgets('penolakan token baru oleh API berbeda dari sesi berakhir', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(393, 853));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final api = ReviewApi(
      'fresh-token',
      client: MockClient((request) async {
        expect(request.url.path, '/auth/me');
        expect(request.headers['Authorization'], 'Bearer fresh-token');
        return http.Response('{}', 401);
      }),
    );
    await tester.pumpWidget(
      SobatNiraApp(configurationErrors: const [], signIn: (_, _) async => api),
    );
    await _openLogin(tester);
    await _fillCredentials(tester);
    await tester.tap(loginSheetButton('Masuk'));
    await tester.pumpAndSettle();
    expect(
      find.textContaining('Server menolak sesi login yang baru.'),
      findsOneWidget,
    );
    expect(find.text('Sesi berakhir. Masuk kembali.'), findsNothing);
    expect(find.byType(LoginFormSheet), findsOneWidget);
  });

  testWidgets(
    '401 dari Pekerjaan hanya mengakhiri sesi jika auth/me juga menolak',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(393, 853));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      var sessionRejected = false;
      var authChecks = 0;
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          if (request.url.path == '/auth/me') {
            authChecks++;
            if (sessionRejected) return http.Response('{}', 401);
          }
          return switch (request.url.path) {
            '/auth/me' => _json({
              'access': [
                {
                  'tenantId': 'tenant',
                  'tenantName': 'Tenant',
                  'factoryId': 'factory',
                  'factoryName': 'Pabrik',
                },
              ],
            }),
            '/tenants/tenant/factories/factory/production/production-report' =>
              _json({
                'items': [],
                'grades': [],
                'totals': {
                  'lotCount': 0,
                  'producedLotCount': 0,
                  'batchCount': 0,
                  'caneNetKg': '0',
                  'finalSugarKg': '0',
                  'productionValueRupiah': '0',
                  'totalCostRupiah': '0',
                  'productionMarginRupiah': '0',
                },
              }),
            '/tenants/tenant/factories/factory/lots' ||
            '/tenants/tenant/factories/factory/lots/counts' => http.Response(
              '{}',
              403,
            ),
            '/api/v1/mobile/review-tasks' => http.Response('{}', 401),
            '/api/v1/mobile/review-notifications' => _json({'unread_count': 0}),
            _ => throw StateError('Unexpected route ${request.url.path}'),
          };
        }),
      );
      await tester.pumpWidget(
        SobatNiraApp(
          configurationErrors: const [],
          signIn: (_, _) async => api,
        ),
      );
      await _openLogin(tester);
      await _fillCredentials(tester);
      await tester.tap(loginSheetButton('Masuk'));
      await tester.pumpAndSettle();
      expect(find.text('Data tidak tersedia untuk akun ini.'), findsOneWidget);
      await tester.tap(find.bySemanticsLabel('Pengaturan'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('Nota perlu diperbaiki'), 200);
      await tester.tap(find.text('Nota perlu diperbaiki'));
      await tester.pumpAndSettle();
      expect(authChecks, 2);
      expect(find.text('Sesi berakhir. Masuk kembali.'), findsNothing);
      expect(
        find.text('Layanan ini belum dapat memverifikasi sesi masuk.'),
        findsOneWidget,
      );
      sessionRejected = true;
      await tester.tap(find.widgetWithText(TextButton, 'Coba lagi'));
      await tester.pumpAndSettle();
      expect(authChecks, 3);
      expect(find.text('Sesi berakhir. Masuk kembali.'), findsOneWidget);
      expect(find.byType(LoginFormSheet), findsOneWidget);
      expect(
        Navigator.of(tester.element(find.byType(LoginFormSheet))).canPop(),
        isTrue,
      );
      expect(tester.takeException(), isNull);
    },
  );
}

Future<void> _openLogin(WidgetTester tester) async {
  await tester.tap(find.text('Masuk'));
  await tester.pumpAndSettle();
  expect(find.byType(LoginFormSheet), findsOneWidget);
}

Future<void> _fillCredentials(WidgetTester tester) async {
  await tester.enterText(
    find.byType(TextFormField).first,
    'admin@example.invalid',
  );
  await tester.enterText(find.byType(TextFormField).last, 'fixture-password');
}

EditableText _editable(WidgetTester tester, int index) =>
    tester.widget<EditableText>(find.byType(EditableText).at(index));

http.Response _json(Json body) => http.Response(jsonEncode(body), 200);
