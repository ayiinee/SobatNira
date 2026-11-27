import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/kloter/batch_trace_page.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/widgets/entity_card.dart';

void main() {
  testWidgets(
    'trace keeps source navigation and exact values on narrow screens',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(320, 900));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final opened = <String>[];
      final api = ReviewApi(
        'fixture',
        baseUrl: 'http://localhost',
        client: MockClient((request) async {
          final segments = request.url.pathSegments;
          final id = segments[segments.length - 2];
          expect(request.method, 'GET');
          expect(segments.last, 'traceability');
          opened.add(id);
          return http.Response(
            jsonEncode({
              'batchId': id,
              'kind': id == 'current' ? 'rework' : 'normal',
              'status': 'approved',
              'grossWeightKg': '4.5',
              'reusedWeightKg': '5.25',
              'netAdditionalKg': '-0.75',
              'juice': [
                {
                  'lotCode': 'A-01',
                  'originLotId': 'lot-a',
                  'quantityMl': '40500',
                  'state': 'consumed',
                },
              ],
              'inputs': id == 'current'
                  ? [
                      {
                        'weightKg': '5.25',
                        'gradeCode': 'B',
                        'state': 'consumed',
                        'sourceBatchId': 'source',
                      },
                    ]
                  : [],
              'recipients': [],
              'corrections': [],
              'allocations': [],
            }),
            200,
          );
        }),
      );
      addTearDown(api.close);
      final scope = FactoryScope.fromJson({
        'tenantId': 'tenant',
        'factoryId': 'factory',
        'tenantName': 'Tenant',
        'factoryName': 'Pabrik Uji',
        'role': 'owner',
      });
      await tester.pumpWidget(
        MaterialApp(
          home: BatchTracePage(
            api: api,
            scope: scope,
            batchId: 'current',
            batchCode: 'REWORK-A',
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('REWORK-A'), findsOneWidget);
      expect(find.byType(NiraEntityCard), findsOneWidget);
      expect(find.text('Masak ulang · Tervalidasi'), findsOneWidget);
      expect(find.text('-0,75 kg'), findsOneWidget);
      expect(find.text('40,5 L'), findsOneWidget);
      expect(find.text('Terpakai'), findsOneWidget);
      await tester.tap(find.text('Grade B'));
      await tester.pumpAndSettle();
      expect(opened, ['current', 'source']);
      expect(find.text('Batch biasa · Tervalidasi'), findsOneWidget);
      expect(
        find.text('Belum ada gula sumber atau batch penerima tercatat.'),
        findsOneWidget,
      );
      await tester.scrollUntilVisible(
        find.text('Identitas dan referensi'),
        420,
        scrollable: find
            .descendant(
              of: find.byType(ListView).last,
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tester.tap(find.text('Identitas dan referensi'));
      await tester.pumpAndSettle();
      expect(find.text('ID batch'), findsOneWidget);
      expect(find.text('source'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
}
