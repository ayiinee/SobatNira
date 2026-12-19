import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/beranda/beranda_page.dart';
import 'package:sobatnira/features/kloter/connected_production.dart';
import 'package:sobatnira/features/kloter/kloter_card.dart';
import 'package:sobatnira/sobatnira_ui.dart';
import 'package:sobatnira/features/kloter/demo_production.dart';
import 'package:sobatnira/main.dart';
import 'package:sobatnira/widgets/adaptive_value.dart';
import 'package:sobatnira/features/laporan/demo_analytics.dart';
import 'package:sobatnira/features/kloter/demo_lot_fixture.dart';

void main() {
  testWidgets(
    'panel kloter ditarik tanpa menggeser header dan menampilkan kloter hari ini',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(393, 853));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final demo = DemoProduction();
      expect(
        demo.kloter.where((item) => item.status == KloterStatus.review).length,
        7,
      );
      expect(
        demo.kloter.where((item) => item.status == KloterStatus.done).length,
        9,
      );
      demo.dispose();
      await tester.pumpWidget(const SobatNiraApp(connected: false));
      await tester.pumpAndSettle();
      final analytics = DemoAnalytics();
      addTearDown(analytics.dispose);
      final amount = find.byWidgetPredicate(
        (widget) =>
            widget is NiraValue &&
            widget.value == demoMoney(analytics.marginTotal),
      );
      final eye = find.byTooltip('Sembunyikan keuntungan');
      expect(
        tester.getCenter(eye).dx,
        greaterThan(tester.getRect(amount).right),
      );
      expect(tester.getCenter(eye).dy, closeTo(tester.getCenter(amount).dy, 1));
      await tester.tap(eye);
      await tester.pumpAndSettle();
      expect(find.text('Rp ••••••'), findsOneWidget);
      await tester.tap(find.byTooltip('Tampilkan keuntungan'));
      await tester.pumpAndSettle();
      expect(amount, findsOneWidget);
      final handle = find.byKey(const ValueKey('beranda-kloter-handle'));
      final header = tester.getTopLeft(find.text('Keuntungan'));
      final panel = tester.getRect(find.byType(DraggableScrollableSheet));
      final shortcuts = find
          .ancestor(of: find.text('Laba'), matching: find.byType(Wrap))
          .first;
      final shortcutsTop = tester.getTopLeft(shortcuts).dy;
      final originalHandle = tester.getTopLeft(handle);
      await tester.drag(handle, Offset(0, panel.top - originalHandle.dy - 30));
      await tester.pumpAndSettle();
      expect(tester.getTopLeft(find.text('Keuntungan')), header);
      expect(tester.getTopLeft(handle).dy, closeTo(shortcutsTop - 4, 1));
      // Kloter wait in Tinjau until validated, whatever day they came in.
      expect(find.byType(KloterCard), findsWidgets);
      await tester.tap(find.text('Tuntas'));
      await tester.pumpAndSettle();
      expect(find.text('Belum ada kloter tuntas hari ini.'), findsOneWidget);
      expect(find.byType(KloterCard), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'daily previews cap both statuses at five and open the full list',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 1600));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final today = DateUtils.dateOnly(DateTime.now());
      DemoKloter lot(String code, String status, DateTime date) =>
          connectedLot({
            'id': code,
            'displayCode': code,
            'supplierName': 'Pemasok sintetis',
            'receivedAt': date.toIso8601String(),
            'status': status,
          });
      final lots = [
        lot('Kemarin', 'closed', today.subtract(const Duration(days: 1))),
        for (var i = 1; i <= 6; i++) lot('Tinjau-$i', 'open', today),
        for (var i = 1; i <= 6; i++) lot('Tuntas-$i', 'closed', today),
      ];
      DemoKloter? opened;
      Widget page() => MaterialApp(
        theme: niraTheme(),
        home: Scaffold(
          body: BerandaPage(kloter: lots, onOpenKloter: (lot) => opened = lot),
        ),
      );
      await tester.pumpWidget(page());
      await tester.pumpAndSettle();
      for (final status in ['Tinjau', 'Tuntas']) {
        await tester.tap(find.text(status));
        await tester.pumpAndSettle();
        expect(find.byType(KloterCard), findsNWidgets(5));
        expect(find.text('Kemarin'), findsNothing);
        expect(find.text('$status-6'), findsNothing);
        final more = find.text('Lihat selengkapnya');
        await tester.ensureVisible(more);
        await tester.tap(more);
        await tester.pumpAndSettle();
        final sixth = find.text('$status-6');
        await tester.ensureVisible(sixth);
        await tester.tap(sixth);
        await tester.pumpAndSettle();
        expect(opened?.code, '$status-6');
        expect(find.byType(KloterCard), findsNWidgets(5));
      }
      lots.removeLast();
      await tester.pumpWidget(page());
      await tester.pumpAndSettle();
      expect(find.byType(KloterCard), findsNWidgets(5));
      expect(find.text('Lihat selengkapnya'), findsNothing);
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: Scaffold(
            body: BerandaPage(
              kloter: [
                lot(
                  'Tertunda',
                  'open',
                  today.subtract(const Duration(days: 30)),
                ),
              ],
              onOpenKloter: (_) {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Tinjau'));
      await tester.pumpAndSettle();
      expect(find.text('Tertunda'), findsOneWidget);
    },
  );

  testWidgets('tab Laporan dan header Kloter tidak ikut bergulir', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(393, 853));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(const SobatNiraApp(connected: false));
    await tester.pumpAndSettle();
    for (final (label, key, tabLabel) in [
      ('Laporan', 'laporan-scroll', 'Produksi'),
      ('Kloter', 'kloter-scroll', 'Semua'),
    ]) {
      await tester.tap(find.bySemanticsLabel(label));
      await tester.pumpAndSettle();
      final search = label == 'Kloter'
          ? tester.getTopLeft(find.byType(TextField))
          : null;
      if (label == 'Laporan') expect(find.byType(TextField), findsNothing);
      final tab = tester.getTopLeft(find.text(tabLabel));
      await tester.drag(find.byKey(PageStorageKey(key)), const Offset(0, -420));
      await tester.pumpAndSettle();
      if (search != null) {
        expect(tester.getTopLeft(find.byType(TextField)), search);
      }
      expect(tester.getTopLeft(find.text(tabLabel)), tab);
      expect(tester.takeException(), isNull);
    }
  });
}
