import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/kloter/connected_production.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/features/pengaturan/connected_expenses_page.dart';
import 'package:sobatnira/features/pengaturan/expense_report.dart';

final scope = FactoryScope.fromJson({
  'tenantId': 'tenant',
  'tenantName': 'Tenant',
  'factoryId': 'A',
  'factoryName': 'Test',
  'role': 'admin',
});

Json page(int offset) => {
  'view': 'page',
  'offset': offset,
  'limit': 20,
  'nextOffset': offset < 100 ? offset + 20 : null,
  'totals': {
    'lotCount': 101,
    'producedLotCount': 2,
    'totalCostRupiah': '50000',
  },
  'items': [
    for (var i = offset; i < offset + 20 && i < 101; i++)
      {
        'lotId': 'lot-$i',
        'code': 'K-$i',
        'supplier': 'Test',
        'closed': i != 1,
        'calculation': i == 20 || i == 100
            ? {'totalCostRupiah': '25000'}
            : null,
      },
  ],
};

void main() {
  for (final status in [400, 403, 503]) {
    test('fallback only for an unsupported report query ($status)', () async {
      final requests = <Uri>[];
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          requests.add(request.url);
          if (request.url.queryParameters.containsKey('view')) {
            return http.Response(
              jsonEncode({'message': 'Terdapat field yang tidak didukung.'}),
              status,
            );
          }
          return http.Response('{"items":[]}', 200);
        }),
      );
      addTearDown(api.close);
      final source = ExpenseReport(api, scope, synthetic: false);
      if (status == 400) {
        expect((await source.page(0))['items'], isEmpty);
        expect(requests.length, 2);
      } else {
        await expectLater(source.page(0), throwsA(isA<ReviewApiError>()));
        expect(requests.length, 1);
      }
    });
  }

  testWidgets(
    'admin pages through expenses without fetching a second lot list',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final paths = <String>[];
      final api = ReviewApi(
        'fixture',
        client: MockClient((req) async {
          paths.add(req.url.pathSegments.last);
          if (req.url.path.endsWith('/cost-corrections')) {
            return http.Response('{"items":[]}', 200);
          }
          expect(
            req.url.path,
            endsWith('/factories/A/production/production-report'),
          );
          final q = req.url.queryParameters;
          expect(q['view'], 'page');
          expect(q['limit'], '20');
          return http.Response(jsonEncode(page(int.parse(q['offset']!))), 200);
        }),
      );
      final production = ConnectedProduction(api, scope);
      addTearDown(api.close);
      addTearDown(production.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: ConnectedExpensesPage(
            production: production,
            onNavigate: (_) {},
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Rp50.000'), findsOneWidget);
      expect(find.text('Isi biaya'), findsOneWidget);
      expect(find.text('K-1'), findsOneWidget);
      expect(find.text('K-0'), findsNothing);
      expect(find.text('1 dari 6'), findsOneWidget);
      expect(paths, unorderedEquals(['production-report', 'cost-corrections']));
      await tester.ensureVisible(find.byTooltip('Berikutnya'));
      await tester.tap(find.byTooltip('Berikutnya'));
      await tester.pumpAndSettle();
      expect(find.text('K-20'), findsOneWidget);
      expect(find.text('Rp50.000'), findsOneWidget);
      expect(find.text('Isi biaya'), findsNothing);
      expect(paths.length, 3);
    },
  );

  for (final scenario in [
    'complete',
    'duplicate',
    'changed',
    'invalid cursor',
  ]) {
    test('PDF export across 101 lots: $scenario', () async {
      final requests = <int>[];
      final api = ReviewApi(
        'fixture',
        client: MockClient((req) async {
          final q = req.url.queryParameters;
          expect(q['from'], DateTime.utc(2026).toIso8601String());
          expect(q['synthetic'], 'true');
          final offset = int.parse(q['offset']!);
          requests.add(offset);
          final data = page(offset);
          if (offset == 100) {
            if (scenario == 'duplicate') data['items'][0]['lotId'] = 'lot-0';
            if (scenario == 'changed') {
              data['totals']['totalCostRupiah'] = '90000';
            }
            if (scenario == 'invalid cursor') data['nextOffset'] = 100;
          }
          return http.Response(jsonEncode(data), 200);
        }),
      );
      addTearDown(api.close);
      final source = ExpenseReport(
        api,
        scope,
        synthetic: true,
        from: DateTime.utc(2026),
      );
      final current = await source.page(20);
      expect(requests, [20]);
      final result = source.exportRows(current);
      if (scenario == 'complete') {
        expect((await result).map((row) => row['lotId']), [
          'lot-20',
          'lot-100',
        ]);
      } else {
        await expectLater(result, throwsFormatException);
      }
      expect(requests, [20, 0, 40, 60, 80, 100]);
    });
  }
}
