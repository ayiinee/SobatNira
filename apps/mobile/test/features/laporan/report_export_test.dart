import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pdf/pdf.dart';
import 'package:printing/printing.dart';
import 'package:printing/src/interface.dart';
import 'package:printing/src/method_channel.dart';
import 'package:sobatnira/features/kloter/kloter_date_filter.dart';
import 'package:sobatnira/features/kloter/connected_production.dart';
import 'package:sobatnira/features/laporan/demo_analytics.dart';
import 'package:sobatnira/features/laporan/printable_report.dart';
import 'package:sobatnira/features/laporan/production_recap.dart';
import 'package:sobatnira/features/laporan/report_export_page.dart';
import 'package:sobatnira/features/laporan/report_pdf.dart';
import 'package:sobatnira/features/pekerjaan/review_api.dart';
import 'package:sobatnira/features/pengaturan/connected_expenses_page.dart';
import 'package:sobatnira/main.dart';
import 'package:sobatnira/sobatnira_ui.dart';
import 'package:sobatnira/widgets/adaptive_value.dart';
import 'package:sobatnira/widgets/review_status_label.dart';

class _TestPrinting extends MethodChannelPrinting {
  Completer<void> completed = Completer<void>();
  Uint8List? bytes;
  String? filename;
  bool fail = false;
  bool saved = false;

  @override
  Future<bool> sharePdf(
    Uint8List bytes,
    String filename,
    Rect bounds,
    String? subject,
    String? body,
    List<String>? emails,
  ) async {
    this.bytes = bytes;
    this.filename = filename;
    saved = true;
    completed.complete();
    return true;
  }

  @override
  Future<bool> layoutPdf(
    Printer? printer,
    LayoutCallback onLayout,
    String name,
    PdfPageFormat format,
    bool dynamicLayout,
    bool usePrinterSettings,
    OutputType outputType,
    bool forceCustomPrintPaper,
    bool windowsModernDialog,
  ) async {
    bytes = await onLayout(format);
    filename = name;
    completed.complete();
    if (fail) throw StateError('Printer unavailable');
    return true;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test(
    'export uses existing rows, shares filtering and keeps an immutable snapshot',
    () {
      final analytics = DemoAnalytics();
      addTearDown(analytics.dispose);
      final profit = PrintableReport.fromAnalytics(
        PrintableReportKind.profit,
        analytics,
        factory: 'Pabrik Uji',
      );
      expect(profit.rows.first, same(analytics.marginRows.first));
      expect(profit.totalDisplay, 'Rp6.290.000');
      final production = PrintableReport.fromAnalytics(
        PrintableReportKind.production,
        analytics,
        factory: 'Pabrik Uji',
      );
      expect(production.totalDisplay, '1.078Kg');
      expect(analytics.tab, ReportTab.production);
      analytics.setDateFilter(
        KloterDateFilter(
          KloterPeriod.custom,
          DateTimeRange(
            start: DateTime(2026, 10, 20),
            end: DateTime(2026, 10, 20),
          ),
        ),
      );
      final filtered = PrintableReport.fromAnalytics(
        PrintableReportKind.profit,
        analytics,
        factory: 'Pabrik Uji',
      );
      expect(filtered.rows.length, 3);
      expect(filtered.totalDisplay, 'Rp1.940.000');
      expect(filtered.period, '20 Oktober 2026 - 20 Oktober 2026');
      expect(profit.rows.length, 10);
      expect(() => profit.rows.clear(), throwsUnsupportedError);
      analytics.setDateFilter(KloterDateFilter.preset(KloterPeriod.today));
      final empty = PrintableReport.fromAnalytics(
        PrintableReportKind.profit,
        analytics,
        factory: 'Pabrik Uji',
      );
      expect(empty.rows, isEmpty);
      expect(empty.totalDisplay, 'Rp0');
    },
  );

  test(
    'PDF handles both report types, empty data and a multi-page table',
    () async {
      final analytics = DemoAnalytics();
      addTearDown(analytics.dispose);
      for (final kind in PrintableReportKind.values) {
        final report = PrintableReport.fromAnalytics(
          kind,
          analytics,
          factory: 'Pabrik Uji',
        );
        for (final rows in [
          report.rows,
          <AnalyticsRow>[],
          List.generate(80, (index) {
            final row = report.rows[index % report.rows.length];
            return AnalyticsRow(
              row.supplier,
              'K-$index',
              row.value,
              row.secondary,
              day: row.day,
            );
          }),
        ]) {
          final bytes = await buildReportPdf(
            PrintableReport(
              kind: kind,
              factory: report.factory,
              period: report.period,
              rows: rows,
            ),
          );
          expect(String.fromCharCodes(bytes.take(5)), '%PDF-');
          expect(bytes.length, greaterThan(1000));
        }
      }
    },
  );

  testWidgets(
    'home shortcuts open distinct printable reports and keep their order',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(393, 853));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final original = PrintingPlatform.instance;
      final printing = _TestPrinting();
      PrintingPlatform.instance = printing;
      addTearDown(() => PrintingPlatform.instance = original);
      await tester.pumpWidget(const SobatNiraApp(connected: false));
      await tester.pumpAndSettle();
      final labels = ['Laba', 'Rekap', 'Biaya Ops', 'Bantuan'];
      for (var i = 1; i < labels.length; i++) {
        expect(
          tester.getCenter(find.text(labels[i])).dx,
          greaterThan(tester.getCenter(find.text(labels[i - 1])).dx),
        );
      }
      for (final (label, title, file, row) in [
        ('Laba', 'Laporan laba', 'sobatnira-laba.pdf', 'Sugeng'),
        ('Rekap', 'Rekap produksi', 'sobatnira-rekap.pdf', 'MJT-260926-1A'),
      ]) {
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
        expect(find.text(title), findsOneWidget);
        expect(tester.getCenter(find.text(title)).dx, closeTo(393 / 2, .5));
        expect(find.text('Nama pabrik'), findsOneWidget);
        expect(find.byTooltip('Pilih periode laporan'), findsOneWidget);
        expect(find.text('Periode laporan'), findsNothing);
        await tester.scrollUntilVisible(
          find.text(row),
          120,
          scrollable: _reportScroll(),
        );
        if (label == 'Laba') {
          expect(find.text('ID kloter'), findsNothing);
          expect(find.text('Margin kloter'), findsWidgets);
        } else {
          expect(find.text('Produksi per kloter'), findsOneWidget);
          expect(find.text('Ringkasan produksi'), findsOneWidget);
        }
        expect(find.text(row), findsOneWidget);
        if (label == 'Laba') {
          final next = find.byTooltip('Berikutnya');
          await tester.scrollUntilVisible(
            next,
            120,
            scrollable: _reportScroll(),
          );
          await tester.pumpAndSettle();
          await Scrollable.ensureVisible(tester.element(next), alignment: .5);
          await tester.pumpAndSettle();
          await tester.tap(next);
          await tester.pumpAndSettle();
          expect(find.text('2 dari 2'), findsOneWidget);
          tester.state<ScrollableState>(_reportScroll()).position.jumpTo(0);
          await tester.pumpAndSettle();
          expect(find.text('10 kloter'), findsOneWidget);
        }
        final export = find.text('Ekspor laporan');
        await Scrollable.ensureVisible(tester.element(export));
        await tester.pumpAndSettle();
        await tester.tap(export);
        await tester.pumpAndSettle();
        final closeExport = find.byTooltip('Tutup ekspor');
        final sheetTitle = find.descendant(
          of: find.byType(BottomSheet),
          matching: find.text('Ekspor laporan'),
        );
        expect(
          tester.getCenter(closeExport).dx,
          lessThan(tester.getCenter(sheetTitle).dx),
        );
        expect(find.text('Tutup ekspor'), findsNothing);
        final sheet = find.byType(BottomSheet);
        expect(
          find.descendant(of: sheet, matching: find.text(title)),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: sheet,
            matching: find.byIcon(Icons.calendar_month_outlined),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(of: sheet, matching: find.text('Periode laporan')),
          findsNothing,
        );
        final saveButton = find.ancestor(
          of: find.text('Simpan PDF'),
          matching: find.byWidgetPredicate(
            (widget) => widget is OutlinedButton,
          ),
        );
        expect(saveButton, findsOneWidget);
        final printButton = find.widgetWithText(FilledButton, 'Cetak laporan');
        final saveRect = tester.getRect(saveButton);
        final printRect = tester.getRect(printButton);
        expect(saveRect.overlaps(printRect), isFalse);
        expect(
          saveRect.left > printRect.right || saveRect.top > printRect.bottom,
          isTrue,
        );
        printing.completed = Completer<void>();
        await tester.tap(find.text('Cetak laporan'));
        await tester.runAsync(
          () => printing.completed.future.timeout(const Duration(seconds: 20)),
        );
        await tester.pumpAndSettle();
        expect(printing.filename, file);
        expect(String.fromCharCodes(printing.bytes!.take(5)), '%PDF-');
        printing.completed = Completer<void>();
        printing.saved = false;
        await tester.tap(find.text('Simpan PDF'));
        await tester.runAsync(
          () => printing.completed.future.timeout(const Duration(seconds: 20)),
        );
        await tester.pumpAndSettle();
        expect(printing.saved, isTrue);
        expect(printing.filename, file);
        expect(String.fromCharCodes(printing.bytes!.take(5)), '%PDF-');
        await tester.tap(closeExport);
        await tester.pumpAndSettle();
        await tester.tap(find.byTooltip('Kembali'));
        await tester.pumpAndSettle();
      }
      await tester.tap(find.text('Biaya Ops'));
      await tester.pumpAndSettle();
      expect(find.text('Simpan perubahan'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('profit report keeps its fields reachable at 200% text', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 610));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final analytics = DemoAnalytics();
    addTearDown(analytics.dispose);
    const factory = 'Pabrik Gula Merah Tebu SobatNira';
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: MediaQuery(
          data: const MediaQueryData(
            size: Size(320, 610),
            textScaler: TextScaler.linear(2),
          ),
          child: ReportExportPage(
            kind: PrintableReportKind.profit,
            analytics: analytics,
            factory: factory,
            onNavigate: (_) {},
            report: PrintableReport(
              kind: PrintableReportKind.profit,
              factory: factory,
              period: '16 November 2026 - 30 November 2026',
              rows: const [
                AnalyticsRow(
                  'Pemasok uji',
                  'KLOTER-UJI-1',
                  '-Rp1.250.000.000.000',
                  '',
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Laporan laba').hitTestable(), findsOneWidget);
    final calendar = find.byTooltip('Pilih periode laporan');
    await tester.scrollUntilVisible(calendar, 100, scrollable: _reportScroll());
    await Scrollable.ensureVisible(tester.element(calendar), alignment: .5);
    await tester.pumpAndSettle();
    expect(
      tester
          .getRect(find.byType(ListView))
          .contains(tester.getCenter(calendar)),
      isTrue,
    );
    await tester.tap(calendar);
    await tester.pumpAndSettle();
    expect(find.text('Pilih periode'), findsOneWidget);
    expect(find.text('Terapkan periode').hitTestable(), findsOneWidget);
    await tester.tap(find.byTooltip('Tutup pemilihan periode'));
    await tester.pumpAndSettle();
    expect(find.text('ID kloter'), findsNothing);
    for (final label in [
      'KLOTER-UJI-1',
      'Tanggal penerimaan',
      'Margin kloter',
      '-Rp1.250.000.000.000',
    ]) {
      final field = find.text(label);
      await tester.scrollUntilVisible(field, 100, scrollable: _reportScroll());
      await Scrollable.ensureVisible(tester.element(field), alignment: .5);
      await tester.pumpAndSettle();
      expect(field.hitTestable(), findsOneWidget);
    }
    await tester.tap(find.text('-Rp1.250.000.000.000'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsOneWidget);
    expect(
      find.widgetWithText(SelectableText, '-Rp1.250.000.000.000'),
      findsOneWidget,
    );
    await tester.tap(find.text('Tutup'));
    await tester.pumpAndSettle();
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    tester.state<ScrollableState>(_reportScroll()).position.jumpTo(0);
    await tester.pumpAndSettle();
    final export = find.text('Ekspor laporan');
    await tester.scrollUntilVisible(export, 100, scrollable: _reportScroll());
    await Scrollable.ensureVisible(tester.element(export), alignment: .5);
    await tester.pumpAndSettle();
    await tester.tap(export);
    await tester.pumpAndSettle();
    final period = find.descendant(
      of: find.byType(BottomSheet),
      matching: find.text('16 November 2026 - 30 November 2026'),
    );
    expect(period.hitTestable(), findsOneWidget);
    final periodContext = tester.element(period);
    expect(MediaQuery.textScalerOf(periodContext).scale(16), 32);
    final savePdf = find.text('Simpan PDF');
    await Scrollable.ensureVisible(tester.element(savePdf));
    await tester.pumpAndSettle();
    expect(savePdf.hitTestable(), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('production recap can open batch details at 200% text', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    await tester.binding.setSurfaceSize(const Size(320, 610));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final analytics = DemoAnalytics();
    addTearDown(analytics.dispose);
    const factory = 'Pabrik Gula Merah Tebu SobatNira';
    final recap = ProductionRecap([
      RecapKloter(
        code: 'KLOTER-UJI-1',
        supplier: 'Pemasok Uji',
        date: DateTime(2026, 11, 16),
        sugar: '25 kg',
        rendemen: '2%',
        cane: '1.250 kg',
        caneType: 'BL',
        vehicle: null,
        margin: 'Rp375.000',
        batches: const [
          RecapBatch(
            code: 'SMOKE-UJI',
            number: 1,
            shift: null,
            brix: '12,5 °Bx',
            juice: '40 L',
            lime: null,
            physical: '25 kg',
            grade: 'A · 25Kg',
            time: '16 November 2026',
            verified: true,
          ),
        ],
      ),
    ]);
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: MediaQuery(
          data: const MediaQueryData(
            size: Size(320, 610),
            textScaler: TextScaler.linear(2),
          ),
          child: ReportExportPage(
            kind: PrintableReportKind.production,
            analytics: analytics,
            factory: factory,
            onNavigate: (_) {},
            report: PrintableReport(
              kind: PrintableReportKind.production,
              factory: factory,
              period: 'Semua tanggal',
              rows: const [],
              recap: recap,
              totalDisplayOverride: '12.345.678.901.234Kg',
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    const fullTotal = '12.345.678.901.234 kg';
    tester.semantics.tap(
      find.semantics.byLabel('Total gula final: $fullTotal'),
    );
    await tester.pumpAndSettle();
    expect(find.widgetWithText(SelectableText, fullTotal), findsOneWidget);
    await tester.tap(find.text('Tutup'));
    await tester.pumpAndSettle();
    semantics.dispose();
    final open = find.byWidgetPredicate(
      (widget) =>
          widget is Semantics &&
          widget.properties.label == 'Lihat rincian kloter KLOTER-UJI-1',
    );
    await tester.scrollUntilVisible(open, 150, scrollable: _reportScroll());
    await Scrollable.ensureVisible(tester.element(open), alignment: .5);
    await tester.pumpAndSettle();
    expect(find.text('SMOKE-UJI'), findsNothing);
    await tester.tap(open);
    await tester.pumpAndSettle();
    for (final label in ['SMOKE-UJI', 'Tervalidasi', 'A · 25\u00a0kg']) {
      final field = find.text(label);
      await tester.scrollUntilVisible(field, 120, scrollable: _reportScroll());
      await Scrollable.ensureVisible(tester.element(field), alignment: .5);
      await tester.pumpAndSettle();
      expect(field.hitTestable(), findsOneWidget);
    }
    expect(
      find.widgetWithText(ReviewStatusLabel, 'Tervalidasi'),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('expense export uses the selected report period', (tester) async {
    await tester.binding.setSurfaceSize(const Size(393, 853));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final originalPrinting = PrintingPlatform.instance;
    final printing = _TestPrinting();
    PrintingPlatform.instance = printing;
    addTearDown(() => PrintingPlatform.instance = originalPrinting);

    final today = DateUtils.dateOnly(DateTime.now());
    final queries = <Map<String, String>>[];
    final api = ReviewApi(
      'fixture',
      client: MockClient((request) async {
        if (!request.url.path.endsWith('/production-report')) {
          return http.Response('{}', 404);
        }
        final query = request.url.queryParameters;
        queries.add(query);
        final filtered = query.containsKey('from');
        return http.Response(
          jsonEncode({
            'totals': {'totalCostRupiah': filtered ? '200000' : '350000'},
            'items': [
              {
                'lotId': 'lot-a',
                'code': filtered ? 'KLOTER-PERIODE' : 'KLOTER-SEMUA',
                'supplier': 'Pemasok Uji',
                'receivedAt': today.toUtc().toIso8601String(),
                'calculation': {
                  'totalCostRupiah': filtered ? '200000' : '350000',
                  'costs': {'operationalRupiah': '125000'},
                },
              },
            ],
          }),
          200,
        );
      }),
    );
    final production = ConnectedProduction(
      api,
      FactoryScope.fromJson({
        'tenantId': 'tenant',
        'tenantName': 'Tenant Uji',
        'factoryId': 'factory',
        'factoryName': 'Pabrik Uji',
        'role': 'owner',
      }),
    );
    addTearDown(api.close);
    addTearDown(production.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: ConnectedExpensesPage(production: production, onNavigate: (_) {}),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Rp350.000'), findsOneWidget);

    await tester.tap(find.byTooltip('Pilih periode laporan'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Hari ini'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Terapkan periode'));
    await tester.pumpAndSettle();
    expect(queries, hasLength(2));
    expect(queries.last['from'], today.toUtc().toIso8601String());
    expect(
      queries.last['before'],
      DateTime(
        today.year,
        today.month,
        today.day + 1,
      ).toUtc().toIso8601String(),
    );
    expect(find.text('KLOTER-SEMUA'), findsNothing);
    expect(find.text('KLOTER-PERIODE'), findsOneWidget);
    expect(find.text('Rp200.000'), findsOneWidget);

    await tester.tap(find.text('Ekspor laporan'));
    await tester.pumpAndSettle();
    expect(find.text('Laporan biaya operasional'), findsOneWidget);
    await tester.tap(find.text('Simpan PDF'));
    await tester.runAsync(
      () => printing.completed.future.timeout(const Duration(seconds: 20)),
    );
    await tester.pumpAndSettle();
    expect(printing.filename, 'sobatnira-biaya-operasional.pdf');
    expect(String.fromCharCodes(printing.bytes!.take(5)), '%PDF-');
    expect(queries, hasLength(2));
  });

  testWidgets('empty period disables export and printer errors allow retry', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(360, 800));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final original = PrintingPlatform.instance;
    final printing = _TestPrinting()..fail = true;
    PrintingPlatform.instance = printing;
    addTearDown(() => PrintingPlatform.instance = original);
    await tester.pumpWidget(const SobatNiraApp(connected: false));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Laba'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Ekspor laporan'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cetak laporan'));
    await tester.runAsync(
      () => printing.completed.future.timeout(const Duration(seconds: 20)),
    );
    await tester.pumpAndSettle();
    expect(
      find.text('Laporan belum berhasil dibuka. Coba lagi.'),
      findsOneWidget,
    );
    expect(
      tester
          .widget<FilledButton>(
            find.widgetWithText(FilledButton, 'Cetak laporan'),
          )
          .onPressed,
      isNotNull,
    );
    await tester.tap(find.byTooltip('Tutup ekspor'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Pilih periode laporan'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Hari ini'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Tutup pemilihan periode'));
    await tester.pumpAndSettle();
    expect(
      find.byWidgetPredicate(
        (widget) => widget is NiraValue && widget.value == 'Rp6.290.000',
      ),
      findsOneWidget,
    );

    await tester.tap(find.byTooltip('Pilih periode laporan'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Hari ini'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Terapkan periode'));
    await tester.pumpAndSettle();
    expect(find.text('Rp0'), findsOneWidget);
    expect(find.text('0 kloter'), findsOneWidget);
    expect(
      find.text('Belum ada kloter dengan perhitungan margin pada periode ini.'),
      findsOneWidget,
    );
    final export = find.ancestor(
      of: find.text('Ekspor laporan'),
      matching: find.byWidgetPredicate((widget) => widget is OutlinedButton),
    );
    expect(tester.widget<OutlinedButton>(export).onPressed, isNull);
    expect(tester.takeException(), isNull);
  });
}

Finder _reportScroll() => find
    .byWidgetPredicate(
      (widget) =>
          widget is Scrollable && widget.axisDirection == AxisDirection.down,
    )
    .first;
