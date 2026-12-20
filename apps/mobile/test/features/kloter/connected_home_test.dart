import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/beranda/beranda_page.dart';
import 'package:sobatnira/features/kloter/connected_production.dart';
import 'package:sobatnira/features/kloter/demo_production.dart';
import 'package:sobatnira/features/kloter/kloter_date_filter.dart';
import 'package:sobatnira/features/kloter/kloter_detail_widgets.dart';
import 'package:sobatnira/features/laporan/printable_report.dart';
import 'package:sobatnira/features/laporan/laporan_page.dart';
import 'package:sobatnira/features/laporan/report_pdf.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/main.dart';
import 'package:sobatnira/widgets/adaptive_value.dart';
import 'package:sobatnira/widgets/page_header.dart';
import 'package:sobatnira/widgets/review_status_label.dart';

import '../../support/demo_login.dart';

Json _factory(String id) => {
  'tenantId': 'tenant',
  'tenantName': 'Tenant',
  'factoryId': id,
  'factoryName': 'Pabrik $id',
  'role': 'admin',
};

Json _lot(String id, {String receivedAt = '2026-11-10T04:00:00Z'}) => {
  'id': id,
  'displayCode': 'OCR-$id',
  'receivedAt': receivedAt,
  'supplierName': 'Pemasok $id',
  'status': 'open',
  'netWeightGrams': '1250010',
  'juiceProducedLiters': '90',
  'intake': {
    'document': {'revisionNumber': 1},
  },
  'milling': {
    'document': {'revisionNumber': 1},
  },
};

Json _todayLot(String id) =>
    _lot(id, receivedAt: DateTime.now().toUtc().toIso8601String());

http.Response _json(Object result) => http.Response(
  jsonEncode(result),
  200,
  headers: {'content-type': 'application/json'},
);

void main() {
  testWidgets('home defers additional rows until the preview is expanded', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(430, 1600));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final requests = <Uri>[];
    final api = ReviewApi(
      'fixture',
      client: MockClient((request) async {
        final uri = request.url;
        requests.add(uri);
        if (uri.path.endsWith('/production-report')) {
          return _json({
            'view': 'summary',
            'items': [],
            'grades': [],
            'totals': {'lotCount': 6},
          });
        }
        expect(uri.path, endsWith('/lots'));
        final next = uri.queryParameters['after'];
        if (next == null) {
          expect(uri.queryParameters['limit'], '5');
          return _json({
            'items': [for (var i = 1; i <= 5; i++) _todayLot('$i')],
            'nextCursor': 'after-five',
          });
        }
        expect(next, 'after-five');
        expect(uri.queryParameters['limit'], '30');
        return _json({
          'items': [_todayLot('6')],
          'nextCursor': null,
        });
      }),
    );
    final live = ConnectedProduction(api, FactoryScope.fromJson(_factory('A')));
    addTearDown(api.close);
    addTearDown(live.dispose);
    await live.refresh();
    expect(requests, hasLength(2));
    expect(live.lots, hasLength(5));
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: BerandaPage(
            pager: live.home,
            kloter: const [],
            onOpenKloter: (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final more = find.text('Lihat selengkapnya');
    expect(live.home.hasMore, isTrue);
    await tester.ensureVisible(more);
    await tester.tap(more);
    await tester.pumpAndSettle();
    expect(requests, hasLength(3));
    expect(live.lots.last.code, 'OCR-6');
  });

  test(
    'account label uses profile name then email without inventing a name',
    () {
      final api = ReviewApi('synthetic');
      api.accountEmail = 'other@example.invalid';
      expect(api.accountLabel, 'other@example.invalid');
      api.accountDisplayName = '  Budi Santoso  ';
      expect(api.accountLabel, 'Budi Santoso');
      api.accountDisplayName = '   ';
      expect(api.accountLabel, 'other@example.invalid');
      api.accountEmail = null;
      expect(api.accountLabel, 'Akun saya');
      api.close();
    },
  );

  testWidgets('verified profile name appears on Beranda and Pengaturan', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(430, 950));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final api = ReviewApi(
      'fixture',
      baseUrl: 'https://eloquent-analysis-production.up.railway.app',
      client: MockClient((request) async {
        return switch (request.url.path) {
          '/auth/me' => _json({
            'user': {
              'email': 'akun@example.invalid',
              'displayName': 'Sari Wulandari',
            },
            'access': [
              {..._factory('A'), 'role': 'owner'},
            ],
          }),
          final path when path.endsWith('/production-report') => _json({
            'items': [],
            'grades': [],
            'totals': {'productionMarginRupiah': '0'},
          }),
          final path when path.endsWith('/lots') => _json({
            'items': [],
            'total': 0,
          }),
          _ => http.Response('{}', 404),
        };
      }),
    );
    await tester.pumpWidget(
      SobatNiraApp(
        connected: true,
        configurationErrors: const [],
        signIn: (_, _) async => api,
      ),
    );
    await openDemoLogin(tester);
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'putu.alvin2405356@example.invalid');
    await tester.enterText(fields.at(1), 'sobatnira-demo');
    final submit = loginSheetButton('Masuk');
    await tester.ensureVisible(submit);
    await tester.tap(submit);
    await tester.pumpAndSettle();
    expect(find.text(formatDate(DateTime.now())), findsOneWidget);
    expect(find.text('Sari Wulandari'), findsOneWidget);
    await tester.tap(find.bySemanticsLabel('Pengaturan'));
    await tester.pumpAndSettle();
    expect(find.text('Pabrik A'), findsOneWidget);
    expect(find.bySemanticsLabel('Identitas pabrik'), findsOneWidget);
    expect(find.text('Sari Wulandari · Pemilik'), findsNothing);
  });

  testWidgets('owner reopens report reminders from Beranda after dismissal', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(430, 950));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    var seen = false;
    final api = ReviewApi(
      'fixture',
      baseUrl: 'http://127.0.0.1',
      client: MockClient((request) async {
        switch (request.url.path) {
          case '/auth/me':
            return _json({
              'access': [
                {..._factory('A'), 'role': 'owner'},
              ],
            });
          case '/tenants/tenant/factories/A/report-exports/expiry-reminders':
            return _json({
              'items': [
                {
                  'id': 'report-A',
                  'stage': 3,
                  'daysRemaining': 2,
                  'expiresAt': '2026-12-09T10:00:00Z',
                  'unseen': !seen,
                },
              ],
            });
          case '/tenants/tenant/factories/A/report-exports/expiry-reminders/seen':
            seen = true;
            return _json({'recorded': true});
          default:
            return _json({'items': [], 'total': 0, 'totals': {}});
        }
      }),
    );
    await tester.pumpWidget(
      SobatNiraApp(
        connected: true,
        configurationErrors: const [],
        signIn: (_, _) async => api,
      ),
    );
    await openDemoLogin(tester);
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'owner@example.invalid');
    await tester.enterText(fields.at(1), 'sobatnira-demo');
    final submit = loginSheetButton('Masuk');
    await tester.ensureVisible(submit);
    await tester.tap(submit);
    await tester.pumpAndSettle();

    await tester.tap(find.text('Nanti'));
    await tester.pumpAndSettle();
    expect(seen, isTrue);
    final bell = find.byTooltip('Notifikasi').hitTestable();
    await tester.tap(bell);
    await tester.pumpAndSettle();
    expect(find.text('Laporan bisa diunduh 2 hari lagi'), findsOneWidget);
    expect(find.text('Pekerjaan'), findsOneWidget);

    Navigator.of(
      tester.element(find.text('Laporan bisa diunduh 2 hari lagi')),
    ).pop();
    await tester.pumpAndSettle();
    await tester.tap(find.bySemanticsLabel('Agents'));
    await tester.pumpAndSettle();
    expect(find.text('Analisis Pintar'), findsOneWidget);
    expect(bell, findsNothing);
  });

  test('legacy API batch pages are filtered before lot pagination', () async {
    final rows = [
      for (var i = 0; i < 112; i++)
        {
          'id': i,
          'lot_id': i.isEven ? 'selected' : 'other',
          'is_synthetic': i % 4 == 0,
        },
    ];
    final api = ReviewApi(
      'fixture',
      client: MockClient((request) async {
        expect(
          request.url.path,
          '/tenants/tenant/factories/A/production/batches',
        );
        final query = request.url.queryParameters;
        if (query.containsKey('lotId')) {
          return http.Response(
            jsonEncode({'message': 'Terdapat field yang tidak didukung.'}),
            400,
          );
        }
        expect(query.keys, unorderedEquals(['limit', 'offset']));
        return _json({
          'items': rows
              .skip(int.parse(query['offset']!))
              .take(int.parse(query['limit']!))
              .toList(),
        });
      }),
    );
    addTearDown(api.close);
    final result = await api.factoryBatches(
      FactoryScope.fromJson(_factory('A')),
      'selected',
      offset: 20,
      synthetic: true,
    );
    expect((result['items'] as List).map((row) => row['id']), [
      80,
      84,
      88,
      92,
      96,
      100,
      104,
      108,
    ]);
  });

  test(
    'changing report source keeps lots and batch requests in factory scope',
    () async {
      final requests = <Uri>[];
      final api = ReviewApi(
        'fixture',
        client: MockClient((request) async {
          final uri = request.url;
          requests.add(uri);
          expect(uri.path, startsWith('/tenants/tenant/factories/A/'));
          if (uri.path.endsWith('/production-report')) {
            return _json({
              'items': uri.queryParameters['synthetic'] == 'true'
                  ? [
                      {'lotId': 'example'},
                    ]
                  : [],
              'grades': [],
              'totals': {'lotCount': 1},
            });
          }
          if (uri.path.endsWith('/production/batches')) {
            expect(uri.queryParameters, {
              'lotId': 'example',
              'synthetic': 'true',
              'limit': '20',
              'offset': '20',
            });
            return _json({'items': []});
          }
          if (uri.path.endsWith('/lots/counts')) {
            return _json({'total': 1, 'open': 1, 'closed': 0});
          }
          expect(uri.path, endsWith('/lots'));
          final synthetic = uri.queryParameters['synthetic'] == 'true';
          return _json({
            'items': [
              if (synthetic)
                {..._todayLot('example'), 'synthetic': true}
              else
                _todayLot('official'),
            ],
            'total': 1,
          });
        }),
      );
      final scope = FactoryScope.fromJson(_factory('A'));
      final changes = <bool>[];
      final live = ConnectedProduction(
        api,
        scope,
        synthetic: true,
        onSyntheticChanged: changes.add,
      );
      addTearDown(live.dispose);
      addTearDown(api.close);
      await live.refresh();
      expect(live.error, isNull);
      expect(live.reports.error, isNull);
      expect(live.lots.single.id, 'example');
      final today = DateUtils.dateOnly(DateTime.now());
      for (final request in requests.where(
        (uri) => uri.path.contains('/lots'),
      )) {
        expect(
          request.queryParameters['receivedFrom'],
          today.toUtc().toIso8601String(),
        );
        expect(
          request.queryParameters['receivedBefore'],
          DateTime(
            today.year,
            today.month,
            today.day + 1,
          ).toUtc().toIso8601String(),
        );
      }
      expect(
        requests.map((uri) => uri.path.split('/').last),
        unorderedEquals(['lots', 'production-report']),
      );
      await api.factoryBatches(scope, 'example', synthetic: true, offset: 20);
      final changed = Completer<void>();
      live.addListener(() {
        if (!live.loading &&
            live.lots.single.id == 'official' &&
            !changed.isCompleted) {
          changed.complete();
        }
      });
      await live.reports.setSynthetic(false);
      await changed.future;
      expect(changes, [false]);
      expect(live.browser.initialized, isFalse);
      expect(requests.where((u) => u.path.endsWith('/lots')), hasLength(2));
      expect(live.lots.single.id, 'official');
    },
  );

  testWidgets(
    'login opens the team home and isolates data when switching factory',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final nextFactory = Completer<http.Response>();
      var sessionRejected = false;
      var rejectReview = false;
      final api = ReviewApi(
        'local-token',
        client: MockClient((request) async {
          if (request.url.path == '/auth/me') {
            if (sessionRejected) return http.Response('{}', 401);
            return _json({
              'access': [_factory('A'), _factory('B')],
            });
          }
          if (request.url.path.endsWith('/lots/counts')) {
            return _json({'total': 2, 'open': 2, 'closed': 0});
          }
          if (request.url.path.endsWith('/factories/A/lots')) {
            expect(request.url.queryParameters['includeSummary'], 'true');
            return _json({
              'items': [_todayLot('A')],
              'total': 1,
            });
          }
          if (request.url.path.endsWith('/factories/B/lots')) {
            return nextFactory.future;
          }
          if (request.url.path.endsWith(
            '/factories/B/production/lots/draft/costs',
          )) {
            expect(request.method, 'POST');
            expect(request.headers['authorization'], 'Bearer local-token');
            expect(jsonDecode(request.body), {
              'version': 0,
              'caneCostRupiah': '200000',
              'operationalCostRupiah': '88000',
              'ingredientCostRupiah': '25000',
              'otherCostRupiah': '0',
            });
            return _json({'operational_rupiah': '88000'});
          }
          if (request.url.path.endsWith(
            '/factories/B/production/production-report',
          )) {
            expect(request.headers['authorization'], 'Bearer local-token');
            return _json({
              'totals': {
                'lotCount': 1,
                'producedLotCount': 1,
                'batchCount': 1,
                'caneNetKg': '1250',
                'finalSugarKg': '25',
                'totalCostRupiah': '225000',
                'productionMarginRupiah': '375000',
              },
              'grades': [],
              'items': [
                {
                  'lotId': 'B',
                  'code': 'OCR-B',
                  'supplier': 'Pemasok B',
                  'receivedAt': '2026-11-10T04:00:00Z',
                  'caneNetKg': '1250',
                  'closed': false,
                  'calculation': {
                    'finalSugarKg': '25',
                    'rendemenPercent': '2',
                    'caneNetKg': '1250',
                    'productionMarginRupiah': '375000',
                    'costs': {
                      'operationalRupiah': '125000',
                      'caneRupiah': '100000',
                    },
                  },
                  'batches': [
                    {
                      'id': 'batch-b',
                      'code': 'BATCH-UJI',
                      'wokNumber': 1,
                      'quantityMl': '40000',
                      'occurredAt': '2026-11-10T06:00:00Z',
                      'physicalWeightKg': '25',
                      'grades': [
                        {
                          'code': 'A',
                          'weightKg': '25',
                          'pricePerKgRupiah': '17000',
                        },
                      ],
                    },
                  ],
                },
              ],
            });
          }
          if (request.url.path.endsWith('/review-notifications') ||
              request.url.path.endsWith('/review-tasks')) {
            expect(request.url.queryParameters['factory_id'], 'B');
            if (!rejectReview) return _json({'items': [], 'unread_count': 0});
            sessionRejected = true;
            return http.Response('{}', 401);
          }
          return http.Response('{}', 404);
        }),
      );
      await tester.pumpWidget(
        SobatNiraApp(
          connected: true,
          configurationErrors: const [],
          signIn: (_, _) async => api,
        ),
      );
      await openDemoLogin(tester);
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), 'admin@example.invalid');
      await tester.enterText(fields.at(1), 'sobatnira-demo');
      final submit = loginSheetButton('Masuk');
      await tester.ensureVisible(submit);
      await tester.tap(submit);
      await tester.pumpAndSettle();
      expect(find.byType(BerandaPage), findsOneWidget);
      for (final tab in ['Beranda', 'Kloter', 'Laporan', 'Pengaturan']) {
        expect(find.bySemanticsLabel(tab), findsOneWidget);
      }
      expect(find.bySemanticsLabel('Agents'), findsNothing);
      expect(find.text('OCR-A'), findsOneWidget);
      expect(find.text('Rp15.745.000'), findsNothing);
      await tester.tap(find.byTooltip('Pilih pabrik'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Pabrik B'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('OCR-A'), findsNothing);
      nextFactory.complete(
        _json({
          'items': [_todayLot('B'), _todayLot('draft')],
          'total': 2,
        }),
      );
      await tester.pumpAndSettle();
      expect(find.text('OCR-B'), findsOneWidget);
      await tester.tap(find.bySemanticsLabel('Laporan'));
      await tester.pumpAndSettle();
      expect(find.byType(LaporanPage), findsOneWidget);
      expect(find.text('Gula final per hari (Kg)'), findsOneWidget);
      expect(find.text('25 kg'), findsWidgets);
      await tester.tap(find.text('Margin').first);
      await tester.pumpAndSettle();
      expect(
        find.text('Margin sementara untuk kloter yang masih terbuka.'),
        findsNothing,
      );
      final marginAmounts = tester
          .widgetList<NiraValue>(
            find.byWidgetPredicate(
              (widget) =>
                  widget is NiraValue &&
                  const {
                    'Margin Produksi',
                    'Nilai produksi',
                    'Total biaya',
                  }.contains(widget.label),
            ),
          )
          .toList();
      expect(marginAmounts, hasLength(3));
      expect(
        marginAmounts.map((amount) => amount.style.fontSize).toSet(),
        hasLength(1),
      );
      await tester.tap(find.bySemanticsLabel('Beranda'));
      await tester.pumpAndSettle();
      final recap = find.text('Rekap');
      await tester.ensureVisible(recap);
      await tester.tap(recap);
      await tester.pumpAndSettle();
      expect(find.text('Ekspor laporan'), findsOneWidget);
      await tester.tap(find.bySemanticsLabel('Beranda'));
      await tester.pumpAndSettle();
      final expenses = find.text('Biaya Ops');
      await tester.ensureVisible(expenses);
      await tester.tap(expenses);
      await tester.pumpAndSettle();
      expect(find.text('Biaya Operasional'), findsOneWidget);
      expect(find.text('Total biaya produksi'), findsOneWidget);
      expect(find.text('Rp225.000'), findsOneWidget);
      expect(find.text('1 kloter dengan perhitungan biaya'), findsNothing);
      await tester.tap(find.text('Isi biaya'));
      await tester.pumpAndSettle();
      final inputs = find.byType(TextFormField);
      for (final (index, value) in ['200000', '88000', '25000', '0'].indexed) {
        await tester.enterText(inputs.at(index), value);
      }
      await tester.tap(find.text('Simpan'));
      await tester.pumpAndSettle();
      expect(find.text('Rp88.000'), findsOneWidget);
      await tester.tap(find.text('OCR-B'));
      await tester.pumpAndSettle();
      expect(find.text('Rp125.000'), findsOneWidget);
      expect(find.text('Rp17.000/kg'), findsOneWidget);
      await tester.tap(find.bySemanticsLabel('Beranda'));
      await tester.pumpAndSettle();
      await tester.tap(find.bySemanticsLabel('Laporan'));
      await tester.pumpAndSettle();
      expect(
        find.text('Margin sementara untuk kloter yang masih terbuka.'),
        findsNothing,
      );
      await tester.tap(find.bySemanticsLabel('Beranda'));
      await tester.pumpAndSettle();
      final pekerjaan = find.text('Pekerjaan');
      expect(pekerjaan, findsNothing);
      await tester.tap(find.bySemanticsLabel('Pengaturan'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(pekerjaan, 150);
      rejectReview = true;
      await tester.tap(pekerjaan);
      await tester.pumpAndSettle();
      expect(find.text('Sesi berakhir. Masuk kembali.'), findsOneWidget);
      expect(find.byType(BerandaPage), findsNothing);
    },
  );

  testWidgets(
    'team lot detail opens scoped batches and keeps operations in process tabs',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 1000));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      const root = '/tenants/tenant/factories/A';
      final first = {
        ..._lot('first'),
        'displayCode': 'OCR-SAMA',
        'brix': '19.5',
      };
      final firstDetail = Completer<http.Response>();
      final retriedDetail = Completer<http.Response>();
      final second = {
        ..._lot('second'),
        'displayCode': 'OCR-SAMA',
        'netWeightGrams': '875000',
      };
      final opened = <String>[];
      final caneLotIds = <String?>[];
      final removedReads = <String>[];
      var listReads = 0;
      final reportLotIds = <String?>[];
      final batch = {
        'id': 'batch-first',
        'lot_id': 'first',
        'wok_number': 1,
        'code': 'BATCH-UJI-1',
        'kind': 'normal',
        'status': 'approved',
        'occurred_at': '2026-11-10T06:00:00Z',
        'quantity_ml': '83500',
        'physical_weight_kg': '29.25',
        'costSaved': true,
        'remainingMl': '0',
        'grades': [],
        'finalSugarKg': '27',
        'exactValueRupiah': '540000',
      };
      final api = ReviewApi(
        'local-token',
        client: MockClient((request) async {
          final path = request.url.path;
          if (path == '$root/lots') listReads++;
          if (path == '$root/production/production-report') {
            reportLotIds.add(request.url.queryParameters['lotId']);
          }
          if (path.endsWith('/juice/availability') ||
              path.startsWith('$root/production/sugar') ||
              path.endsWith('/traceability')) {
            removedReads.add(path);
          }
          if (path == '$root/stock/sugarcane') {
            final lotId = request.url.queryParameters['lotId'];
            caneLotIds.add(lotId);
            return _json({'quantityKg': lotId == 'first' ? '0' : '24.5'});
          }
          if (path == '$root/lots/first' || path == '$root/lots/second') {
            opened.add(path);
          }
          return switch (path) {
            '/auth/me' => _json({
              'access': [_factory('A')],
            }),
            '$root/lots/counts' => _json({'total': 2, 'open': 2, 'closed': 0}),
            '$root/lots' => _json({
              'items': [
                {...first, 'milling': null},
                second,
              ],
              'total': 2,
            }),
            '$root/lots/first' =>
              opened.length == 1 ? firstDetail.future : retriedDetail.future,
            '$root/lots/second' => _json(second),
            '$root/lots/first/history' => _json({
              'items': [],
              'limit': 20,
              'total': 0,
            }),
            '$root/production/batches' => _json({
              'items': request.url.queryParameters['lotId'] == 'first'
                  ? [
                      batch,
                      {
                        ...batch,
                        'id': 'batch-cancelled',
                        'code': 'BATCH-BATAL',
                        'status': 'cancelled',
                        'quantity_ml': '44000',
                        'physical_weight_kg': '16',
                      },
                    ]
                  : [],
            }),
            '$root/production/batches/batch-first' => _json(batch),
            '$root/production/production-report' => _json({
              'items': [
                {'lotId': 'second', 'code': 'OCR-SAMA', 'batches': []},
                {
                  'lotId': 'first',
                  'code': 'OCR-SAMA',
                  'supplier': first['supplierName'],
                  'receivedAt': first['receivedAt'],
                  'batches': [
                    {
                      'code': 'BATCH-UJI-1',
                      'wokNumber': 1,
                      'occurredAt': '2026-11-10T06:00:00Z',
                      'quantityMl': '83500',
                      'physicalWeightKg': '29.25',
                      'finalSugarKg': '27',
                      'grades': [],
                    },
                  ],
                },
              ],
              'grades': [],
              'totals': {'lotCount': 2},
            }),
            _ => http.Response('{}', 404),
          };
        }),
      );
      await tester.pumpWidget(
        SobatNiraApp(
          connected: true,
          configurationErrors: const [],
          signIn: (_, _) async => api,
        ),
      );
      await openDemoLogin(tester);
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), 'admin@example.invalid');
      await tester.enterText(fields.at(1), 'sobatnira-demo');
      final submit = loginSheetButton('Masuk');
      await tester.ensureVisible(submit);
      await tester.tap(submit);
      await tester.pumpAndSettle();

      Future<void> tap(Finder finder) async {
        await tester.ensureVisible(finder);
        await tester.tap(finder);
        await tester.pumpAndSettle();
      }

      await tap(find.bySemanticsLabel('Kloter'));
      expect(
        find.byWidgetPredicate(
          (widget) => widget is NiraValue && widget.value == '1.250,01 kg',
        ),
        findsOneWidget,
      );
      await tap(find.text('Pemasok first'));
      final openProcess = find.widgetWithText(
        FilledButton,
        'Buka data tebu dan penggilingan',
      );
      expect(find.text('Memuat data kloter…'), findsOneWidget);
      expect(tester.widget<FilledButton>(openProcess).onPressed, isNull);
      firstDetail.complete(http.Response('{}', 503));
      await tester.pumpAndSettle();
      expect(tester.widget<FilledButton>(openProcess).onPressed, isNull);
      await tap(find.text('Coba lagi'));
      expect(find.text('Coba lagi'), findsNothing);
      expect(find.text('Memuat data kloter…'), findsOneWidget);
      expect(tester.widget<FilledButton>(openProcess).onPressed, isNull);
      retriedDetail.complete(_json(first));
      await tester.pumpAndSettle();
      expect(find.text('Memuat data kloter…'), findsNothing);
      expect(tester.widget<FilledButton>(openProcess).onPressed, isNotNull);
      expect(find.text('1.250,01 kg'), findsOneWidget);
      expect(find.text('OCR-SAMA'), findsOneWidget);
      expect(find.text('Pemasok first'), findsOneWidget);
      expect(find.text('ID kloter'), findsNothing);
      expect(find.text('Tanggal penerimaan'), findsOneWidget);
      final heading = find.byType(KloterHeading);
      final headingStatus = find.descendant(
        of: heading,
        matching: find.byType(ReviewStatusLabel),
      );
      Finder headingIcon(IconData icon) =>
          find.descendant(of: heading, matching: find.byIcon(icon));
      expect(headingStatus, findsOneWidget);
      expect(headingIcon(Icons.badge_outlined), findsOneWidget);
      expect(headingIcon(Icons.calendar_month_outlined), findsOneWidget);
      expect(find.text('Ringkasan kloter'), findsOneWidget);
      expect(find.text('Stok tebu tersisa'), findsNothing);
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('Lihat detail'), findsNothing);
      expect(find.text('Coba lagi'), findsNothing);
      expect(find.text('19,5 °Bx'), findsOneWidget);
      expect(find.text('90 L'), findsOneWidget);
      for (final extra in [
        'Tambah batch',
        'Stok gula kloter',
        'Stok fisik nira',
        'Edit kloter',
        'Transfer nira',
        'Penutupan dan riwayat',
        'Produksi dan margin kloter',
      ]) {
        expect(find.text(extra), findsNothing);
      }
      await tap(find.text('Buka data tebu dan penggilingan'));
      expect(headingStatus, findsOneWidget);
      expect(
        find.descendant(of: headingStatus, matching: find.text('Disahkan')),
        findsOneWidget,
      );
      expect(headingIcon(Icons.badge_outlined), findsOneWidget);
      expect(headingIcon(Icons.calendar_month_outlined), findsOneWidget);
      expect(find.text('Buka Pekerjaan'), findsNothing);
      expect(find.text('Foto, bukti, dan revisi di Pekerjaan'), findsOneWidget);
      final editLot = find.text('Edit kloter');
      await tester.ensureVisible(editLot);
      await tester.pumpAndSettle();
      expect(editLot.hitTestable(), findsOneWidget);
      await tap(find.text('Penggilingan'));
      expect(headingStatus, findsOneWidget);
      expect(
        find.descendant(of: headingStatus, matching: find.text('Disahkan')),
        findsOneWidget,
      );
      expect(find.text('Buka Pekerjaan'), findsNothing);
      for (final removed in [
        'Stok nira',
        'Stok dan aksi',
        'Nira tersedia',
        'Stok fisik nira',
        'Nira direservasi',
        'Transfer nira',
        'Penutupan dan riwayat',
      ]) {
        expect(find.text(removed), findsNothing);
      }
      await tap(find.byTooltip('Kembali'));
      final batchEntry = find.text('BATCH-UJI-1');
      await tester.scrollUntilVisible(batchEntry, 160);
      expect(find.text('1 tervalidasi · 1 dibatalkan'), findsNothing);
      expect(find.text('Semua tervalidasi'), findsNothing);
      expect(find.text('83,5 L'), findsOneWidget);
      expect(find.text('29,25 kg'), findsOneWidget);
      await tap(batchEntry);
      expect(find.text('Detail batch'), findsOneWidget);
      expect(find.text('83,5 L'), findsOneWidget);
      expect(find.text('29,25 kg'), findsOneWidget);
      expect(find.text('Asal hasil dan riwayat rework'), findsNothing);
      expect(find.text('Nilai produksi dan margin kloter'), findsOneWidget);
      await tap(find.byTooltip('Kembali'));
      final detailScroll = find.byWidgetPredicate(
        (widget) =>
            widget is Scrollable && widget.axisDirection == AxisDirection.down,
      );
      expect(find.text('Stok gula kloter'), findsNothing);
      final history = find.text('Riwayat perubahan kloter');
      await tester.scrollUntilVisible(history, 140, scrollable: detailScroll);
      await Scrollable.ensureVisible(tester.element(history), alignment: .5);
      await tester.pumpAndSettle();
      await tap(history);
      expect(
        tester.widget<NiraPageHeader>(find.byType(NiraPageHeader)).outlinedBack,
        isTrue,
      );
      expect(find.byIcon(Icons.chevron_left), findsOneWidget);
      expect(find.text('Belum ada perubahan tercatat.'), findsOneWidget);
      await tap(find.byTooltip('Kembali'));
      await tap(find.byTooltip('Kembali'));

      await tap(find.text('Pemasok second'));
      expect(find.text('875 kg'), findsOneWidget);
      expect(find.text('24,5 kg'), findsNothing);
      final emptyBatch = find.text('Belum ada catatan pemasakan');
      await tester.scrollUntilVisible(
        emptyBatch,
        160,
        scrollable: find.byWidgetPredicate(
          (widget) =>
              widget is Scrollable &&
              widget.axisDirection == AxisDirection.down,
        ),
      );
      await Scrollable.ensureVisible(tester.element(emptyBatch), alignment: .5);
      await tester.pumpAndSettle();
      expect(emptyBatch.hitTestable(), findsOneWidget);
      expect(find.text('0 batch'), findsNothing);
      expect(find.text('Batch kloter'), findsOneWidget);
      expect(find.text('Semua tervalidasi'), findsNothing);
      expect(find.text('Tambah batch'), findsNothing);
      expect(find.text('Stok gula kloter'), findsNothing);
      expect(find.text('BATCH-UJI-1'), findsNothing);
      expect(opened.toSet(), {'$root/lots/first', '$root/lots/second'});
      expect(caneLotIds, isEmpty);
      expect(removedReads, isEmpty);
      // Beranda and the independently filtered Kloter tab each fetch one page.
      expect(listReads, 2);
      expect(reportLotIds, [null]);
    },
  );

  test(
    'connected recap and PDF use the same approved factory-period snapshot',
    () async {
      final report = PrintableReport.fromApprovedLots(
        PrintableReportKind.production,
        factory: 'Pabrik uji',
        filter: KloterDateFilter(
          KloterPeriod.custom,
          DateTimeRange(
            start: DateTime(2026, 11, 10),
            end: DateTime(2026, 11, 10),
          ),
        ),
        lots: [
          connectedLot(_lot('A')),
          connectedLot(_lot('B', receivedAt: '2026-11-11T04:00:00Z')),
          connectedLot({
            ..._lot('C'),
            'intake': null,
            'milling': null,
            'netWeightGrams': null,
          }),
        ],
      );
      expect(report.recap!.kloter.map((lot) => lot.code), ['OCR-A']);
      final lot = report.recap!.kloter.single;
      expect(lot.cane, '1.250,01 kg');
      expect(lot.juice, '90 L');
      expect(lot.batches, isEmpty);
      expect(lot.margin, isNull);
      expect(report.totalDisplay, '-');
      expect(
        utf8.decode((await buildReportPdf(report)).take(4).toList()),
        '%PDF',
      );
    },
  );
}
