import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/kloter/connected_lot_pager.dart';
import 'package:sobatnira/features/kloter/kloter_date_filter.dart';
import 'package:sobatnira/features/kloter/kloter_list_page.dart';
import 'package:sobatnira/features/kloter/demo_production.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/sobatnira_ui.dart';

final scope = FactoryScope.fromJson({
  'tenantId': 'tenant',
  'factoryId': 'A',
  'tenantName': 'Tenant',
  'factoryName': 'A',
  'role': 'admin',
});
Json lot(String id, {String status = 'open', String? date}) => {
  'id': id,
  'displayCode': id,
  'supplierName': 'Pemasok',
  'status': status,
  'receivedAt': date ?? DateTime(2026, 11, 20, 10).toUtc().toIso8601String(),
};
http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json'},
);

void main() {
  test('shared reads isolate accounts, factories and filters and canonicalize query order', () async {
    final release = Completer<void>();
    var calls = 0;
    final client = MockClient((request) async {
      calls++;
      await release.future;
      return json({'items': []});
    });
    final first = ReviewApi('account-a', client: client);
    final second = ReviewApi('account-b', client: client);
    final requests = [
      first.getProduction(['factory-a', 'lots'], query: {'q':'cane', 'status':'open'}),
      first.getProduction(['factory-a', 'lots'], query: {'status':'open', 'q':'cane'}),
      first.getProduction(['factory-b', 'lots'], query: {'q':'cane', 'status':'open'}),
      first.getProduction(['factory-a', 'lots'], query: {'q':'other', 'status':'open'}),
      second.getProduction(['factory-a', 'lots'], query: {'q':'cane', 'status':'open'}),
    ];
    await Future<void>.delayed(Duration.zero);
    expect(calls, 4);
    release.complete();
    await Future.wait(requests);
    first.accountDisplayName = 'Synthetic user';
    first.accountEmail = 'synthetic@example.invalid';
    first.close();
    expect(first.accountLabel, 'Akun saya');
    second.close();
  });

  test('refresh after a write does not join a pre-write read', () async {
    final release = Completer<void>();
    var gets = 0;
    final api = ReviewApi('synthetic', client: MockClient((request) async {
      if (request.method != 'GET') return json({});
      gets++;
      if (gets == 1) await release.future;
      return json({'items': []});
    }));
    final old = api.getProduction(['synthetic']);
    await api.writeProduction(['synthetic'], {}, expectedStatus: 200);
    await api.getProduction(['synthetic']);
    expect(gets, 2);
    release.complete();
    await old;
    api.close();
  });

  test('identical concurrent reads share transport and later reads reload', () async {
    final release = Completer<void>();
    var calls = 0;
    final api = ReviewApi('synthetic', client: MockClient((request) async {
      calls++;
      await release.future;
      return json({'items': []});
    }));
    final first = api.getProduction(['synthetic']);
    final second = api.getProduction(['synthetic']);
    await Future<void>.delayed(Duration.zero);
    expect(calls, 1);
    release.complete();
    await Future.wait([first, second]);
    await api.getProduction(['synthetic']);
    expect(calls, 2);
    api.close();
  });

  for (final legacy in [false, true]) {
    testWidgets('connected date pagination with legacy=$legacy', (
      tester,
    ) async {
      final rows = [
        for (var day = 20; day >= 10; day--)
          lot(
            'KLOTER-$day',
            date: DateTime(2026, 11, day, 10).toIso8601String(),
          ),
        if (legacy)
          for (var index = 0; index < 30; index++)
            lot(
              'TAMBAHAN-$index',
              date: DateTime(2026, 11, 19, 10).toIso8601String(),
            ),
      ];
      final api = ReviewApi(
        'fixture',
        baseUrl: legacy
            ? 'https://eloquent-analysis-production.up.railway.app'
            : 'http://localhost:3000',
        client: MockClient((request) async {
          if (request.url.path.endsWith('/counts')) {
            return json({
              'total': rows.length,
              'open': rows.length,
              'closed': 0,
            });
          }
          return json({
            'items': rows,
            if (legacy) 'total': rows.length else 'nextCursor': null,
          });
        }),
      );
      final pager = ConnectedLotPager(api, scope);
      addTearDown(pager.dispose);
      addTearDown(api.close);
      await pager.refresh();
      await tester.binding.setSurfaceSize(const Size(430, 1100));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: KloterListPage(
              pager: pager,
              kloter: const [],
              onOpenKloter: (_) {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('1 dari 2'), findsOneWidget);
      expect(find.text('10 November 2026'), findsNothing);
      if (legacy) expect(find.text('31 kloter'), findsOneWidget);
      await tester.ensureVisible(find.byType(NiraPagination));
      await tester.tap(find.byTooltip('Berikutnya'));
      await tester.pumpAndSettle();
      expect(find.text('2 dari 2'), findsOneWidget);
      expect(find.text('KLOTER-10'), findsOneWidget);
      expect(find.text('11 November 2026'), findsNothing);
      await tester.tap(find.byTooltip('Sebelumnya'));
      await tester.pumpAndSettle();
      expect(find.text('1 dari 2'), findsOneWidget);
    });
  }

  test('Railway lama memakai kontraknya sejak permintaan pertama', () async {
    final requests = <Uri>[];
    final api = ReviewApi(
      'fixture',
      baseUrl: 'https://eloquent-analysis-production.up.railway.app',
      client: MockClient((request) async {
        requests.add(request.url);
        return json({'items': [], 'total': 0});
      }),
    );
    final pager = ConnectedLotPager(api, scope, status: 'open');
    addTearDown(pager.dispose);
    addTearDown(api.close);
    await pager.refresh();
    expect(pager.error, isNull);
    await api.productionReport(scope, summaryOnly: true);
    expect(
      await ReviewApi.readFeatureAvailable(api.sugarStock(scope)),
      isFalse,
    );
    expect(
      await ReviewApi.readFeatureAvailable(
        api.getProduction([...scope.basePath, 'production', 'masters']),
      ),
      isFalse,
    );
    expect(requests, hasLength(2));
    expect(requests.first.path, endsWith('/lots'));
    expect(requests.first.queryParameters['offset'], '0');
    expect(requests.first.queryParameters, isNot(contains('pagination')));
    expect(requests.last.path, endsWith('/production-report'));
    expect(requests.last.queryParameters, isNot(contains('view')));
  });

  test('offset API keeps scoped filters, counts and load more', () async {
    var cursorAttempts = 0;
    var countAttempts = 0;
    final unsupportedCounts = Completer<http.Response>();
    final offsets = <int>[];
    final rows = [
      for (var i = 0; i < 105; i++)
        lot('UJI-${i + 100}', status: i.isEven ? 'open' : 'closed'),
    ];
    final api = ReviewApi(
      'token',
      client: MockClient((request) async {
        if (request.url.path.endsWith('/counts')) {
          countAttempts++;
          return unsupportedCounts.future;
        }
        expect(request.url.path, '/tenants/tenant/factories/A/lots');
        final query = request.url.queryParameters;
        if (query['pagination'] == 'cursor') {
          cursorAttempts++;
          return json({'message': 'Terdapat field yang tidak didukung.'}, 400);
        }
        expect(query['synthetic'], 'true');
        expect(query['receivedFrom'], isNotNull);
        expect(query['receivedBefore'], isNotNull);
        expect(query['includeSummary'], 'true');
        expect(query.containsKey('searchMode'), isFalse);
        final offset = int.parse(query['offset']!);
        offsets.add(offset);
        return json({
          'items': rows.skip(offset).take(100).toList(),
          'total': 105,
        });
      }),
    );
    final pager = ConnectedLotPager(api, scope, synthetic: true);
    addTearDown(pager.dispose);
    addTearDown(api.close);
    final day = DateTime(2026, 11, 20);
    final date = KloterDateFilter(
      KloterPeriod.custom,
      DateTimeRange(start: day, end: day),
    );
    await pager.setFilters(search: '', status: 'open', date: date);
    unsupportedCounts.complete(
      json({'message': 'Cannot GET /lots/counts'}, 404),
    );
    expect(pager.error, isNull);
    expect(pager.counts, {'total': 105, 'open': 53, 'closed': 52});
    expect(pager.items, hasLength(30));
    await pager.loadMore();
    expect(pager.items, hasLength(53));
    expect(pager.hasMore, isFalse);
    expect(offsets, [0, 100]);
    await pager.setFilters(search: 'uji 103', status: 'closed', date: date);
    expect(pager.items.single.code, 'UJI-103');
    expect(pager.suggestions.single.code, 'UJI-103');
    expect(cursorAttempts, 1);
    expect(countAttempts, 1);
  });

  test('cursor page, counts and suggestions start together', () async {
    final page = Completer<http.Response>();
    final counts = Completer<http.Response>();
    final suggestions = Completer<http.Response>();
    final requests = <String>[];
    final api = ReviewApi(
      'fixture',
      client: MockClient((request) async {
        final endpoint = request.url.pathSegments.last;
        requests.add(endpoint);
        return switch (endpoint) {
          'counts' => counts.future,
          'suggestions' => suggestions.future,
          _ => page.future,
        };
      }),
    );
    final pager = ConnectedLotPager(api, scope);
    addTearDown(pager.dispose);
    addTearDown(api.close);

    final refresh = pager.setFilters(
      search: 'SYNTHETIC',
      status: 'open',
      date: null,
    );
    await Future<void>.delayed(Duration.zero);
    // All independent requests are sent before any response is released.
    expect(requests, unorderedEquals(['lots', 'counts', 'suggestions']));
    expect(pager.loading, isTrue);
    counts.complete(json({'total': 2, 'open': 1, 'closed': 1}));
    suggestions.complete(json({'items': [lot('SYNTHETIC')]}));
    await Future<void>.delayed(Duration.zero);
    expect(pager.loading, isTrue);
    page.complete(json({'items': [lot('SYNTHETIC')], 'nextCursor': null}));
    await refresh;
    expect(pager.loading, isFalse);
    expect(pager.error, isNull);
    expect(pager.items.single.code, 'SYNTHETIC');
    expect(pager.counts, {'total': 2, 'open': 1, 'closed': 1});
    expect(pager.suggestions.single.code, 'SYNTHETIC');
  });

  test('metadata failure remains retryable if the cursor page succeeds', () async {
    final page = Completer<http.Response>();
    var failCounts = true;
    final api = ReviewApi(
      'fixture',
      client: MockClient((request) async {
        if (request.url.path.endsWith('/counts')) {
          return failCounts
              ? json({'message': 'offline'}, 503)
              : json({'total': 1, 'open': 1, 'closed': 0});
        }
        return page.future;
      }),
    );
    final pager = ConnectedLotPager(api, scope);
    addTearDown(pager.dispose);
    addTearDown(api.close);
    final first = pager.refresh();
    await Future<void>.delayed(Duration.zero);
    page.complete(json({'items': [lot('ROW')], 'nextCursor': null}));
    await first;
    expect(pager.error, isNull);
    expect(pager.items.single.code, 'ROW');
    expect(pager.countsError, isA<ReviewApiError>());
    expect(pager.loading, isFalse);
    failCounts = false;
    await pager.retryMetadata();
    expect(pager.countsError, isNull);
    expect(pager.counts?['open'], 1);
    expect(pager.error, isNull);
    expect(pager.items.single.code, 'ROW');
  });

  test('rows appear before metadata and a failed suggestion retries independently', () async {
    final counts = Completer<http.Response>();
    final paths = <String>[];
    final api = ReviewApi('fixture', client: MockClient((request) async {
      final path = request.url.pathSegments.last;
      paths.add(path);
      if (path == 'counts') return counts.future;
      if (path == 'suggestions' && paths.length <= 3) return json({}, 503);
      return json({'items': [lot('ABC')], 'nextCursor': null});
    }));
    final pager = ConnectedLotPager(api, scope);
    addTearDown(pager.dispose);
    addTearDown(api.close);
    final loading = pager.setFilters(search: 'ABC', status: null, date: null);
    await Future<void>.delayed(Duration.zero);
    expect(pager.loading, isFalse);
    expect(pager.items.single.code, 'ABC');
    expect(pager.suggestionsError, isA<ReviewApiError>());
    expect(pager.error, isNull);
    counts.complete(json({'total': 1, 'open': 1, 'closed': 0}));
    await loading;
    await pager.retryMetadata();
    expect(pager.suggestions.single.code, 'ABC');
    expect(pager.suggestionsError, isNull);
    expect(paths.where((path) => path == 'lots'), hasLength(1));
    expect(paths.where((path) => path == 'counts'), hasLength(1));
  });

  testWidgets(
    'connected pagination badge and controls fit narrow enlarged text',
    (tester) async {
      final api = ReviewApi(
        'token',
        client: MockClient(
          (r) async => r.url.path.endsWith('/counts')
              ? json({'total': 250, 'open': 125, 'closed': 125})
              : json({
                  'items': [lot('LONG-KLOTER-CODE-2026-EXAMPLE')],
                  'nextCursor': 'next',
                }),
        ),
      );
      final pager = ConnectedLotPager(api, scope);
      addTearDown(pager.dispose);
      addTearDown(api.close);
      await pager.refresh();
      await tester.binding.setSurfaceSize(const Size(320, 850));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        MaterialApp(
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(2)),
            child: child!,
          ),
          home: Scaffold(
            body: KloterListPage(
              pager: pager,
              kloter: const [],
              onOpenKloter: (_) {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.text('125'), findsOneWidget);
      expect(find.text('Perlu Ditinjau'), findsOneWidget);
      expect(find.byTooltip('Tambah kloter'), findsNothing);
      final chevron = find.byIcon(Icons.keyboard_arrow_down).first;
      final header = find
          .ancestor(of: chevron, matching: find.byType(InkWell))
          .first;
      final bounds = tester.getRect(header);
      expect(
        tester.getCenter(chevron).dx,
        greaterThan(bounds.left + bounds.width * .8),
      );
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
  testWidgets(
    'loading more retains cards and scroll position through failure and retry',
    (tester) async {
      var fail = true;
      final api = ReviewApi(
        'token',
        client: MockClient((r) async {
          if (r.url.path.endsWith('/counts')) {
            return json({'total': 31, 'open': 31, 'closed': 0});
          }
          if (r.url.queryParameters.containsKey('after')) {
            if (fail) {
              return json({'message': 'offline'}, 503);
            }
            return json({
              'items': [lot('LAST')],
              'nextCursor': null,
            });
          }
          return json({
            'items': List.generate(30, (i) => lot('ROW-$i')),
            'nextCursor': 'next',
          });
        }),
      );
      final pager = ConnectedLotPager(api, scope);
      addTearDown(pager.dispose);
      addTearDown(api.close);
      await pager.refresh();
      await tester.binding.setSurfaceSize(const Size(430, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ListenableBuilder(
              listenable: pager,
              builder: (_, _) => KloterListPage(
                pager: pager,
                kloter: const [],
                onOpenKloter: (_) {},
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final scroll = tester
          .widget<CustomScrollView>(find.byType(CustomScrollView))
          .controller!;
      scroll.jumpTo(400);
      await tester.pumpAndSettle();
      final position = scroll.offset;
      await pager.loadMore();
      await tester.pumpAndSettle();
      expect(pager.items.length, 30);
      expect(scroll.offset, position);
      expect(pager.moreError, isNotNull);
      fail = false;
      await pager.loadMore();
      await tester.pumpAndSettle();
      expect(pager.items.length, 31);
      expect(scroll.offset, position);
      expect(pager.hasMore, false);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
  test(
    'fetches one page, full counts, no duplicate load and retries the same cursor',
    () async {
      final requests = <Uri>[];
      final delayed = Completer<http.Response>();
      var fail = true;
      final api = ReviewApi(
        'token',
        client: MockClient((r) async {
          requests.add(r.url);
          expect(r.headers['authorization'], 'Bearer token');
          if (r.url.path.endsWith('/counts')) {
            return json({'total': 62, 'open': 41, 'closed': 21});
          }
          if (r.url.queryParameters['after'] == 'next') {
            if (fail) return json({'message': 'try again'}, 503);
            return delayed.future;
          }
          return json({
            'items': List.generate(30, (i) => lot('A-$i')),
            'nextCursor': 'next',
          });
        }),
      );
      final pager = ConnectedLotPager(api, scope);
      addTearDown(pager.dispose);
      addTearDown(api.close);
      await pager.refresh();
      expect(requests.length, 2);
      expect(pager.items.length, 30);
      expect(pager.counts?['open'], 41);
      await pager.loadMore();
      expect(pager.moreError, isNotNull);
      expect(pager.items.length, 30);
      fail = false;
      final pending = pager.loadMore();
      await pager.loadMore();
      await Future<void>.delayed(Duration.zero);
      expect(
        requests.where((r) => r.queryParameters['after'] == 'next').length,
        2,
      );
      delayed.complete(
        json({
          'items': [lot('A-29'), lot('A-30')],
          'nextCursor': null,
        }),
      );
      await pending;
      expect(pager.items.length, 31);
      expect(pager.moreError, isNull);
      expect(pager.hasMore, false);
      await pager.loadMore();
      expect(requests.where((r) => r.path.endsWith('/counts')).length, 1);
      final before = requests.length;
      await pager.refresh();
      // Refresh only the two pages the user already opened, plus counts.
      expect(requests.length - before, 3);
    },
  );

  test(
    'filters reset cursors, ignore late pages, and use exclusive next local midnight',
    () async {
      final stale = Completer<http.Response>();
      final requests = <Uri>[];
      final api = ReviewApi(
        'token',
        client: MockClient((r) async {
          requests.add(r.url);
          if (r.url.path.endsWith('/counts')) {
            return json({'total': 5, 'open': 3, 'closed': 2});
          }
          if (r.url.path.endsWith('/suggestions')) {
            return json({
              'items': [lot('EXACT')],
            });
          }
          if (r.url.queryParameters['after'] != null) return stale.future;
          return json({
            'items': [lot(r.url.queryParameters['q'] ?? 'old')],
            'nextCursor': 'next',
          });
        }),
      );
      final pager = ConnectedLotPager(api, scope);
      addTearDown(pager.dispose);
      addTearDown(api.close);
      await pager.refresh();
      final old = pager.loadMore();
      final date = KloterDateFilter(
        KloterPeriod.custom,
        DateTimeRange(
          start: DateTime(2026, 11, 19),
          end: DateTime(2026, 11, 20),
        ),
      );
      await pager.setFilters(search: 'EXACT', status: 'closed', date: date);
      stale.complete(
        json({
          'items': [lot('stale')],
          'nextCursor': null,
        }),
      );
      await old;
      expect(pager.items.single.id, 'EXACT');
      expect(pager.loadingMore, false);
      expect(pager.suggestions.single.code, 'EXACT');
      final counts = requests.lastWhere((r) => r.path.endsWith('/counts'));
      expect(counts.queryParameters.containsKey('status'), false);
      expect(
        counts.queryParameters['receivedFrom'],
        DateTime(2026, 11, 19).toUtc().toIso8601String(),
      );
      expect(
        counts.queryParameters['receivedBefore'],
        DateTime(2026, 11, 21).toUtc().toIso8601String(),
      );
      final page = requests.lastWhere((r) => r.path.endsWith('/lots'));
      expect(page.queryParameters['status'], 'closed');
      expect(page.queryParameters.containsKey('after'), false);
      await pager.setFilters(
        search: 'EXACT',
        selectedId: 'uuid-selected',
        status: null,
        date: null,
      );
      expect(pager.filters['lotId'], 'uuid-selected');
      expect(pager.filters.containsKey('q'), false);
    },
  );

  test(
    'failure retains loaded rows and disposal suppresses late notifications',
    () async {
      var fail = false;
      final delayed = Completer<http.Response>();
      final api = ReviewApi(
        'token',
        client: MockClient((r) async {
          if (r.url.path.endsWith('/counts')) {
            return json({'total': 1, 'open': 1, 'closed': 0});
          }
          if (fail) return delayed.future;
          return json({
            'items': [lot('saved')],
            'nextCursor': null,
          });
        }),
      );
      addTearDown(api.close);
      final pager = ConnectedLotPager(api, scope);
      await pager.refresh();
      fail = true;
      final pending = pager.refresh();
      pager.dispose();
      delayed.complete(json({'message': 'offline'}, 503));
      await pending;
      expect(pager.items.single.id, 'saved');
    },
  );

  testWidgets(
    'connected list uses server badge, groups dates and searches outside loaded pages',
    (tester) async {
      final requests = <Uri>[];
      final api = ReviewApi(
        'token',
        client: MockClient((r) async {
          requests.add(r.url);
          if (r.url.path.endsWith('/counts')) {
            return json({'total': 200, 'open': 125, 'closed': 75});
          }
          if (r.url.path.endsWith('/suggestions')) {
            return json({
              'items': [lot('REMOTE-EXACT')],
            });
          }
          final q = r.url.queryParameters;
          return json({
            'items': [
              lot(
                q['lotId'] ?? q['q'] ?? 'FIRST',
                status: q['status'] ?? 'open',
              ),
            ],
            'nextCursor': null,
          });
        }),
      );
      final pager = ConnectedLotPager(api, scope);
      addTearDown(pager.dispose);
      addTearDown(api.close);
      await tester.binding.setSurfaceSize(const Size(430, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ListenableBuilder(
              listenable: pager,
              builder: (_, _) => KloterListPage(
                pager: pager,
                kloter: const [],
                onOpenKloter: (_) {},
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('125'), findsOneWidget);
      expect(find.text('FIRST'), findsOneWidget);
      expect(find.text(formatDate(DateTime(2026, 11, 20))), findsWidgets);
      await tester.enterText(find.byType(TextField), 'REMOTE');
      await tester.pumpAndSettle();
      expect(
        requests.any(
          (r) =>
              r.path.endsWith('/suggestions') &&
              r.queryParameters['q'] == 'REMOTE',
        ),
        true,
      );
      expect(find.text('REMOTE-EXACT'), findsOneWidget);
      await tester.tap(find.text('REMOTE-EXACT'));
      await tester.pumpAndSettle();
      expect(
        requests
            .lastWhere((r) => r.path.endsWith('/lots'))
            .queryParameters['lotId'],
        'REMOTE-EXACT',
      );
      await tester.tap(find.text('Tuntas'));
      await tester.pumpAndSettle();
      expect(
        requests
            .lastWhere((r) => r.path.endsWith('/lots'))
            .queryParameters['status'],
        'closed',
      );
      expect(find.text('125'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
