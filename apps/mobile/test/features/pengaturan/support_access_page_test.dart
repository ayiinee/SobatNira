import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/features/pengaturan/support_access_page.dart';

const _base = '/tenants/tenant/factories/A';

/// Behaves like the API: one optional active grant and a list of pending requests.
class _Server {
  Json? active;
  List<Json> requests = [];
  List<Json> history = [];
  final posts = <(String, Json?)>[];

  Future<http.Response> call(http.Request request) async {
    final path = request.url.path;
    if (!path.startsWith(_base)) throw StateError(path);
    final tail = path.substring(_base.length);
    if (request.method == 'GET') {
      return http.Response(
        jsonEncode(
          tail == '/support-access/history'
              ? {'items': history}
              : {'active': active, 'requests': requests},
        ),
        200,
      );
    }
    final body = request.body.isEmpty ? null : jsonDecode(request.body) as Json;
    posts.add((tail, body));
    if (tail == '/support-access' || tail.endsWith('/approve')) {
      active = {
        'id': 'g1',
        'expiresAt': '2026-12-14T03:00:00Z',
        'duration': body!['duration'],
      };
    }
    if (tail.endsWith('/revoke')) active = null;
    if (tail.contains('/support-requests/')) requests = [];
    return http.Response('{"ok":true}', 200);
  }
}

Future<void> _open(WidgetTester tester, _Server server) async {
  await tester.binding.setSurfaceSize(const Size(375, 1200));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  final api = ReviewApi('token-uji', client: MockClient(server.call));
  addTearDown(api.close);
  await tester.pumpWidget(
    MaterialApp(
      home: SupportAccessPage(
        api: api,
        scope: FactoryScope.fromJson({
          'tenantId': 'tenant',
          'tenantName': 'Tenant Uji',
          'factoryId': 'A',
          'factoryName': 'Pabrik A',
          'role': 'owner',
        }),
        onNavigate: (_) {},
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

void main() {
  testWidgets(
    'grants for 24 hours, shows the end time, and revokes after confirming',
    (tester) async {
      final server = _Server();
      await _open(tester, server);
      expect(find.text(supportConsent), findsOneWidget);
      expect(find.text('Belum ada akses.'), findsOneWidget);

      await _tap(tester, find.text('Izinkan 24 jam'));
      expect(server.posts.single.$1, '/support-access');
      expect(server.posts.single.$2, {'duration': '24h'});
      expect(find.textContaining('Aktif sampai'), findsOneWidget);

      await _tap(tester, find.text('Cabut'));
      await _tap(tester, find.text('Konfirmasi'));
      expect(server.posts.last.$1, '/support-access/g1/revoke');
      expect(find.textContaining('Aktif sampai'), findsNothing);
      expect(find.text('Izinkan 7 hari'), findsOneWidget);
    },
  );

  testWidgets('shows an incoming request with its reason and answers it', (
    tester,
  ) async {
    final server = _Server()
      ..requests = [
        {
          'id': 'r1',
          'requestedBy': 'support@example.invalid',
          'reason': 'Bantu cek nota truk',
          'createdAt': '2026-12-13T01:00:00Z',
        },
        {
          'id': 'r2',
          'requestedBy': 'support@example.invalid',
          'reason': 'Kedua',
          'createdAt': '2026-12-13T00:00:00Z',
        },
      ];
    await _open(tester, server);
    expect(find.text('Bantu cek nota truk'), findsOneWidget);

    await _tap(tester, find.text('Tolak').first);
    expect(server.posts.single.$1, '/support-requests/r1/reject');
    expect(server.posts.single.$2, isEmpty);
    expect(find.text('Bantu cek nota truk'), findsNothing);
  });

  testWidgets('approving a request grants with the chosen duration', (
    tester,
  ) async {
    final server = _Server()
      ..requests = [
        {
          'id': 'r1',
          'requestedBy': null,
          'reason': 'Cek',
          'createdAt': '2026-12-13T01:00:00Z',
        },
      ];
    await _open(tester, server);
    await _tap(tester, find.text('Setujui 7 hari'));
    expect(server.posts.single.$1, '/support-requests/r1/approve');
    expect(server.posts.single.$2, {'duration': '7d'});
    expect(find.textContaining('Aktif sampai'), findsOneWidget);
  });

  testWidgets('history says who opened which data', (tester) async {
    final server = _Server()
      ..history = [
        {
          'at': '2026-12-13T02:00:00Z',
          'kind': 'VIEWED',
          'actor': 'support@example.invalid',
          'detail': 'photo',
        },
        {
          'at': '2026-12-13T01:00:00Z',
          'kind': 'GRANTED',
          'actor': 'owner@example.invalid',
          'detail': '7d',
        },
      ];
    await _open(tester, server);
    expect(find.text('Dibuka: foto nota'), findsOneWidget);
    expect(find.textContaining('support@example.invalid'), findsOneWidget);
    expect(find.text('Izin diberikan (7 hari)'), findsOneWidget);
  });
}
