import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/kloter/connected_production.dart';
import 'package:sobatnira/features/kloter/production_catalog_page.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';

final scope = FactoryScope.fromJson({
  'tenantId': 'tenant',
  'tenantName': 'Tenant',
  'factoryId': 'factory',
  'factoryName': 'Test',
  'role': 'admin',
});

http.Response response(Json body) => http.Response(jsonEncode(body), 200);

void main() {
  test(
    'after a write, only reload visible detail and defer hidden lot pages',
    () async {
      final calls = <String>[];
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          final uri = request.url;
          final q = uri.queryParameters;
          if (uri.path.endsWith('/production-report')) {
            calls.add(q['view'] ?? 'detail');
            return response({
              'view': q['view'],
              'items': [],
              'totals': {'lotCount': 0},
              'grades': [],
            });
          }
          if (uri.path.endsWith('/counts')) {
            calls.add('counts');
            return response({'total': 0, 'open': 0, 'closed': 0});
          }
          if (uri.path.endsWith('/review-tasks')) {
            calls.add('reviews');
            return response({'items': []});
          }
          calls.add(q['receivedFrom'] != null ? 'home' : 'browser');
          return response({'items': [], 'nextCursor': null});
        }),
      );
      final live = ConnectedProduction(api, scope);
      addTearDown(api.close);
      addTearDown(live.dispose);
      await live.refresh();
      await live.browser.refresh();
      await live.reviewNotes.refresh();
      await live.reports.ensureDetails();
      calls.clear();
      await live.afterChange(browserVisible: false, reportVisible: false);
      expect(calls, unorderedEquals(['summary', 'home']));
      expect(live.reports.data, isNull);
      calls.clear();
      await live.visitBrowser();
      await live.visitBrowser();
      expect(calls, unorderedEquals(['browser', 'counts']));
      calls.clear();
      await live.afterChange(
        browserVisible: true,
        reportVisible: false,
        includeReviews: true,
      );
      expect(
        calls,
        unorderedEquals([
          'summary',
          'home',
          'browser',
          'counts',
          'reviews',
          'reviews',
          'reviews',
        ]),
      );
      calls.clear();
      await live.reports.ensureDetails();
      expect(calls, ['detail']);
    },
  );

  test(
    'post-write review refresh does not reuse a pre-write response',
    () async {
      final release = Completer<void>();
      var calls = 0;
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          final old = ++calls <= 3;
          if (old) await release.future;
          return response({
            'items': [
              {
                'id': request.url.queryParameters['status'],
                'version': old ? 1 : 2,
              },
            ],
          });
        }),
      );
      final live = ConnectedProduction(api, scope);
      addTearDown(api.close);
      addTearDown(live.dispose);
      final first = live.reviewNotes.refresh();
      final latest = live.reviewNotes.refreshAfterWrite();
      release.complete();
      await Future.wait([first, latest]);
      expect(calls, 6);
      expect(live.reviewNotes.notes.map((note) => note.task['version']), [
        2,
        2,
        2,
      ]);
    },
  );

  testWidgets(
    'closing the supplier editor without saving does not reload the list',
    (tester) async {
      var changes = 0;
      var reads = 0;
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          reads++;
          return response({
            'items': [
              {'id': 'one', 'name': 'Pemasok Uji', 'isActive': true},
            ],
            'total': 1,
            'limit': 20,
          });
        }),
      );
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(
          home: ProductionCatalogPage(
            api: api,
            scope: scope,
            kind: ProductionCatalog.suppliers,
            onChanged: () => changes++,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Pemasok Uji'));
      await tester.tap(find.text('Pemasok Uji'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Batal'));
      await tester.pumpAndSettle();
      expect(reads, 1);
      expect(changes, 0);
    },
  );
}
