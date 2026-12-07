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

  testWidgets('batch heading aligns and scopes its review badges', (
    tester,
  ) async {
    addTearDown(() => tester.binding.setSurfaceSize(null));
    Future<void> show(KloterBatchHeading heading, double scale) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: Scaffold(
            body: MediaQuery(
              data: MediaQueryData(textScaler: TextScaler.linear(scale)),
              child: Padding(padding: const EdgeInsets.all(24), child: heading),
            ),
          ),
        ),
      );
    }

    await tester.binding.setSurfaceSize(const Size(430, 400));
    await show(const KloterBatchHeading(pendingCount: 1), 1);
    final title = tester.getCenter(find.text('Batch kloter'));
    final badge = tester.getCenter(find.byType(ReviewStatusLabel));
    expect(badge.dx, greaterThan(title.dx));
    expect(badge.dy, closeTo(title.dy, 1));
    expect(find.byIcon(Icons.schedule_rounded), findsOneWidget);

    await tester.binding.setSurfaceSize(const Size(320, 400));
    const cases = [
      (KloterBatchHeading(pendingCount: 12), '12 batch perlu ditinjau'),
      (KloterBatchHeading(pendingCount: 0), 'Semua tervalidasi'),
      (KloterBatchHeading(empty: true), '0 batch'),
      (
        KloterBatchHeading(pendingCount: 2, paginated: true),
        '2 batch perlu ditinjau',
      ),
      (
        KloterBatchHeading(pendingCount: 0, paginated: true),
        'Selesai ditinjau',
      ),
      (KloterBatchHeading(empty: true, paginated: true), '0 batch'),
      (KloterBatchHeading(pendingCount: 0, cancelledCount: 3), '3 dibatalkan'),
    ];
    for (final (heading, label) in cases) {
      await show(heading, 2);
      expect(find.text(label), findsOneWidget);
      expect(
        find.text('Di halaman ini'),
        heading.paginated ? findsOneWidget : findsNothing,
      );
      expect(tester.takeException(), isNull);
    }

    await show(const KloterBatchHeading(), 2);
    expect(find.byType(ReviewStatusLabel), findsNothing);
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
      double contrast(Color first, Color second) {
        final values = [first.computeLuminance(), second.computeLuminance()]
          ..sort();
        return (values.last + .05) / (values.first + .05);
      }

      expect(contrast(surface, foreground), greaterThanOrEqualTo(4.5));
      if (status == KloterStatus.review) {
        expect(surface, const Color(0xFFCFA331));
        final badgeLabel = find.text('Perlu ditinjau');
        final badgeForeground = tester.widget<Text>(badgeLabel).style!.color!;
        final badge = tester.widget<Container>(
          find.ancestor(of: badgeLabel, matching: find.byType(Container)).first,
        );
        expect(
          contrast((badge.decoration as BoxDecoration).color!, badgeForeground),
          greaterThanOrEqualTo(4.5),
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
