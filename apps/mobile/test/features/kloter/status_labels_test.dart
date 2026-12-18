import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/kloter/demo_production.dart';
import 'package:sobatnira/features/kloter/kloter_card.dart';
import 'package:sobatnira/features/kloter/kloter_detail_page.dart';
import 'package:sobatnira/sobatnira_ui.dart';
import 'package:sobatnira/widgets/review_status_label.dart';

void main() {
  setUpAll(() async {
    final font = FontLoader('Inter');
    for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
      font.addFont(rootBundle.load('assets/sobatnira/fonts/Inter-$weight.ttf'));
    }
    await font.load();
  });

  testWidgets('batch heading shows only its title at enlarged text sizes', (
    tester,
  ) async {
    addTearDown(() => tester.binding.setSurfaceSize(null));
    Future<void> show(double scale) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: Scaffold(
            body: MediaQuery(
              data: MediaQueryData(textScaler: TextScaler.linear(scale)),
              child: const Padding(
                padding: EdgeInsets.all(24),
                child: KloterBatchHeading(),
              ),
            ),
          ),
        ),
      );
    }

    await tester.binding.setSurfaceSize(const Size(430, 400));
    for (final scale in [1.0, 2.0]) {
      await tester.binding.setSurfaceSize(const Size(320, 400));
      await show(scale);
      expect(find.text('Batch kloter'), findsOneWidget);
      expect(find.byType(ReviewStatusLabel), findsNothing);
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('kloter cards expose status and fit enlarged text', (
    tester,
  ) async {
    final demo = DemoProduction();
    addTearDown(demo.dispose);
    await tester.binding.setSurfaceSize(const Size(360, 800));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    for (final status in KloterStatus.values) {
      final lot = demo.kloter.firstWhere((lot) => lot.status == status);
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: Scaffold(
            body: MediaQuery(
              data: const MediaQueryData(textScaler: TextScaler.linear(2)),
              child: KloterCard(kloter: lot, onTap: () {}),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.byWidgetPredicate(
          (widget) =>
              widget is Semantics &&
              (widget.properties.label?.contains(
                    status == KloterStatus.review
                        ? 'Perlu ditinjau'
                        : 'Tervalidasi',
                  ) ??
                  false),
        ),
        findsOneWidget,
      );
      final card = find.byType(KloterCard);
      final surface = tester
          .widget<Material>(
            find.descendant(of: card, matching: find.byType(Material)).first,
          )
          .color!;
      final foreground = tester.widget<Text>(find.text(lot.code)).style!.color!;
      expect(
        foreground,
        status == KloterStatus.review ? Colors.white : niraYellow,
      );
      if (status == KloterStatus.review) {
        expect(surface, const Color(0xFFCFA331));
        final badgeLabel = find.text('Perlu ditinjau');
        expect(tester.widget<Text>(badgeLabel).style!.color, Colors.white);
        expect(find.byIcon(Icons.watch_later_rounded), findsOneWidget);
        final badge = tester.widget<Container>(
          find.ancestor(of: badgeLabel, matching: find.byType(Container)).first,
        );
        expect(
          (badge.decoration as BoxDecoration).color,
          const Color(0xFFB08B2A),
        );
      }
      expect(tester.takeException(), isNull);
      expect(
        find.text(
          status == KloterStatus.review ? 'Perlu ditinjau' : 'Tervalidasi',
        ),
        findsOneWidget,
      );
    }
  });

  testWidgets('batch cards announce the current validation status', (
    tester,
  ) async {
    final demo = DemoProduction();
    final semantics = tester.ensureSemantics();
    addTearDown(demo.dispose);
    final lot = demo.kloter.firstWhere(
      (lot) => lot.status == KloterStatus.review,
    );
    await tester.binding.setSurfaceSize(const Size(393, 1100));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        theme: niraTheme(),
        home: KloterDetailPage(kloter: lot, demo: demo, onNavigate: (_) {}),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.bySemanticsLabel('Buka data tebu dan penggilingan'),
      findsOneWidget,
    );
    final lastBatch = find.text('Batch ${lot.batches.last.number}');
    await tester.scrollUntilVisible(
      lastBatch,
      160,
      scrollable: find.byWidgetPredicate(
        (widget) =>
            widget is Scrollable && widget.axisDirection == AxisDirection.down,
      ),
    );
    await tester.ensureVisible(lastBatch);
    await tester.pumpAndSettle();
    expect(
      find.bySemanticsLabel(RegExp(r'^Batch \d+, Perlu ditinjau')),
      findsOneWidget,
    );
    expect(
      find.bySemanticsLabel(RegExp(r'^Batch \d+, Tervalidasi')),
      findsNWidgets(lot.batches.length - 1),
    );
    demo.verify(lot.batches.last.review);
    await tester.pumpAndSettle();
    expect(
      find.bySemanticsLabel(RegExp(r'^Batch \d+, Perlu ditinjau')),
      findsNothing,
    );
    expect(
      find.bySemanticsLabel(RegExp(r'^Batch \d+, Tervalidasi')),
      findsNWidgets(lot.batches.length),
    );
    demo.reopenBatch(lot.batches.first);
    await tester.pumpAndSettle();
    expect(
      find.bySemanticsLabel(RegExp(r'^Batch \d+, Perlu ditinjau')),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
    semantics.dispose();
  });
}
