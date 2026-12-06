import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sobatnira/features/laporan/connected_reports.dart';
import 'package:sobatnira/features/laporan/demo_analytics.dart';
import 'package:sobatnira/features/laporan/laporan_page.dart';
import 'package:sobatnira/features/laporan/report_detail_page.dart';
import 'package:sobatnira/features/laporan/printable_report.dart';
import 'package:sobatnira/features/laporan/report_export_page.dart';
import 'package:sobatnira/features/laporan/report_pdf.dart';
import 'package:sobatnira/features/kloter/demo_production.dart' show formatDate;
import 'package:sobatnira/features/kloter/kloter_date_filter.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/sobatnira_ui.dart';
import 'package:sobatnira/main.dart';
import 'package:sobatnira/widgets/adaptive_value.dart';
import '../../support/demo_login.dart';

final scope = FactoryScope.fromJson({
  'tenantId': 'tenant',
  'tenantName': 'Tenant',
  'factoryId': 'factory',
  'factoryName': 'Pabrik uji',
  'role': 'admin',
});
Json fixture() => {
  'synthetic': false,
  'totals': {
    'lotCount': 2,
    'producedLotCount': 1,
    'batchCount': 1,
    'caneNetKg': '2500.01',
    'finalSugarKg': '30.5',
    'productionValueRupiah': '9007199254740993',
    'totalCostRupiah': '9007199254740994',
    'productionMarginRupiah': '-1',
  },
  'grades': [
    {'code': 'A', 'weightKg': '30.5', 'exactValueRupiah': '9007199254740993'},
  ],
  'items': [
    {
      'lotId': 'one',
      'code': 'DUPLICATE',
      'supplier': 'Pemasok satu',
      'receivedAt': '2026-11-19T01:00:00Z',
      'caneNetKg': '1250',
      'caneType': 'BL',
      'juiceLiters': '100',
      'calculation': {
        'finalSugarKg': '30.5',
        'rendemenPercent': '2.44',
        'productionValueRupiah': '9007199254740993',
        'totalCostRupiah': '9007199254740994',
        'productionMarginRupiah': '-1',
        'costs': {
          'caneRupiah': '9007199254740994',
          'operationalRupiah': '0',
          'ingredientRupiah': '0',
          'otherRupiah': '0',
        },
      },
      'batches': [
        {
          'id': 'batch',
          'code': 'BATCH-REAL',
          'wokNumber': 2,
          'occurredAt': '2026-11-19T03:00:00Z',
          'quantityMl': '100000',
          'physicalWeightKg': '32',
          'finalSugarKg': '30.5',
          'exactValueRupiah': '9007199254740993',
          'grades': [
            {
              'code': 'A',
              'weightKg': '30.5',
              'pricePerKgRupiah': '20001',
              'exactValueRupiah': '9007199254740993',
            },
          ],
        },
      ],
    },
    {
      'lotId': 'two',
      'code': 'DUPLICATE',
      'supplier': 'Pemasok dua',
      'receivedAt': '2026-11-19T02:00:00Z',
      'caneNetKg': '1250.01',
      'caneType': null,
      'juiceLiters': null,
      'calculation': null,
      'batches': [],
    },
  ],
};
http.Response response(Json value) => http.Response(jsonEncode(value), 200);

void main() {
  testWidgets('recap distinguishes unavailable margin from missing records', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(430, 950));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final reports = ConnectedReports(
      ReviewApi(
        'token',
        client: MockClient((request) async {
          final report = fixture();
          final selection = request.url.queryParameters;
          if (selection.containsKey('grade') ||
              selection.containsKey('batchId')) {
            final lot = (report['items'] as List).cast<Json>().first;
            return response({
              ...report,
              'totals': {
                ...report['totals'] as Json,
                'productionMarginRupiah': null,
              },
              'items': [
                {...lot, 'calculation': null, 'filteredSugarKg': '30.5'},
              ],
            });
          }
          return response(report);
        }),
      ),
      scope,
    );
    addTearDown(reports.dispose);
    final analytics = DemoAnalytics();
    addTearDown(analytics.dispose);
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: ReportExportPage(
          kind: PrintableReportKind.production,
          analytics: analytics,
          reports: reports,
          factory: 'Pabrik uji',
          onNavigate: (_) {},
        ),
      ),
    );
    for (final selection in [
      {'grade': 'A'},
      {'batchId': 'batch'},
    ]) {
      await reports.setDimensions(selection);
      await tester.pumpAndSettle();
      expect(
        find.text(
          'Biaya dan margin tidak tersedia untuk filter batch atau grade.',
        ),
        findsOneWidget,
      );
      expect(find.text('Belum tersedia'), findsOneWidget);
      expect(find.text('Tercatat pada 0 dari 1 kloter.'), findsNothing);
    }

    await reports.setDimensions({});
    await tester.pumpAndSettle();
    expect(find.text('-Rp1'), findsOneWidget);
    expect(find.text('Tercatat pada 1 dari 2 kloter.'), findsNWidgets(2));
  });

  testWidgets('kalender langsung dan kedua grafik membagikan periode laporan', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(393, 853));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final today = DateUtils.dateOnly(DateTime.now());
    final receipt = DateTime(today.year, today.month, 15, 12);
    final report = fixture();
    final lot = (report['items'] as List).cast<Json>().first;
    final requests = <Uri>[];
    final api = ReviewApi(
      'token',
      client: MockClient((request) async {
        final uri = request.url;
        if (uri.path == '/auth/me') {
          return response({
            'access': [
              for (final factory in ['A', 'B'])
                {
                  'tenantId': 'tenant',
                  'tenantName': 'SobatNira Uji',
                  'factoryId': factory,
                  'factoryName': 'Pabrik $factory',
                  'role': 'admin',
                },
            ],
          });
        }
        expect(uri.path, startsWith('/tenants/tenant/factories/A/'));
        final synthetic = uri.queryParameters['synthetic'] == 'true';
        if (uri.path.endsWith('/lots')) {
          return response({
            'items': [
              {
                'id': 'one',
                'displayCode': 'PABRIK-A-01',
                'receivedAt': receipt.toIso8601String(),
                'supplierName': 'Pemasok satu',
                'netWeightGrams': '1250000',
                'status': 'open',
                'synthetic': synthetic,
              },
            ],
            'total': 1,
          });
        }
        expect(uri.path, endsWith('/production-report'));
        requests.add(uri);
        final from = uri.queryParameters['from'];
        final before = uri.queryParameters['before'];
        final includesLot =
            (from == null || !receipt.isBefore(DateTime.parse(from))) &&
            (before == null || receipt.isBefore(DateTime.parse(before)));
        return response({
          ...report,
          'synthetic': synthetic,
          'items': [
            if (includesLot) {...lot, 'receivedAt': receipt.toIso8601String()},
          ],
        });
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
    await tester.enterText(
      find.byType(TextFormField).at(0),
      'admin@example.invalid',
    );
    await tester.enterText(
      find.byType(TextFormField).at(1),
      'synthetic-password',
    );
    final signIn = loginSheetButton('Masuk');
    await tester.ensureVisible(signIn);
    await tester.tap(signIn);
    await tester.pumpAndSettle();
    expect(find.text('Pabrik A'), findsOneWidget);
    await tester.tap(find.text('Rekap'));
    await tester.pumpAndSettle();
    final loaded = requests.length;
    final trigger = find.byTooltip('Pilih periode laporan');
    await tester.tap(trigger);
    await tester.pumpAndSettle();
    expect(find.text('Pilih periode'), findsOneWidget);
    final exampleSwitch = find.widgetWithText(
      CheckboxListTile,
      'Tampilkan data contoh',
    );
    expect(
      find.descendant(of: find.byType(BottomSheet), matching: exampleSwitch),
      findsNothing,
    );
    expect(find.text('Periode penerimaan'), findsNothing);
    final first = DateTime(today.year, today.month, 14);
    final last = DateTime(today.year, today.month, 16);
    final apply = find.widgetWithText(FilledButton, 'Terapkan periode');
    await tester.tap(find.bySemanticsLabel(formatDate(first)));
    await tester.pumpAndSettle();
    expect(tester.widget<FilledButton>(apply).onPressed, isNull);
    await tester.tap(find.byTooltip('Tutup pemilihan periode'));
    await tester.pumpAndSettle();
    expect(requests.length, loaded);

    await tester.tap(trigger);
    await tester.pumpAndSettle();
    await tester.tap(find.bySemanticsLabel(formatDate(last)));
    await tester.pumpAndSettle();
    await tester.tap(find.bySemanticsLabel(formatDate(first)));
    await tester.pumpAndSettle();
    await tester.tap(apply);
    await tester.pumpAndSettle();
    final selected = requests.last.queryParameters;
    expect(DateTime.parse(selected['from']!), first.toUtc());
    expect(
      DateTime.parse(selected['before']!),
      DateTime(today.year, today.month, 17).toUtc(),
    );
    expect(selected['synthetic'], isNot('true'));
    await tester.scrollUntilVisible(exampleSwitch, 160);
    await Scrollable.ensureVisible(
      tester.element(exampleSwitch),
      alignment: .5,
    );
    await tester.pumpAndSettle();
    await tester.tap(exampleSwitch);
    await tester.pumpAndSettle();
    expect(requests.last.queryParameters['synthetic'], 'true');
    expect(requests.last.queryParameters['from'], selected['from']);
    await tester.scrollUntilVisible(exampleSwitch, 160);
    await Scrollable.ensureVisible(
      tester.element(exampleSwitch),
      alignment: .5,
    );
    await tester.pumpAndSettle();
    await tester.tap(exampleSwitch);
    await tester.pumpAndSettle();
    expect(requests.last.queryParameters['synthetic'], 'false');
    await tester.tap(find.byTooltip('Kembali').first);
    await tester.pumpAndSettle();
    expect(find.text('-Rp1'), findsOneWidget);

    await tester.tap(find.bySemanticsLabel('Laporan'));
    await tester.pumpAndSettle();
    for (final (tab, plot) in [
      ('Produksi', 'production-chart-plot'),
      ('Margin', 'margin-chart-plot'),
    ]) {
      await tester.tap(find.text(tab).first);
      await tester.pumpAndSettle();
      expect(find.byKey(ValueKey(plot)), findsOneWidget);
      expect(find.text('Filter data laporan'), findsNothing);
      final monday = DateTime(
        today.year,
        today.month,
        today.day - today.weekday + 1,
      );
      for (final (label, start, before) in [
        (
          'Minggu ini',
          monday,
          DateTime(monday.year, monday.month, monday.day + 7),
        ),
        (
          'Bulan ini',
          DateTime(today.year, today.month),
          DateTime(today.year, today.month + 1),
        ),
        ('Rentang tanggal', first, DateTime(today.year, today.month, 17)),
        ('Tahun ini', DateTime(today.year), DateTime(today.year + 1)),
      ]) {
        final calendar = find.byTooltip('Filter tanggal laporan');
        await tester.tap(calendar.hitTestable());
        await tester.pumpAndSettle();
        if (label == 'Rentang tanggal') {
          await tester.tap(find.bySemanticsLabel(formatDate(first)));
          await tester.pumpAndSettle();
          await tester.tap(find.bySemanticsLabel(formatDate(last)));
        } else {
          await tester.tap(find.text(label));
        }
        await tester.pumpAndSettle();
        await tester.tap(find.text('Terapkan periode'));
        await tester.pumpAndSettle();
        final query = requests.last.queryParameters;
        expect(DateTime.parse(query['from']!), start.toUtc());
        expect(DateTime.parse(query['before']!), before.toUtc());
        final includesReceipt =
            !receipt.isBefore(start) && receipt.isBefore(before);
        expect(
          find.byKey(ValueKey(plot)),
          includesReceipt ? findsOneWidget : findsNothing,
        );
      }
    }
  });

  test(
    'one backend snapshot feeds totals, unique recap identities and PDF without floating point money',
    () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      final requests = <Uri>[];
      final reports = ConnectedReports(
        ReviewApi(
          'token',
          client: MockClient((r) async {
            requests.add(r.url);
            return response(fixture());
          }),
        ),
        scope,
      );
      addTearDown(reports.dispose);
      await reports.setFilter(
        KloterDateFilter(
          KloterPeriod.custom,
          DateTimeRange(
            start: DateTime(2026, 11, 19),
            end: DateTime(2026, 11, 19),
          ),
        ),
      );
      expect(
        requests.single.path,
        endsWith('/factories/factory/production/production-report'),
      );
      expect(
        DateTime.parse(requests.single.queryParameters['before']!),
        DateTime(2026, 11, 20).toUtc(),
      );
      expect(requests.single.queryParameters['synthetic'], 'false');
      final profit = reports.printable(PrintableReportKind.profit);
      final recap = reports.printable(PrintableReportKind.production);
      expect(
        reports.amount('productionValueRupiah', money: true),
        'Rp9.007.199.254.740.993',
      );
      expect(profit.totalDisplay, '-Rp1');
      expect(recap.totalDisplay, '30,5 kg');
      expect(recap.recap!.kloter.map((lot) => lot.id), ['one', 'two']);
      expect(recap.recap!.marginTotal, '-Rp1');
      expect(recap.recap!.batchCount, 1);
      expect(
        recap.recap!.kloter.first.batches.single.cells.first,
        'BATCH-REAL',
      );
      expect(
        utf8.decode((await buildReportPdf(recap)).take(4).toList()),
        '%PDF',
      );
      await reports.setSynthetic(true);
      expect(requests.last.queryParameters['synthetic'], 'true');
    },
  );

  test(
    'late responses cannot replace a newer period; failures clear stale totals',
    () async {
      final first = Completer<http.Response>();
      var count = 0;
      final reports = ConnectedReports(
        ReviewApi(
          'token',
          client: MockClient((_) async {
            count++;
            if (count == 1) return first.future;
            if (count == 2) return response({...fixture(), 'items': []});
            return http.Response('{}', 503);
          }),
        ),
        scope,
      );
      addTearDown(reports.dispose);
      final old = reports.refresh();
      await reports.setSynthetic(true);
      first.complete(response(fixture()));
      await old;
      expect(reports.lots, isEmpty);
      await reports.refresh();
      expect(reports.data, isNull);
      expect(reports.amount('productionMarginRupiah', money: true), '—');
      expect(reports.error, isNotNull);
    },
  );

  test(
    'supplier filters preserve the synthetic date used by Hari ini',
    () async {
      final requests = <Uri>[];
      final reports = ConnectedReports(
        ReviewApi(
          'token',
          client: MockClient((request) async {
            requests.add(request.url);
            return response({
              ...fixture(),
              'latestReceivedAt': DateTime(
                2026,
                10,
                request.url.queryParameters.containsKey('supplierId') ? 16 : 20,
                12,
              ).toIso8601String(),
            });
          }),
        ),
        scope,
        synthetic: true,
      );
      addTearDown(reports.dispose);
      await reports.refresh();
      await reports.setDimensions({'supplierId': 'supplier-a'});
      await reports.setFilter(
        KloterDateFilter.preset(KloterPeriod.today, today: reports.filterToday),
      );
      await reports.setDimensions({});
      expect(
        DateTime.parse(requests.last.queryParameters['from']!).toLocal(),
        DateTime(2026, 10, 20),
      );
      expect(
        reports.printable(PrintableReportKind.production).period,
        '20 Oktober 2026 - 20 Oktober 2026',
      );
    },
  );

  testWidgets(
    'connected production, margin, grade and batch show backend values and no demo amounts',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 950));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final reports = ConnectedReports(
        ReviewApi(
          'token',
          client: MockClient((_) async => response(fixture())),
        ),
        scope,
      );
      addTearDown(reports.dispose);
      await reports.refresh();
      final analytics = DemoAnalytics();
      addTearDown(analytics.dispose);
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: Builder(
            builder: (context) => Scaffold(
              body: LaporanPage(
                analytics: analytics,
                reports: reports,
                onOpenDetail: (kind) {
                  final row = analytics.selectedRow;
                  Navigator.of(context).push<void>(
                    MaterialPageRoute(
                      builder: (_) => ReportDetailPage(
                        kind: kind,
                        row: row,
                        onNavigate: (_) {},
                        report: reports.data,
                        officialLot: reports.lots
                            .where((item) => item['lotId'] == row?.id)
                            .firstOrNull,
                      ),
                    ),
                  );
                },
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('30,5 kg'), findsWidgets);
      expect(find.text('Gula final per hari (Kg)'), findsOneWidget);
      await tester.tap(find.text('Margin').first);
      await tester.pumpAndSettle();
      expect(find.text('-Rp1'), findsWidgets);
      expect(
        find.byWidgetPredicate(
          (widget) =>
              widget is NiraValue && widget.value == 'Rp9.007.199.254.740.993',
        ),
        findsOneWidget,
      );
      expect(find.text('Margin per kloter (ribu Rp)'), findsOneWidget);
      await tester.ensureVisible(find.text('Pemasok satu'));
      await tester.tap(find.text('Pemasok satu'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('BATCH-REAL'),
        400,
        scrollable: find
            .byWidgetPredicate(
              (widget) =>
                  widget is Scrollable &&
                  widget.axisDirection == AxisDirection.down,
            )
            .first,
      );
      await Scrollable.ensureVisible(
        tester.element(find.text('BATCH-REAL')),
        alignment: .4,
      );
      await tester.pumpAndSettle();
      expect(find.text('Kontribusi Batch'), findsOneWidget);
      expect(find.text('Rp670.000'), findsNothing);
      expect(find.text('-Rp1'), findsWidgets);
      tester.state<NavigatorState>(find.byType(Navigator).first).pop();
      await tester.pumpAndSettle();
      await tester.tap(find.text('Produksi').first);
      await tester.pumpAndSettle();
      analytics.setVariant(ProductionVariant.grade);
      await tester.pumpAndSettle();
      final grade = find.text('Grade A').last;
      await Scrollable.ensureVisible(tester.element(grade), alignment: .4);
      await tester.pumpAndSettle();
      await tester.tap(grade);
      await tester.pumpAndSettle();
      expect(find.text('Detail Grade'), findsOneWidget);
      expect(
        find.byWidgetPredicate(
          (widget) =>
              widget is NiraValue && widget.value == 'Rp9.007.199.254.740.993',
        ),
        findsOneWidget,
      );
      expect(find.text('Kontribusi per kloter'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'home shortcuts and report tab share official totals after authenticated login',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(393, 853));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final api = ReviewApi(
        'token',
        client: MockClient((request) async {
          if (request.url.path == '/auth/me') {
            return response({
              'reportExportsEnabled': true,
              'access': [
                {
                  'tenantId': 'tenant',
                  'tenantName': 'Tenant',
                  'factoryId': 'factory',
                  'factoryName': 'Pabrik uji',
                  'role': 'admin',
                },
              ],
            });
          }
          if (request.url.path.endsWith('/production-report')) {
            return response(fixture());
          }
          if (request.url.path.endsWith('/lots')) {
            return response({'items': [], 'total': 0});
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
      await tester.enterText(
        find.byType(TextFormField).at(0),
        'admin@example.invalid',
      );
      await tester.enterText(
        find.byType(TextFormField).at(1),
        'synthetic-password',
      );
      await tester.ensureVisible(loginSheetButton('Masuk'));
      await tester.tap(loginSheetButton('Masuk'));
      await tester.pumpAndSettle();
      expect(find.text('-Rp1'), findsWidgets);
      expect(
        find.byWidgetPredicate(
          (widget) => widget is NiraValue && widget.value == '2.500,01',
        ),
        findsOneWidget,
      );
      await tester.tap(find.bySemanticsLabel('Laporan'));
      await tester.pumpAndSettle();
      expect(find.text('Ekspor laporan'), findsNothing);
      await tester.tap(find.bySemanticsLabel('Beranda'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Laba'));
      await tester.tap(find.text('Laba'));
      await tester.pumpAndSettle();
      expect(find.text('Total margin kloter'), findsOneWidget);
      expect(find.text('-Rp1'), findsWidgets);
      await tester.tap(find.byTooltip('Kembali'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Rekap'));
      await tester.tap(find.text('Rekap'));
      await tester.pumpAndSettle();
      expect(find.text('Total gula final'), findsOneWidget);
      expect(find.text('30,5 kg'), findsWidgets);
      expect(find.text('Jumlah kloter'), findsOneWidget);
      expect(find.text('Jumlah batch'), findsOneWidget);
      final export = find.text('Ekspor laporan');
      await tester.scrollUntilVisible(
        export,
        140,
        scrollable: find
            .descendant(
              of: find.byType(ListView),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      expect(export.hitTestable(), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
}
