import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/laporan/report_export_history.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';

void main() {
  testWidgets('history offers downloads only for ready files and paginates', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final cursors = <String?>[];
    final downloaded = <String>[];
    final opened = <String>[];
    final api = ReviewApi(
      'fixture',
      baseUrl: 'http://127.0.0.1',
      client: MockClient((request) async {
        cursors.add(request.url.queryParameters['beforeId']);
        return http.Response(
          jsonEncode({
            'items': [
              {
                'id': 'ready',
                'status': 'READY',
                'formats': ['pdf', 'xlsx'],
                'expiresAt': '2026-12-09T00:00:00Z',
                'daysRemaining': 2,
              },
              {'id': 'expired', 'status': 'EXPIRED'},
            ],
            'nextBeforeId': request.url.queryParameters['beforeId'] == null
                ? 'next'
                : null,
          }),
          200,
        );
      }),
    );
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListView(
            children: [
              ReportExportHistory(
                api: api,
                scope: FactoryScope.fromJson({
                  'tenantId': 't',
                  'tenantName': 'Uji',
                  'factoryId': 'f',
                  'factoryName': 'Uji',
                  'role': 'owner',
                }),
                openReport: opened.add,
                download: (job, format) =>
                    downloaded.add('${job['id']}:${format.name}'),
              ),
            ],
          ),
        ),
      ),
    );
    await tester.tap(find.text('Laporan yang sudah dibuat'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Bisa diunduh 2 hari lagi'), findsOneWidget);
    expect(find.text('Unduh PDF'), findsOneWidget);
    expect(find.text('Unduh Excel'), findsOneWidget);
    await tester.tap(find.text('Unduh Excel'));
    expect(downloaded, ['ready:xlsx']);
    await tester.tap(find.text('Buka laporan').last);
    expect(opened, ['expired']);
    await tester.tap(find.text('Berikutnya'));
    await tester.pumpAndSettle();
    expect(cursors, [null, 'next']);
    await tester.tap(find.text('Sebelumnya'));
    await tester.pumpAndSettle();
    expect(cursors.last, isNull);
    expect(tester.takeException(), isNull);
  });
}
