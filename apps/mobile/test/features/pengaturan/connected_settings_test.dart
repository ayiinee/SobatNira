import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/features/pengaturan/pengaturan_page.dart';
import 'package:sobatnira/features/pengaturan/settings_demo.dart';
import 'package:sobatnira/features/pengaturan/support_access_page.dart';
import 'package:sobatnira/main.dart';
import 'package:sobatnira/widgets/page_header.dart';

import '../../support/demo_login.dart';

Json _factory(String id, String role) => {
  'tenantId': 'tenant',
  'tenantName': 'Tenant Uji',
  'factoryId': id,
  'factoryName': 'Pabrik $id',
  'role': role,
};

http.Response _json(Object body) => http.Response(jsonEncode(body), 200);

http.Response _production({bool synthetic = false}) => _json({
  'items': [
    if (!synthetic)
      {
        'lotId': 'lot-A',
        'code': 'KLOTER-A',
        'supplier': 'Pemasok Uji',
        'receivedAt': '2026-11-24T07:00:00Z',
        'calculation': {
          'costs': {'operationalRupiah': '125000'},
        },
        'batches': [
          for (final code in ['BATCH-A1', 'BATCH-A2'])
            {
              'code': code,
              'wokNumber': 2,
              'occurredAt': '2026-11-24T08:00:00Z',
              'grades': [
                {'code': 'A', 'weightKg': '12.75', 'pricePerKgRupiah': '20000'},
              ],
            },
        ],
      },
  ],
  'grades': [
    if (!synthetic) {'code': 'A', 'weightKg': '25.5'},
  ],
  'totals': <String, Object>{},
});

Future<void> _openApp(
  WidgetTester tester,
  FutureOr<http.Response?> Function(Uri) override,
) async {
  await tester.binding.setSurfaceSize(const Size(718, 626));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  final api = ReviewApi(
    'token-uji',
    client: MockClient((request) async {
      expect(request.method, 'GET');
      expect(request.headers['authorization'], 'Bearer token-uji');
      final uri = request.url;
      final response = await override(uri);
      if (response != null) return response;
      return switch (uri.path) {
        '/auth/me' => _json({
          'access': [_factory('A', 'owner'), _factory('B', 'admin')],
        }),
        '/tenants/tenant/factories/A' => _json({
          'name': 'Pabrik A',
          'role': 'owner',
        }),
        '/tenants/tenant/factories/B' => _json({
          'name': 'Pabrik B',
          'role': 'admin',
        }),
        '/tenants/tenant/factories/A/memberships' => _json({
          'memberships': [
            {'userId': 'akun-aktif-A', 'role': 'owner', 'isActive': true},
            {'userId': 'akun-nonaktif-A', 'role': 'admin', 'isActive': false},
          ],
        }),
        _ when uri.path.endsWith('/whatsapp-link') => _json({
          'connected': false,
          'phone': null,
          'muted': [],
          'quiet': null,
          'kinds': ['TRUCK_IN'],
        }),
        _ when uri.path.endsWith('/sugar') => _json({
          'active': false,
          'sources': [],
          'limitation': 'Pengiriman belum dicatat.',
        }),
        _ when uri.path.endsWith('/masters') => _json({
          'items': [
            for (final code in ['A', 'B', 'C'])
              {
                'kind': 'grade',
                'code': code,
                'name': 'Grade $code',
                'version': 1,
                'active': true,
                'reason': 'Fixture',
                'createdAt': '2026-11-25',
              },
          ],
          'usage': [],
        }),
        _ when uri.path.endsWith('/lots') => _json({'items': [], 'total': 0}),
        _ when uri.path.endsWith('/lots/counts') => _json({
          'total': 0,
          'open': 0,
          'closed': 0,
        }),
        _ when uri.path.endsWith('/cost-corrections') => http.Response(
          jsonEncode({'message': 'Cannot GET ${uri.path}'}),
          404,
        ),
        _ when uri.path.endsWith('/production-report') => _production(
          synthetic: uri.queryParameters['synthetic'] == 'true',
        ),
        _ => throw StateError('Rute tes tidak dikenal ${uri.path}'),
      };
    }),
  );
  addTearDown(api.close);
  await tester.pumpWidget(
    SobatNiraApp(
      connected: true,
      configurationErrors: const [],
      signIn: (_, _) async => api,
    ),
  );
  await tester.pumpAndSettle();
  await openDemoLogin(tester);
  final fields = find.byType(TextFormField);
  await tester.enterText(fields.at(0), 'pemilik@example.invalid');
  await tester.enterText(fields.at(1), 'sandi-demo');
  await _tap(tester, loginSheetButton('Masuk'));
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Finder _menu(String label) => find.byWidgetPredicate(
  (widget) => widget is Semantics && widget.properties.label == label,
  description: 'menu $label',
);

void main() {
  testWidgets('Keluar hanya mengakhiri sesi setelah dikonfirmasi', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 600));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final data = SettingsDemo();
    addTearDown(data.dispose);
    var signOuts = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: PengaturanPage(
            settings: data,
            onNavigate: (_) {},
            onSignOut: () => signOuts++,
          ),
        ),
      ),
    );

    expect(_menu('Akses support'), findsNothing);
    final signOutButton = find.widgetWithText(OutlinedButton, 'Keluar');
    final cancelButton = find.widgetWithText(OutlinedButton, 'Batal');
    final confirmButton = find.widgetWithText(FilledButton, 'Keluar');
    await _tap(tester, signOutButton);
    expect(find.text('Keluar dari akun?'), findsOneWidget);
    expect(tester.getSize(cancelButton), tester.getSize(confirmButton));
    expect(signOuts, 0);

    await _tap(tester, cancelButton);
    expect(confirmButton, findsNothing);
    expect(signOuts, 0);

    await _tap(tester, signOutButton);
    await tester.tapAt(const Offset(5, 5));
    await tester.pumpAndSettle();
    expect(confirmButton, findsNothing);
    expect(signOuts, 0);

    await _tap(tester, signOutButton);
    await _tap(tester, confirmButton);
    expect(confirmButton, findsNothing);
    expect(signOuts, 1);
  });

  testWidgets('menu support pada desain baru terbuka untuk owner saja', (
    tester,
  ) async {
    final supportRequests = <Uri>[];
    await _openApp(tester, (uri) {
      if (uri.path.endsWith('/quota')) return _json({'plan': null});
      if (uri.path.endsWith('/expiry-reminders')) return _json({'items': []});
      if (uri.path.endsWith('/support-access')) {
        supportRequests.add(uri);
        return _json({'active': null, 'requests': []});
      }
      if (uri.path.endsWith('/support-access/history')) {
        supportRequests.add(uri);
        return _json({'items': []});
      }
      return null;
    });
    await _tap(tester, _menu('Pengaturan'));
    expect(_menu('Akses support'), findsOneWidget);
    await _tap(tester, _menu('Akses support'));
    expect(find.byType(SupportAccessPage), findsOneWidget);
    expect(find.text('Belum ada akses.'), findsOneWidget);
    expect(
      tester.widget<NiraPageHeader>(find.byType(NiraPageHeader)).gradient,
      isTrue,
    );
    expect(
      supportRequests.map((uri) => uri.path),
      unorderedEquals([
        '/tenants/tenant/factories/A/support-access',
        '/tenants/tenant/factories/A/support-access/history',
      ]),
    );

    await _tap(tester, _menu('Beranda'));
    await _tap(tester, find.byTooltip('Pilih pabrik'));
    await _tap(tester, find.text('Pabrik B'));
    await _tap(tester, _menu('Pengaturan'));
    expect(_menu('Akses support'), findsNothing);
    expect(supportRequests, hasLength(2));
  });

  testWidgets('masa simpan data tetap terbaca saat teks diperbesar', (
    tester,
  ) async {
    await _openApp(
      tester,
      (uri) => switch (uri.path) {
        '/tenants/tenant/factories/A/retention' => _json({
          'reportSchedule': {'expiresAfterHours': 720},
          'reportCleanupEnabled': false,
          'inventory': {'dueReports': 1, 'heldReports': 2, 'legacyReports': 3},
        }),
        '/tenants/tenant/factories/A/retention/holds' => _json({
          'holds': [
            {
              'id': 'hold-uji',
              'caseReference': 'Pemeriksaan bulanan',
              'scope': 'factory',
              'canRelease': true,
            },
          ],
        }),
        '/tenants/tenant/factories/A/retention/archives' => _json({
          'archives': [
            {
              'lotId': 'lot-uji',
              'displayCode': 'KLOTER-A',
              'status': 'CLASSIFICATION_REQUIRED',
            },
          ],
        }),
        _ => null,
      },
    );
    await tester.binding.setSurfaceSize(const Size(320, 626));
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpAndSettle();
    await _tap(tester, _menu('Pengaturan'));
    await _tap(tester, _menu('Pelajari masa simpan'));
    expect(find.text('30 hari setelah laporan siap'), findsOneWidget);
    Future<void> reveal(Finder target) async {
      final position = Scrollable.of(tester.element(target)).position;
      position.jumpTo(
        (position.pixels + tester.getCenter(target).dy - 420).clamp(
          position.minScrollExtent,
          position.maxScrollExtent,
        ),
      );
      await tester.pumpAndSettle();
    }

    await reveal(find.text('Penundaan untuk pemeriksaan'));
    expect(
      find.text('Penundaan untuk pemeriksaan').hitTestable(),
      findsOneWidget,
    );
    await tester.tap(find.text('Penundaan untuk pemeriksaan'));
    await tester.pumpAndSettle();
    for (final label in ['Tunda penghapusan', 'Akhiri penundaan']) {
      final item = find.text(label);
      await reveal(item);
      expect(item.hitTestable(), findsOneWidget);
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('pemilik bisa membuka pengaturan dan master langsung', (
    tester,
  ) async {
    final requests = <Uri>[];
    await _openApp(tester, (uri) {
      requests.add(uri);
      return null;
    });
    await _tap(tester, _menu('Pengaturan'));
    expect(
      requests.where((uri) => uri.path.endsWith('/masters')),
      hasLength(1),
    );
    for (final name in [
      'Shift kerja',
      'Aturan produksi',
      'Bahan tambahan (BTP)',
      'Formulir produksi',
    ]) {
      expect(_menu(name), findsNothing, reason: name);
    }

    expect(_menu('Shift kerja'), findsNothing);
    expect(_menu('Bahan tambahan (BTP)'), findsNothing);
    for (final (menu, content) in [
      ('Identitas pabrik', 'Tenant Uji'),
      ('Fasilitas Produksi', 'Daftar wajan'),
      ('Hak akses & pengguna', 'Nonaktif'),
      ('Grade produk', 'Daftar grade'),
      ('Harga & Biaya', 'KLOTER-A'),
    ]) {
      requests.clear();
      await _tap(tester, _menu(menu));
      final header = find.byType(NiraPageHeader);
      final title = find.descendant(of: header, matching: find.text(menu));
      expect(tester.widget<NiraPageHeader>(header).gradient, isTrue);
      expect(
        tester.getCenter(title).dx,
        closeTo(tester.getCenter(header).dx, 1),
      );
      expect(find.text(content), findsOneWidget, reason: menu);
      expect(find.text('Simpan perubahan'), findsNothing);
      expect(find.text('Isi biaya'), findsNothing);
      if (menu == 'Grade produk' || menu == 'Fasilitas Produksi') {
        expect(
          requests.single.path,
          '/tenants/tenant/factories/A/production/masters',
        );
      } else if (menu == 'Harga & Biaya') {
        expect(find.text('Pengajuan koreksi biaya'), findsNothing);
        await _tap(tester, find.text('KLOTER-A'));
        expect(find.text('Komponen biaya'), findsOneWidget);
        expect(find.text('Harga jual per grade'), findsOneWidget);
        expect(find.text('Rp125.000'), findsOneWidget);
        expect(find.text('Rp20.000/kg'), findsOneWidget);
        expect(find.text('Ajukan koreksi biaya'), findsNothing);
      }
      final back = find.byTooltip('Kembali');
      if (back.evaluate().isEmpty) {
        await tester.scrollUntilVisible(back, -300);
      }
      await _tap(tester, back);
    }
  });

  testWidgets('pindah pabrik membatasi anggota dan biaya sesuai peran', (
    tester,
  ) async {
    final requests = <Uri>[];
    await _openApp(tester, (uri) {
      requests.add(uri);
      return null;
    });
    await _tap(tester, _menu('Pengaturan'));
    await _tap(tester, _menu('Hak akses & pengguna'));
    expect(find.text('ID akun akun-aktif-A'), findsOneWidget);
    await _tap(tester, _menu('Beranda'));
    await _tap(tester, find.byTooltip('Pilih pabrik'));
    await _tap(tester, find.text('Pabrik B'));
    await _tap(tester, _menu('Pengaturan'));
    expect(_menu('Hak akses & pengguna'), findsNothing);
    expect(_menu('Harga & Biaya'), findsNothing);

    await _tap(tester, _menu('Identitas pabrik'));
    expect(find.text('Pabrik B'), findsWidgets);
    expect(find.text('ID akun akun-aktif-A'), findsNothing);
    expect(
      requests.where((uri) => uri.path.contains('/factories/B/memberships')),
      isEmpty,
    );
  });

  testWidgets('owner dan admin bisa membuka WhatsApp saya', (tester) async {
    await _openApp(tester, (_) => null);
    await _tap(tester, _menu('Pengaturan'));
    await _tap(tester, _menu('WhatsApp saya'));
    final header = find.byType(NiraPageHeader);
    final title = find.descendant(
      of: header,
      matching: find.text('WhatsApp saya'),
    );
    expect(tester.widget<NiraPageHeader>(header).gradient, isTrue);
    expect(tester.getCenter(title).dx, closeTo(tester.getCenter(header).dx, 1));
    expect(find.text('Sambungkan'), findsOneWidget);
    await _tap(tester, _menu('Beranda'));
    await _tap(tester, find.byTooltip('Pilih pabrik'));
    await _tap(tester, find.text('Pabrik B'));
    await _tap(tester, _menu('Pengaturan'));
    await _tap(tester, _menu('WhatsApp saya'));
    expect(find.text('Sambungkan'), findsOneWidget);
  });

  testWidgets('semua kode grade terbaca pada layar sempit dengan teks besar', (
    tester,
  ) async {
    await _openApp(tester, (_) => null);
    await _tap(tester, _menu('Pengaturan'));
    final gradeMenu = _menu('Grade produk');
    await tester.scrollUntilVisible(gradeMenu, 220);
    await _tap(tester, gradeMenu);

    await tester.binding.setSurfaceSize(const Size(320, 626));
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpAndSettle();

    for (final code in ['A', 'B', 'C']) {
      final label = find.text('$code \u00b7 Grade $code');
      await tester.scrollUntilVisible(label, 120);
      await tester.ensureVisible(label);
      await tester.pumpAndSettle();
      final viewport = tester.getRect(find.byType(ListView));
      final bounds = tester.getRect(label);
      expect(
        viewport.contains(bounds.topLeft),
        isTrue,
        reason: 'Grade $code $bounds dalam $viewport',
      );
      expect(
        viewport.contains(bounds.bottomRight),
        isTrue,
        reason: 'Grade $code $bounds dalam $viewport',
      );
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('Pengaturan membedakan gagal muat, coba lagi dan akses ditolak', (
    tester,
  ) async {
    var attempts = 0;
    await _openApp(tester, (uri) {
      if (uri.path.endsWith('/factories/A') && attempts++ == 0) {
        return http.Response('', 503);
      }
      if (uri.path.endsWith('/memberships')) return http.Response('', 403);
      if (uri.path.endsWith('/masters')) {
        return http.Response(
          jsonEncode({'message': 'Cannot GET ${uri.path}'}),
          404,
        );
      }
      return null;
    });
    await _tap(tester, _menu('Pengaturan'));
    await _tap(tester, _menu('Identitas pabrik'));
    expect(find.text('Data pengaturan belum bisa dimuat.'), findsOneWidget);
    await _tap(tester, find.text('Coba lagi'));
    expect(find.text('Tenant Uji'), findsOneWidget);
    await _tap(tester, find.byTooltip('Kembali'));
    await _tap(tester, _menu('Hak akses & pengguna'));
    expect(
      find.text('Akun ini tidak memiliki akses ke data ini.'),
      findsOneWidget,
    );
    expect(find.text('Coba lagi'), findsNothing);
    await _tap(tester, find.byTooltip('Kembali'));
    expect(_menu('Grade produk'), findsNothing);
    expect(_menu('Fasilitas Produksi'), findsNothing);
    expect(find.text('Belum tersedia'), findsNothing);
  });

  testWidgets('master lama tidak muncul setelah mengganti scope', (
    tester,
  ) async {
    await _openApp(tester, (_) => null);
    await _tap(tester, _menu('Pengaturan'));
    await tester.scrollUntilVisible(_menu('Grade produk'), 220);
    await _tap(tester, _menu('Grade produk'));
    expect(find.text('A \u00b7 Grade A'), findsOneWidget);
    expect(find.text('Tambah master'), findsNothing);
    await _tap(tester, find.byTooltip('Kembali'));
    await _tap(tester, _menu('Beranda'));
    await _tap(tester, find.byTooltip('Pilih pabrik'));
    await _tap(tester, find.text('Pabrik B'));
    await _tap(tester, _menu('Pengaturan'));
    await tester.scrollUntilVisible(_menu('Grade produk'), 220);
    await _tap(tester, _menu('Grade produk'));
    expect(find.text('Tambah master'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
