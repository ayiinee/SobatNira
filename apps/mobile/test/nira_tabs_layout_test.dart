import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/sobatnira_ui.dart';

void main() {
  testWidgets('selectable tabs meet normal-text contrast', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          backgroundColor: niraPaper,
          body: NiraTabs(
            labels: const ['Terbuka', 'Tuntas'],
            selected: 0,
            onSelected: (_) {},
          ),
        ),
      ),
    );
    final context = tester.element(find.text('Tuntas'));
    final foreground = DefaultTextStyle.of(context).style.color!;
    expect(
      (niraPaper.computeLuminance() + .05) /
          (foreground.computeLuminance() + .05),
      greaterThanOrEqualTo(4.5),
    );
  });

  testWidgets('badge tinjauan tetap sejajar di tab yang sama besar', (
    tester,
  ) async {
    for (final width in [320.0, 360.0, 393.0]) {
      await tester.binding.setSurfaceSize(Size(width, 800));
      var selected = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StatefulBuilder(
              builder: (context, setState) => NiraTabs(
                labels: const ['Semua', 'Perlu Ditinjau', 'Tuntas'],
                selected: selected,
                badgeIndex: 1,
                badgeCount: 3,
                onSelected: (value) => setState(() => selected = value),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final label = find.text('Perlu Ditinjau');
      final badge = find.text('3');
      final badgeBackground = find.ancestor(
        of: badge,
        matching: find.byWidgetPredicate(
          (widget) =>
              widget is DecoratedBox &&
              widget.decoration is BoxDecoration &&
              (widget.decoration as BoxDecoration).color == niraGold,
        ),
      );
      final badgeSize = tester.getSize(badgeBackground);
      expect(badgeSize.width, badgeSize.height);
      expect(
        (tester.widget<DecoratedBox>(badgeBackground).decoration
                as BoxDecoration)
            .shape,
        BoxShape.circle,
      );
      final tabBar = find.byType(NiraTabs);
      final bounds = tester.getRect(tabBar);
      final tabs = find.descendant(of: tabBar, matching: find.byType(InkWell));
      expect(tabs, findsNWidgets(3));
      final first = tester.getRect(tabs.at(0));
      final middle = tester.getRect(tabs.at(1));
      final last = tester.getRect(tabs.at(2));
      expect(first.width, closeTo(middle.width, .01));
      expect(middle.width, closeTo(last.width, .01));
      expect(first.left, bounds.left);
      expect(last.right, closeTo(bounds.right, .01));
      expect(first.right, closeTo(middle.left, .01));
      expect(middle.right, closeTo(last.left, .01));
      for (final area in [first, middle, last]) {
        expect(area.top, bounds.top);
        expect(area.bottom, bounds.bottom);
        expect(area.height, NiraTabs.minimumHeight);
      }
      await tester.tap(label);
      for (final duration in [160, 200]) {
        await tester.pump(Duration(milliseconds: duration));
        expect(
          tester.getCenter(label).dy,
          closeTo(tester.getCenter(badge).dy, 1),
        );
        expect(
          tester.getRect(label).right,
          lessThan(tester.getRect(badge).left),
        );
        expect(tester.takeException(), isNull);
      }
    }
    await tester.binding.setSurfaceSize(null);
  });

  testWidgets('tab mendukung ukuran intrinsik pada SliverFillRemaining', (
    tester,
  ) async {
    var selected = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => CustomScrollView(
              slivers: [
                SliverFillRemaining(
                  hasScrollBody: false,
                  child: Column(
                    children: [
                      NiraTabs(
                        labels: const ['Tinjau', 'Tuntas'],
                        selected: selected,
                        wideIndicator: true,
                        onSelected: (value) => setState(() => selected = value),
                      ),
                      const Text('Konten Beranda'),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('Tuntas'));
    await tester.pump(const Duration(milliseconds: 160));
    expect(tester.takeException(), isNull);
    await tester.pumpAndSettle();
    expect(selected, 1);
    expect(find.text('Konten Beranda'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
