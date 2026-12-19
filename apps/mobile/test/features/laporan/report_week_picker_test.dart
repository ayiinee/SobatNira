import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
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

  testWidgets('calendar selects a whole week and supports seven-day swipes', (
    tester,
  ) async {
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
    expect(find.text('Hari ini'), findsNothing);
    expect(find.text('Bulan ini'), findsNothing);
    expect(find.text('AI notes'), findsNothing);
    await tester.tap(find.bySemanticsLabel('16 Juli 2025'));
    await tester.pumpAndSettle();
    expect(applied, isNull);
    await tester.drag(find.byType(ReportWeekNavigator), const Offset(-200, 0));
    await tester.pumpAndSettle();
    expect(find.text('21–27 Juli 2025'), findsOneWidget);
    await tester.tap(find.text('Terapkan minggu'));
    await tester.pumpAndSettle();
    expect(applied!.start, DateTime(2025, 7, 21));
    expect(applied!.end, DateTime(2025, 7, 27));
  });
}
