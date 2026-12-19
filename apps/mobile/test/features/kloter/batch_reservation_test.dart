import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/kloter/batch_juice_reservation_page.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';

void main() {
  testWidgets('reserves donor and own juice with separate requests', (
    tester,
  ) async {
    final reservations = <Json>[];
    final actions = <(String, String)>[];
    final api = ReviewApi(
      'fixture',
      client: MockClient((request) async {
        final path = request.url.path;
        Object data;
        if (path.endsWith('/confirm') || path.endsWith('/release')) {
          final parts = request.url.pathSegments;
          final row = reservations.singleWhere(
            (r) => r['requestId'] == parts[parts.length - 2],
          );
          actions.add((row['originLotId'] as String, parts.last));
          if (parts.last == 'confirm') {
            row['confirmedAt'] = '2026-11-18T03:04:00Z';
            row['confirmedBy'] = 'actor';
          } else {
            row['state'] = 'released';
          }
          return http.Response(jsonEncode(row), 200);
        }
        if (request.method == 'POST') {
          final body = jsonDecode(request.body) as Json;
          reservations.add({
            ...body,
            'state': 'reserved',
            'lotCode': body['originLotId'],
          });
          data = body;
        } else if (path.endsWith('/batches/batch')) {
          final active = reservations.where((r) => r['state'] == 'reserved');
          data = {
            'status': 'draft',
            'remainingMl':
                '${100000 - active.fold<int>(0, (n, r) => n + int.parse(r['quantityMl'] as String))}',
            'reservations': reservations,
            'is_synthetic': false,
          };
        } else if (path.endsWith('/availability')) {
          data = {
            'origins': [
              for (final id in ['A', 'B'])
                {
                  'originLotId': id,
                  'availableMl': id == 'A' ? '80000' : '20000',
                },
            ],
          };
        } else {
          data = {'displayCode': request.url.pathSegments.last};
        }
        return http.Response(
          jsonEncode(data),
          request.method == 'POST' ? 201 : 200,
        );
      }),
    );
    addTearDown(api.close);
    final scope = FactoryScope.fromJson({
      'tenantId': 't',
      'tenantName': 'T',
      'factoryId': 'f',
      'factoryName': 'F',
      'role': 'admin',
    });
    await tester.pumpWidget(
      MaterialApp(
        home: BatchJuiceReservationPage(
          api: api,
          scope: scope,
          lotId: 'B',
          batchId: 'batch',
        ),
      ),
    );
    await tester.pumpAndSettle();
    for (final (label, liters) in [('A · 80 L', '80'), ('B · 20 L', '20')]) {
      await tester.tap(find.byType(DropdownButtonFormField<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text(label).last);
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), liters);
      await tester.tap(find.text('Tambah reservasi'));
      await tester.pumpAndSettle();
    }
    expect(reservations.map((r) => r['originLotId']), ['A', 'B']);
    expect(reservations.map((r) => r['requestId']).toSet().length, 2);
    expect(find.text('Sisa kebutuhan: 0 L'), findsOneWidget);
    await tester.ensureVisible(find.text('Pakai').first);
    await tester.tap(find.text('Pakai').first);
    await tester.pumpAndSettle();
    expect(find.text('Siap dipakai'), findsOneWidget);
    expect(find.text('Pakai'), findsOneWidget);
    await tester.ensureVisible(find.text('Lepas').last);
    await tester.tap(find.text('Lepas').last);
    await tester.pumpAndSettle();
    expect(actions, [('A', 'confirm'), ('B', 'release')]);
    expect(find.text('Sisa kebutuhan: 20 L'), findsOneWidget);
  });
}
