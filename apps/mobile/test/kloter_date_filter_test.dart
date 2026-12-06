import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/kloter/kloter_date_filter.dart';

void main() {
  test('rentang lintas tahun mencakup kedua hari batas secara utuh', () {
    final filter = KloterDateFilter(
      KloterPeriod.custom,
      DateTimeRange(start: DateTime(2025, 12, 20), end: DateTime(2026, 2, 5)),
    );

    expect(filter.contains(DateTime(2025, 12, 19, 23, 59)), isFalse);
    expect(filter.contains(DateTime(2025, 12, 20)), isTrue);
    expect(filter.contains(DateTime(2026, 1, 1)), isTrue);
    expect(filter.contains(DateTime(2026, 2, 5, 23, 59)), isTrue);
    expect(filter.contains(DateTime(2026, 2, 6)), isFalse);
  });

  testWidgets(
    'panel periode muncul dari bawah, bisa diterapkan dan dibatalkan',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 800));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      KloterFilterResult? result;
      var allowAllDates = true;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () async {
                  result = await showKloterDateFilter(
                    context,
                    allowAllDates
                        ? KloterDateFilter.preset(KloterPeriod.today)
                        : null,
                    today: DateTime(2026, 11, 16),
                    allowAllDates: allowAllDates,
                  );
                },
                child: const Text('Buka filter'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Buka filter'));
      await tester.pumpAndSettle();
      final rect = tester.getRect(find.byType(BottomSheet));
      expect(rect.width, 430);
      expect(rect.center.dx, closeTo(215, 1));
      expect(rect.bottom, closeTo(800, 1));
      expect(
        tester.getCenter(find.byTooltip('Tutup pemilihan periode')).dx,
        lessThan(215),
      );
      expect(find.byTooltip('Bulan sebelumnya'), findsOneWidget);
      await tester.tap(find.text('Bulan ini'));
      await tester.pumpAndSettle();
      expect(result, isNull);
      await tester.tap(find.text('Terapkan periode'));
      await tester.pumpAndSettle();
      expect(result?.selection?.period, KloterPeriod.month);
      expect(tester.takeException(), isNull);

      await tester.tap(find.text('Buka filter'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Tutup pemilihan periode'));
      await tester.pumpAndSettle();
      expect(result, isNull);
      allowAllDates = false;
      await tester.tap(find.text('Buka filter'));
      await tester.pumpAndSettle();
      expect(find.text('Semua tanggal'), findsNothing);
      final apply = find.widgetWithText(FilledButton, 'Terapkan periode');
      expect(tester.widget<FilledButton>(apply).onPressed, isNull);
      await tester.tap(find.text('Hari ini'));
      await tester.pumpAndSettle();
      await tester.tap(apply);
      await tester.pumpAndSettle();
      expect(result?.selection?.period, KloterPeriod.today);

      await tester.tap(find.text('Buka filter'));
      await tester.pumpAndSettle();
      await tester.tap(find.bySemanticsLabel('28 November 2026'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Bulan berikutnya'));
      await tester.pumpAndSettle();
      expect(
        find.text('Mulai 28 November 2026 · Pilih tanggal akhir'),
        findsOneWidget,
      );
      await tester.tap(find.bySemanticsLabel('2 Desember 2026'));
      await tester.pumpAndSettle();
      expect(find.text('28 November 2026 – 2 Desember 2026'), findsOneWidget);
      await tester.tap(apply);
      await tester.pumpAndSettle();
      expect(result?.selection?.range.start, DateTime(2026, 11, 28));
      expect(result?.selection?.range.end, DateTime(2026, 12, 2));
      expect(tester.takeException(), isNull);
    },
  );
}
