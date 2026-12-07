import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/laporan/connected_reports.dart';
import 'package:sobatnira/features/laporan/report_expiry_notifications.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';

void main() {
  testWidgets('dismissed popup remains accessible through notifications', (
    tester,
  ) async {
    final calls = <http.Request>[];
    var seen = false;
    final reports = ConnectedReports(
      ReviewApi(
        'fixture-token',
        baseUrl: 'http://127.0.0.1',
        client: MockClient((request) async {
          calls.add(request);
          if (request.method == 'POST') {
            expect(request.url.path.endsWith('/expiry-reminders/seen'), isTrue);
            expect(jsonDecode(request.body), {
              'items': [
                {'id': '10000000-0000-4000-8000-000000000008', 'stage': 3},
              ],
            });
            seen = true;
            return http.Response('{"recorded":true}', 200);
          }
          return http.Response(
            jsonEncode({
              'items': [
                {
                  'id': '10000000-0000-4000-8000-000000000008',
                  'stage': 3,
                  'daysRemaining': 2,
                  'expiresAt': '2026-12-09T10:00:00Z',
                  'from': '2026-11-01T00:00:00Z',
                  'before': '2026-12-01T00:00:00Z',
                  'unseen': !seen,
                },
              ],
            }),
            200,
          );
        }),
      ),
      FactoryScope.fromJson({
        'tenantId': 'tenant',
        'tenantName': 'Perusahaan Uji',
        'factoryId': 'factory',
        'factoryName': 'Pabrik Uji',
        'role': 'owner',
      }),
    );
    addTearDown(reports.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: Column(
              children: [
                TextButton(
                  onPressed: () => showReportExpiryReminder(context, reports),
                  child: const Text('Masuk'),
                ),
                TextButton(
                  onPressed: () =>
                      openReportExpiryNotifications(context, reports),
                  child: const Text('Notifikasi'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Masuk'));
    await tester.pumpAndSettle();
    expect(find.text('1 laporan mendekati batas unduh'), findsOneWidget);
    expect(seen, isTrue);
    await tester.tap(find.text('Nanti'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Masuk'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    await tester.tap(find.text('Notifikasi'));
    await tester.pumpAndSettle();
    expect(find.text('Laporan bisa diunduh 2 hari lagi'), findsOneWidget);
    expect(calls.where((r) => r.method == 'POST').length, 1);
    expect(tester.takeException(), isNull);
  });
}
