import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/kloter/demo_production.dart';
import 'package:sobatnira/features/kloter/kloter_list_page.dart';
import 'package:sobatnira/features/kloter/kloter_review.dart';
import 'package:sobatnira/sobatnira_ui.dart';

void main() {
  testWidgets(
    'a kloter sent with KIRIM waits in Perlu Ditinjau, approved ones in Tuntas',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(430, 900));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final reviews = KloterReviews(
        () async => [
          {
            'code': 'RFN-171126-1A',
            'supplier': 'P.ARIFIN',
            'net_weight_kg': 9100,
            'batches': <Object>[],
            'notes': [
              {'task_id': 't1', 'document_type': 'TRUCK_ARRIVAL_NOTE'},
            ],
          },
        ],
      );
      final opened = <String?>[];
      await tester.pumpWidget(
        MaterialApp(
          theme: niraTheme(),
          home: Scaffold(
            body: KloterListPage(
              kloter: [DemoKloter('SAH-1', 20, KloterStatus.done, 'Sintetis')],
              reviews: reviews,
              onOpenReview: (item) => opened.add(item['code'] as String?),
              onOpenKloter: (_) {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.text('Perlu Ditinjau'));
      await tester.pumpAndSettle();
      expect(find.text('RFN-171126-1A'), findsOneWidget);
      expect(
        find.text('P.ARIFIN · 9.100 kg · Batch belum ada'),
        findsOneWidget,
      );
      await tester.tap(find.text('RFN-171126-1A'));
      expect(opened, ['RFN-171126-1A']);

      await tester.tap(find.text('Tuntas'));
      await tester.pumpAndSettle();
      expect(find.text('RFN-171126-1A'), findsNothing);
    },
  );
}
