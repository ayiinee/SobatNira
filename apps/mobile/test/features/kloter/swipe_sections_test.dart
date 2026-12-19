import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/kloter/demo_production.dart';
import 'package:sobatnira/features/kloter/kloter_detail_widgets.dart';
import 'package:sobatnira/features/kloter/kloter_list_page.dart';
import 'package:sobatnira/features/kloter/kloter_process_page.dart';
import 'package:sobatnira/sobatnira_ui.dart';

void main() {
  testWidgets('swipe changes the lot status filter and stops at the last tab', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(430, 900));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: Scaffold(
          body: KloterListPage(
            kloter: [
              DemoKloter('DITINJAU', 20, KloterStatus.review, 'Sintetis'),
              DemoKloter('SELESAI', 20, KloterStatus.done, 'Sintetis'),
            ],
            onOpenKloter: (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.drag(find.text('DITINJAU'), const Offset(-240, 0));
    await tester.pumpAndSettle();
    expect(tester.widget<NiraTabs>(find.byType(NiraTabs)).selected, 1);
    expect(find.text('SELESAI'), findsNothing);
    await tester.drag(find.text('DITINJAU'), const Offset(-240, 0));
    await tester.pumpAndSettle();
    expect(tester.widget<NiraTabs>(find.byType(NiraTabs)).selected, 2);
    await tester.drag(find.text('SELESAI'), const Offset(-240, 0));
    await tester.pumpAndSettle();
    expect(tester.widget<NiraTabs>(find.byType(NiraTabs)).selected, 2);
    await tester.drag(find.text('SELESAI'), const Offset(240, 0));
    await tester.pumpAndSettle();
    expect(find.text('DITINJAU'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('process tabs support swiping in both directions', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(430, 950));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final demo = DemoProduction();
    addTearDown(demo.dispose);
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: KloterProcessPage(
          demo: demo,
          kloter: demo.kloter.first,
          onNavigate: (_) {},
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.drag(find.text('Ringkasan proses'), const Offset(-240, 0));
    await tester.pumpAndSettle();
    expect(tester.widget<NiraTabs>(find.byType(NiraTabs)).selected, 1);
    expect(find.text('Nira batch tercatat'), findsOneWidget);
    expect(find.text('Tebu bersih'), findsNothing);
    await tester.drag(find.text('Ringkasan proses'), const Offset(240, 0));
    await tester.pumpAndSettle();
    expect(tester.widget<NiraTabs>(find.byType(NiraTabs)).selected, 0);
    expect(find.text('Tebu bersih'), findsOneWidget);
    expect(find.text('Nira batch tercatat'), findsNothing);
    final tabBounds = tester.getRect(find.byType(NiraTabs));
    expect(tabBounds.top, tester.getBottomLeft(find.byType(KloterHeading)).dy);
    await tester.tapAt(Offset(tabBounds.right - 2, tabBounds.center.dy));
    await tester.pumpAndSettle();
    expect(tester.widget<NiraTabs>(find.byType(NiraTabs)).selected, 1);
    await tester.tapAt(Offset(tabBounds.left + 2, tabBounds.center.dy));
    await tester.pumpAndSettle();
    expect(tester.widget<NiraTabs>(find.byType(NiraTabs)).selected, 0);
    expect(tester.takeException(), isNull);
  });
}
