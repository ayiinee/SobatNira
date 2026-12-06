import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/kloter/demo_production.dart';
import 'package:sobatnira/features/kloter/kloter_date_filter.dart';
import 'package:sobatnira/features/laporan/demo_analytics.dart';
import 'package:sobatnira/features/laporan/printable_report.dart';
import 'package:sobatnira/features/laporan/production_recap.dart';
import 'package:sobatnira/features/laporan/report_export_page.dart';
import 'package:sobatnira/sobatnira_ui.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    final inter = FontLoader('Inter');
    for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
      inter.addFont(
        rootBundle.load('assets/sobatnira/fonts/Inter-$weight.ttf'),
      );
    }
    await inter.load();
  });

  testWidgets('recap shows coverage next to the corresponding totals', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(360, 800));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final production = DemoProduction();
    final analytics = DemoAnalytics();
    addTearDown(production.dispose);
    addTearDown(analytics.dispose);
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: ReportExportPage(
          kind: PrintableReportKind.production,
          analytics: analytics,
          production: production,
          factory: 'Pabrik Demo',
          onNavigate: (_) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    void expectCoverageBelow(String total, String coverage, String nextLabel) {
      final caption = tester.getRect(find.text(coverage));
      final value = tester.getRect(find.text(total));
      expect(caption.left, value.left);
      expect(caption.top, greaterThanOrEqualTo(value.bottom));
      expect(
        caption.bottom,
        lessThanOrEqualTo(tester.getTopLeft(find.text(nextLabel)).dy),
      );
    }

    expectCoverageBelow(
      '1.078 kg',
      'Tercatat pada 12 dari 17 kloter.',
      'Nama pabrik',
    );
    expectCoverageBelow(
      'Rp6.290.000',
      'Tercatat pada 10 dari 17 kloter.',
      'Jumlah kloter',
    );

    analytics.setDateFilter(
      KloterDateFilter(
        KloterPeriod.custom,
        DateTimeRange(
          start: DateTime(2026, 10, 16),
          end: DateTime(2026, 10, 20),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expectCoverageBelow(
      'Rp5.510.000',
      'Tercatat pada 9 dari 11 kloter.',
      'Jumlah kloter',
    );
    expect(find.text('Tercatat pada 12 dari 17 kloter.'), findsNothing);
  });

  testWidgets(
    'recap periods stay readable across phone widths and text sizes',
    (tester) async {
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final analytics = DemoAnalytics();
      addTearDown(analytics.dispose);
      for (final width in [320.0, 360.0, 430.0]) {
        await tester.binding.setSurfaceSize(Size(width, 800));
        for (final scale in [1.0, 2.0]) {
          await tester.pumpWidget(
            MaterialApp(
              theme: niraTheme(),
              builder: (context, child) => MediaQuery(
                data: MediaQuery.of(
                  context,
                ).copyWith(textScaler: TextScaler.linear(scale)),
                child: child!,
              ),
              home: ReportExportPage(
                kind: PrintableReportKind.production,
                analytics: analytics,
                factory: 'Pabrik Demo',
                onNavigate: (_) {},
              ),
            ),
          );
          for (final (start, end, label) in [
            (
              DateTime(2026, 10, 16),
              DateTime(2026, 10, 20),
              '16–20 Oktober 2026',
            ),
            (
              DateTime(2026, 12, 29),
              DateTime(2027, 1, 3),
              '29 Desember 2026 – 3 Januari 2027',
            ),
          ]) {
            analytics.setDateFilter(
              KloterDateFilter(
                KloterPeriod.custom,
                DateTimeRange(start: start, end: end),
              ),
            );
            await tester.pumpAndSettle();
            final period = find.text(label);
            expect(
              period,
              findsOneWidget,
              reason: '$width px, text scale $scale',
            );
            await Scrollable.ensureVisible(
              tester.element(period),
              alignment: .5,
            );
            await tester.pumpAndSettle();
            expect(
              period.hitTestable(),
              findsOneWidget,
              reason: '$width px, text scale $scale',
            );
            if (width <= 360 || scale == 2 || start.year != end.year) {
              expect(
                tester.getTopLeft(period).dx,
                tester.getTopLeft(find.text('Pabrik Demo')).dx,
              );
            }
            expect(tester.takeException(), isNull);
          }
        }
      }
    },
  );

  test(
    'recap joins by code, leaves missing data unavailable and freezes batch values',
    () {
      final production = DemoProduction();
      final analytics = DemoAnalytics();
      addTearDown(production.dispose);
      addTearDown(analytics.dispose);
      production.kloter.setAll(0, production.kloter.reversed.toList());
      final report = PrintableReport.fromAnalytics(
        PrintableReportKind.production,
        analytics,
        factory: 'Uji',
        production: production,
      );
      final recap = report.recap!;
      expect(recap.kloter.length, 17);
      expect(recap.sugarCount, 12);
      expect(
        recap.kloter.firstWhere((lot) => lot.code == 'MJT-200926-1A').sugar,
        '-',
      );
      final lot = recap.kloter.first;
      expect(lot.code, 'MJT-260926-1A');
      expect(lot.supplier, 'Sugeng');
      expect(lot.margin, 'Rp570.000');
      expect(lot.sugar, '90Kg');
      expect(lot.rendemen, '6,0%');
      expect(lot.batches.length, 5);
      expect(lot.batches.first.brix, '18,5 °Bx');
      expect(lot.batches.first.juice, '111L');
      expect(lot.batches.first.physical, '20Kg');
      expect(recap.marginCount, 10);
      expect(recap.marginTotal, 'Rp6.290.000');
      final missingMargin = recap.kloter.firstWhere(
        (lot) => lot.code == 'MJT-240926-1A',
      );
      expect(missingMargin.margin, isNull);
      final missingBatch = recap.kloter.firstWhere(
        (lot) => lot.code == 'MJT-230926-2A',
      );
      expect(missingBatch.batches, isEmpty);
      expect(missingBatch.cane, isNull);
      expect(missingBatch.margin, 'Rp350.000');
      final source = production.kloter.firstWhere(
        (item) => item.code == lot.code,
      );
      production.reopenBatch(source.batches.first);
      production.editBatch(
        source.batches.first,
        source.batches.first.review.fields.first,
        '250',
      );
      expect(lot.batches.first.verified, isTrue);
      expect(lot.batches.first.juice, '111L');
      expect(() => lot.batches.clear(), throwsUnsupportedError);
      final refreshed = PrintableReport.fromAnalytics(
        PrintableReportKind.production,
        analytics,
        factory: 'Uji',
        production: production,
      );
      expect(refreshed.recap!.kloter.first.batches.first.juice, '250L');
      expect(refreshed.recap!.kloter.first.batches.first.verified, isFalse);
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
        PrintableReportKind.production,
        analytics,
        factory: 'Uji',
        production: production,
      );
      expect(filtered.recap!.kloter.length, 3);
      expect(filtered.recap!.batchCount, 12);
      expect(filtered.recap!.marginTotal, 'Rp1.940.000');
      expect(filtered.totalDisplay, '288Kg');
      analytics.setDateFilter(
        KloterDateFilter(
          KloterPeriod.custom,
          DateTimeRange(
            start: DateTime(2026, 10, 13),
            end: DateTime(2026, 10, 13),
          ),
        ),
      );
      final notReported = PrintableReport.fromAnalytics(
        PrintableReportKind.production,
        analytics,
        factory: 'Uji',
        production: production,
      );
      expect(notReported.rows, isEmpty);
      expect(notReported.recap!.kloter.single.code, 'MJT-190926-1A');
      expect(notReported.recap!.batchCount, 5);
      expect(notReported.totalDisplay, '-');
      expect(notReported.recap!.marginTotal, '-');
    },
  );

  test('an unavailable margin is not replaced by zero', () {
    final recap = ProductionRecap.fromRows(
      const [AnalyticsRow('Uji', 'K1', '90Kg', '6%')],
      margins: const [AnalyticsRow('Uji', 'K1', '-', '')],
    );
    expect(recap.marginCount, 0);
    expect(recap.marginTotal, '-');
    expect(recap.kloter.single.margin, isNull);
  });

  testWidgets(
    'recap responds to batch edits and preserves expand/collapse state',
    (tester) async {
      final production = DemoProduction();
      final analytics = DemoAnalytics();
      addTearDown(production.dispose);
      addTearDown(analytics.dispose);
      await tester.binding.setSurfaceSize(const Size(393, 1000));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: ReportExportPage(
            kind: PrintableReportKind.production,
            analytics: analytics,
            production: production,
            factory: 'Uji',
            onNavigate: (_) {},
          ),
        ),
      );
      await tester.pumpAndSettle();
      final verticalScroll = find.byWidgetPredicate(
        (widget) =>
            widget is Scrollable && widget.axisDirection == AxisDirection.down,
      );
      Future<void> toggle(String label) async {
        final action = find.byWidgetPredicate(
          (widget) => widget is Semantics && widget.properties.label == label,
        );
        await tester.scrollUntilVisible(
          action,
          180,
          scrollable: verticalScroll,
        );
        await tester.pumpAndSettle();
        await tester.tap(action);
        await tester.pumpAndSettle();
      }

      const openFirst = 'Lihat rincian kloter MJT-260926-1A';
      final batches = find.textContaining('Rincian batch');
      expect(batches, findsNothing);
      await toggle(openFirst);
      expect(batches, findsWidgets);
      expect(find.text('20 kg'), findsWidgets);
      expect(find.text('111 L'), findsOneWidget);
      expect(find.text('A · 17\u00a0kg'), findsWidgets);
      production.reopenBatch(production.kloter.first.batches.first);
      production.editBatch(
        production.kloter.first.batches.first,
        production.kloter.first.batches.first.review.fields.first,
        '250',
      );
      await tester.pumpAndSettle();
      expect(find.text('250 L'), findsOneWidget);
      await toggle('Tutup rincian kloter MJT-260926-1A');
      expect(find.text('250 L'), findsNothing);
      await toggle(openFirst);
      expect(find.text('250 L'), findsOneWidget);
      await toggle('Lihat rincian kloter MJT-260926-2A');
      expect(find.text('250 L'), findsNothing);
      expect(find.textContaining('Rincian batch ('), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
}
