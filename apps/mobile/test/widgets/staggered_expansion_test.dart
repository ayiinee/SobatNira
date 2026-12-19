import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/widgets/staggered_expansion.dart';

void main() {
  testWidgets('expands gradually and retains rows while closing', (
    tester,
  ) async {
    var expanded = false;
    var reducedMotion = false;
    late StateSetter update;
    await tester.pumpWidget(
      MaterialApp(
        home: StatefulBuilder(
          builder: (context, setState) {
            update = setState;
            return MediaQuery(
              data: MediaQueryData(disableAnimations: reducedMotion),
              child: Scaffold(
                body: Column(
                  children: [
                    NiraStaggeredExpansion(
                      expanded: expanded,
                      children: const [
                        SizedBox(height: 60, child: Text('Kloter pertama')),
                        SizedBox(height: 60, child: Text('Kloter kedua')),
                        SizedBox(height: 60, child: Text('Kloter ketiga')),
                      ],
                    ),
                  ],
                ),
              ),
            );
          },
        ),
      ),
    );
    final group = find.byType(NiraStaggeredExpansion);
    expect(tester.getSize(group).height, 0);
    update(() => expanded = true);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 180));
    final intermediate = tester.getSize(group).height;
    expect(intermediate, greaterThan(0));
    expect(intermediate, lessThan(188));
    await tester.pumpAndSettle();
    expect(tester.getSize(group).height, 188);
    update(() => expanded = false);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('Kloter pertama'), findsOneWidget);
    expect(tester.getSize(group).height, greaterThan(0));
    await tester.pumpAndSettle();
    expect(find.text('Kloter pertama'), findsNothing);
    update(() {
      reducedMotion = true;
      expanded = true;
    });
    await tester.pump();
    expect(tester.getSize(group).height, 188);
    expect(tester.takeException(), isNull);
  });
}
