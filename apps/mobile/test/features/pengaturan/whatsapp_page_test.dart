import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/features/pengaturan/whatsapp_page.dart';

const _path = '/tenants/tenant/factories/A/whatsapp-link';

/// Behaves like the API: keeps the link and answers with its present state.
class _Server {
  bool connected = true;
  List<Object?> muted = [];
  Json? quiet = {'start': '22:30', 'end': '05:30'};
  List<String> kinds = ['TRUCK_IN', 'COOKING', 'LOT_DONE', 'SUMMARY'];
  String? url = 'https://wa.me/12025550100?text=SAMBUNG%20ABCD2345';
  int? failWith;
  final requests = <(String, Json?)>[];
  final opened = <Uri>[];

  Json get _state => {
    'connected': connected,
    'phone': connected ? '+6281200000001' : null,
    'muted': connected ? muted : [],
    'quiet': connected ? quiet : null,
    'kinds': kinds,
  };

  Future<http.Response> call(http.Request request) async {
    if (request.url.path != _path) throw StateError('${request.url}');
    final body = request.body.isEmpty ? null : jsonDecode(request.body) as Json;
    requests.add((request.method, body));
    if (failWith case final status?) return http.Response('{}', status);
    switch (request.method) {
      case 'POST':
        return http.Response(
          jsonEncode({
            'code': 'ABCD2345',
            'expires_at': '2026-12-09T03:10:00Z',
            'url': url,
          }),
          201,
        );
      case 'PATCH':
        if (body!.containsKey('muted')) muted = body['muted'] as List;
        if (body.containsKey('quiet')) quiet = body['quiet'] as Json?;
      case 'DELETE':
        connected = false;
    }
    return http.Response(jsonEncode(_state), 200);
  }

  List<(String, Json?)> sent(String method) => [
    for (final request in requests)
      if (request.$1 == method) request,
  ];
}

Future<void> _open(
  WidgetTester tester,
  _Server server, {
  Size size = const Size(375, 812),
}) async {
  await tester.binding.setSurfaceSize(size);
  addTearDown(() => tester.binding.setSurfaceSize(null));
  final api = ReviewApi('token-uji', client: MockClient(server.call));
  addTearDown(api.close);
  await tester.pumpWidget(
    MaterialApp(
      home: WhatsAppPage(
        api: api,
        scope: FactoryScope.fromJson({
          'tenantId': 'tenant',
          'tenantName': 'Tenant Uji',
          'factoryId': 'A',
          'factoryName': 'Pabrik A',
          'role': 'owner',
        }),
        onNavigate: (_) {},
        openUrl: (uri) async {
          server.opened.add(uri);
          return true;
        },
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Finder _switch(String label) => find.widgetWithText(SwitchListTile, label);
bool _value(WidgetTester tester, String label) =>
    tester.widget<SwitchListTile>(_switch(label)).value;

void main() {
  testWidgets('nomor yang salah ditolak sebelum memanggil API', (tester) async {
    final server = _Server()..connected = false;
    await _open(tester, server);
    for (final phone in ['', '12345', 'nomor saya']) {
      await tester.enterText(find.byType(TextFormField), phone);
      await _tap(tester, find.text('Sambungkan'));
    }
    expect(server.sent('POST'), isEmpty);
    expect(find.textContaining('nomor WhatsApp'), findsWidgets);
  });

  testWidgets(
    'Sambungkan membuka WhatsApp, kode bisa disalin, lalu tersambung',
    (tester) async {
      String? copied;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'Clipboard.setData') {
            copied = (call.arguments as Map)['text'] as String;
          }
          return null;
        },
      );
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          null,
        ),
      );
      final server = _Server()..connected = false;
      await _open(tester, server);
      await tester.enterText(find.byType(TextFormField), '0812-0000 0001');
      await _tap(tester, find.text('Sambungkan'));
      expect(server.sent('POST').single.$2, {'phone': '+6281200000001'});
      expect(server.opened.single.toString(), server.url);
      expect(find.text('SAMBUNG ABCD2345'), findsOneWidget);
      await _tap(tester, find.byTooltip('Salin pesan'));
      expect(copied, 'SAMBUNG ABCD2345');

      server.connected = true;
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(state);
      }
      await tester.pumpAndSettle();
      expect(find.text('+6281200000001'), findsOneWidget);
      expect(find.text('SAMBUNG ABCD2345'), findsNothing);
    },
  );

  testWidgets('tanpa tautan, kode tetap bisa dikirim sendiri', (tester) async {
    final server = _Server()
      ..connected = false
      ..url = null;
    await _open(tester, server);
    await tester.enterText(find.byType(TextFormField), '+12025550111');
    await _tap(tester, find.text('Sambungkan'));
    expect(server.opened, isEmpty);
    expect(find.text('SAMBUNG ABCD2345'), findsOneWidget);
    expect(find.text('Buka WhatsApp'), findsNothing);
  });

  testWidgets('hanya kabar untuk peran ini yang tampil', (tester) async {
    await _open(
      tester,
      _Server()..kinds = ['TRUCK_IN', 'NOTE_OLD', 'NO_REPORT'],
    );
    for (final label in ['Truk masuk', 'Nota lama', 'Belum ada laporan']) {
      expect(_switch(label), findsOneWidget);
    }
    expect(_switch('Kloter selesai'), findsNothing);
  });

  testWidgets('owner sees quota and support switches', (tester) async {
    final server = _Server()..kinds = ['TRUCK_IN', 'QUOTA', 'SUPPORT'];
    await _open(tester, server);
    expect(find.text('Kuota paket'), findsOneWidget);
    expect(find.text('Akses support'), findsOneWidget);
    await _tap(tester, _switch('Akses support'));
    expect(server.sent('PATCH').single.$2, {
      'muted': ['SUPPORT'],
    });
  });

  testWidgets('pilihan kabar mengirim satu PATCH dan kembali bila gagal', (
    tester,
  ) async {
    // A kind of the other role stays muted when this person changes role back.
    final server = _Server()..muted = ['NOTE_OLD'];
    await _open(tester, server);
    expect(_value(tester, 'Mulai dimasak'), isTrue);
    await _tap(tester, _switch('Mulai dimasak'));
    expect(server.sent('PATCH').single.$2, {
      'muted': ['NOTE_OLD', 'COOKING'],
    });
    expect(_value(tester, 'Mulai dimasak'), isFalse);

    server.failWith = 500;
    await _tap(tester, _switch('Truk masuk'));
    expect(server.sent('PATCH'), hasLength(2));
    expect(_value(tester, 'Truk masuk'), isTrue);
    expect(find.textContaining('belum tersimpan'), findsOneWidget);
  });

  testWidgets('jam tenang bisa diubah dan dimatikan', (tester) async {
    final server = _Server();
    await _open(tester, server);
    expect(find.text('22.30'), findsOneWidget);
    await _tap(tester, find.text('22.30'));
    final fields = find.descendant(
      of: find.byType(TimePickerDialog),
      matching: find.byType(TextField),
    );
    await tester.enterText(fields.at(0), '21');
    await tester.enterText(fields.at(1), '00');
    await _tap(tester, find.text('Simpan'));
    expect(server.sent('PATCH').last.$2, {
      'quiet': {'start': '21:00', 'end': '05:30'},
    });
    expect(find.text('21.00'), findsOneWidget);

    await _tap(tester, _switch('Jam tenang'));
    expect(server.sent('PATCH').last.$2, {'quiet': null});
    expect(find.text('21.00'), findsNothing);
    await _tap(tester, _switch('Jam tenang'));
    expect(server.sent('PATCH').last.$2, {
      'quiet': {'start': '22:30', 'end': '05:30'},
    });
  });

  testWidgets('Putuskan bertanya dulu', (tester) async {
    final server = _Server();
    await _open(tester, server);
    await _tap(tester, find.text('Putuskan'));
    await _tap(tester, find.text('Batal'));
    expect(server.sent('DELETE'), isEmpty);
    await _tap(tester, find.text('Putuskan'));
    await _tap(tester, find.text('Konfirmasi'));
    expect(server.sent('DELETE'), hasLength(1));
    expect(find.text('Sambungkan'), findsOneWidget);
  });

  testWidgets('fitur yang belum aktif dijelaskan, gangguan bisa dicoba lagi', (
    tester,
  ) async {
    final server = _Server()..failWith = 503;
    await _open(tester, server);
    expect(find.textContaining('belum diaktifkan'), findsOneWidget);
    expect(find.text('Sambungkan'), findsNothing);

    server.failWith = 500;
    await _open(tester, server);
    await tester.pumpWidget(const SizedBox());
    await _open(tester, server);
    server.failWith = null;
    await _tap(tester, find.text('Coba lagi'));
    expect(_switch('Truk masuk'), findsOneWidget);
  });

  for (final connected in [true, false]) {
    testWidgets(
      'layar 320 dengan teks besar tetap muat, tersambung $connected',
      (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        await _open(
          tester,
          _Server()..connected = connected,
          size: const Size(320, 626),
        );
        if (!connected) {
          await tester.enterText(find.byType(TextFormField), '081200000001');
          await _tap(tester, find.text('Sambungkan'));
          await _tap(tester, find.text('Buka WhatsApp'));
        } else {
          await _tap(tester, find.text('Putuskan'));
        }
        expect(tester.takeException(), isNull);
      },
    );
  }
}
