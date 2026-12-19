import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/kloter/kloter_date_filter.dart';
import 'package:sobatnira/features/laporan/report_week_picker.dart';
import 'package:sobatnira/sobatnira_ui.dart';

void main() {
  test('weeks stay Monday to Sunday across year and leap-day boundaries', () {
    final year = reportWeek(DateTime(2027, 1, 1));
    expect(year.start, DateTime(2026, 12, 28));
    expect(year.end, DateTime(2027, 1, 3));
    final next = shiftReportWeek(year, 1);
    expect(next.start, DateTime(2027, 1, 4));
    expect(shiftReportWeek(next, -1), year);
    final leap = reportWeek(DateTime(2028, 2, 29));
    expect(leap.start.weekday, DateTime.monday);
    expect(leap.end, DateTime(2028, 3, 5));
  });

  testWidgets(
    'calendar selects a whole week and changes month from its title',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(800, 700));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      DateTimeRange? applied;
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                child: const Text('Kalender'),
                onPressed: () async {
                  applied = await showReportWeekPicker(
                    context,
                    reportWeek(DateTime(2025, 7, 14)),
                  );
                },
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Kalender'));
      await tester.pumpAndSettle();
      final monday = find.text('Sen');
      final startDate = find.text('Tanggal awal');
      expect(
        tester.getTopLeft(startDate).dx,
        greaterThan(tester.getTopLeft(monday).dx),
      );
      expect(find.text('Hari ini'), findsNothing);
      expect(find.text('Bulan ini'), findsNothing);
      expect(find.text('AI notes'), findsNothing);
      expect(find.text('Pilih minggu'), findsNothing);
      final previousWeek = find.byTooltip('Minggu sebelumnya');
      final nextWeek = find.byTooltip('Minggu berikutnya');
      await tester.tap(previousWeek);
      await tester.pumpAndSettle();
      expect(find.text('7 Juli 2025'), findsOneWidget);
      expect(find.text('13 Juli 2025'), findsOneWidget);
      await tester.tap(nextWeek);
      await tester.pumpAndSettle();
      expect(find.text('14 Juli 2025'), findsOneWidget);
      await tester.tap(find.bySemanticsLabel('16 Juli 2025'));
      await tester.pumpAndSettle();
      expect(applied, isNull);
      await tester.tap(find.text('Juli 2025'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Bulan berikutnya'));
      await tester.pumpAndSettle();
      await tester.tap(find.bySemanticsLabel('21 Agustus 2025'));
      await tester.pumpAndSettle();
      await tester.binding.setSurfaceSize(const Size(360, 700));
      await tester.pumpAndSettle();
      expect(
        tester.getTopLeft(startDate).dy,
        greaterThan(tester.getBottomLeft(monday).dy),
      );
      expect(find.text('18 Agustus 2025'), findsOneWidget);
      expect(find.text('24 Agustus 2025'), findsOneWidget);
      final calendar = find.byType(KloterRangeCalendar);
      await tester.drag(calendar, const Offset(-120, 0));
      await tester.pumpAndSettle();
      expect(find.text('25 Agustus 2025'), findsOneWidget);
      expect(find.text('31 Agustus 2025'), findsOneWidget);
      await tester.drag(calendar, const Offset(-120, 0));
      await tester.pumpAndSettle();
      expect(find.text('September 2025'), findsOneWidget);
      expect(find.text('1 September 2025'), findsOneWidget);
      await tester.drag(calendar, const Offset(120, 0));
      await tester.pumpAndSettle();
      expect(find.text('25 Agustus 2025'), findsOneWidget);
      expect(applied, isNull);
      final cancel = tester.getRect(
        find.widgetWithText(OutlinedButton, 'Batal'),
      );
      final accept = find.widgetWithText(FilledButton, 'Terima');
      final acceptRect = tester.getRect(accept);
      expect(cancel.size, acceptRect.size);
      expect(cancel.right, lessThan(acceptRect.left));
      await tester.tap(accept);
      await tester.pumpAndSettle();
      expect(applied!.start, DateTime(2025, 8, 25));
      expect(applied!.end, DateTime(2025, 8, 31));
    },
  );
}
