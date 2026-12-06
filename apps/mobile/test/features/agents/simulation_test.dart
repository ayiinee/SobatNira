import 'package:flutter_test/flutter_test.dart';
import 'package:sobatnira/features/agents/simulation.dart';

void main() {
  final input = {
    'periodDays': 15,
    'caneKg': 10000,
    'sugarKg': 600,
    'valueRupiah': 11400000,
    'costRupiah': 9000000,
    'caneCostRupiah': 6400000,
    'grades': [
      {'code': 'A', 'weightKg': 300, 'pricePerKg': 20000},
      {'code': 'B', 'weightKg': 200, 'pricePerKg': 17000},
      {'code': 'C', 'weightKg': 100, 'pricePerKg': 14000},
    ],
    'suppliers': [
      {'label': 'Sugeng', 'caneKg': 6000, 'rendemen': 6.5},
      {'label': 'Slamet', 'caneKg': 4000, 'rendemen': 5.25},
    ],
  };

  test('no lever keeps the margin and scales it to 30 days', () {
    final result = simulate(input, const SimulationLevers());
    expect(result.baseMargin, 4800000);
    expect(result.newMargin, 4800000);
    expect(result.weakest?.label, 'Slamet');
    expect(result.strongest?.label, 'Sugeng');
  });

  test('each lever adds its own effect, per 30 days', () {
    // Price per kg sugar = 19.000; rest grades average 16.000.
    final grade = simulate(input, const SimulationLevers(topShareDelta: 10));
    expect(grade.grade, closeTo(600 * .10 * 4000 * 2, 1e-6));
    final cane = simulate(input, const SimulationLevers(canePriceChange: -.1));
    expect(cane.cane, closeTo(640000 * 2, 1e-6));
    final rendemen = simulate(input, const SimulationLevers(rendemenDelta: .5));
    expect(rendemen.rendemen, closeTo(10000 * .005 * 19000 * 2, 1e-6));
    final supplier = simulate(input, const SimulationLevers(supplierShift: .5));
    expect(supplier.supplier, closeTo(.5 * 4000 * .0125 * 19000 * 2, 1e-6));
    final all = simulate(
      input,
      const SimulationLevers(
        topShareDelta: 10,
        canePriceChange: -.1,
        rendemenDelta: .5,
        supplierShift: .5,
      ),
    );
    expect(
      all.newMargin - all.baseMargin,
      closeTo(
        grade.grade + cane.cane + rendemen.rendemen + supplier.supplier,
        1e-6,
      ),
    );
  });

  test('an empty period simulates to zero without dividing by zero', () {
    final result = simulate(const {}, const SimulationLevers(rendemenDelta: 1));
    expect(result.newMargin, 0);
    expect(result.weakest, isNull);
  });
}
