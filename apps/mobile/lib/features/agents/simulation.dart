import '../pekerjaan/review_api.dart';
import 'agents_look.dart';

/// What-if levers an owner can move, relative to the selected period.
class SimulationLevers {
  const SimulationLevers({
    this.topShareDelta = 0,
    this.canePriceChange = 0,
    this.rendemenDelta = 0,
    this.supplierShift = 0,
  });

  /// Points of sugar that move from the other grades to the top grade.
  final double topShareDelta;

  /// Fractional change of the cane purchase price, e.g. -0.1 for 10 % cheaper.
  final double canePriceChange;

  /// Rendemen points gained or lost across all cane.
  final double rendemenDelta;

  /// Share (0..1) of the weakest supplier's cane bought from the strongest instead.
  final double supplierShift;
}

typedef SimulationResult = ({
  double baseMargin,
  double newMargin,
  double grade,
  double cane,
  double rendemen,
  double supplier,
  ({String label, double rendemen})? weakest,
  ({String label, double rendemen})? strongest,
});

/// Margin effect per 30 days of each lever, from the period's official inputs.
/// shortcut: costs other than cane stay fixed when extra sugar is made; fine for small moves,
/// not for a plan that changes capacity.
SimulationResult simulate(Json input, SimulationLevers levers) {
  double n(String key) => agentNum(input[key]) ?? 0;
  final days = n('periodDays') > 0 ? n('periodDays') : 30;
  final scale = 30 / days;
  final sugar = n('sugarKg'), cane = n('caneKg');
  final price = sugar > 0 ? n('valueRupiah') / sugar : 0.0;
  final grades = (input['grades'] as List? ?? const []).cast<Json>();
  final top = grades.isEmpty ? 0.0 : agentNum(grades.first['pricePerKg']) ?? 0;
  final rest = grades.skip(1);
  final restWeight = rest.fold<double>(
    0,
    (sum, g) => sum + (agentNum(g['weightKg']) ?? 0),
  );
  final restPrice = restWeight > 0
      ? rest.fold<double>(
              0,
              (sum, g) =>
                  sum +
                  (agentNum(g['weightKg']) ?? 0) *
                      (agentNum(g['pricePerKg']) ?? 0),
            ) /
            restWeight
      : top;
  final suppliers = [
    for (final s in (input['suppliers'] as List? ?? const []).cast<Json>())
      (
        label: s['label'] as String,
        rendemen: agentNum(s['rendemen']) ?? 0,
        caneKg: agentNum(s['caneKg']) ?? 0,
      ),
  ]..sort((a, b) => a.rendemen.compareTo(b.rendemen));
  final pair = suppliers.length >= 2 ? (suppliers.first, suppliers.last) : null;
  final grade = sugar * levers.topShareDelta / 100 * (top - restPrice);
  final caneEffect = -n('caneCostRupiah') * levers.canePriceChange;
  final rendemen = cane * levers.rendemenDelta / 100 * price;
  final supplier = pair == null
      ? 0.0
      : levers.supplierShift *
            pair.$1.caneKg *
            (pair.$2.rendemen - pair.$1.rendemen) /
            100 *
            price;
  final base = n('valueRupiah') - n('costRupiah');
  return (
    baseMargin: base * scale,
    newMargin: (base + grade + caneEffect + rendemen + supplier) * scale,
    grade: grade * scale,
    cane: caneEffect * scale,
    rendemen: rendemen * scale,
    supplier: supplier * scale,
    weakest: pair == null
        ? null
        : (label: pair.$1.label, rendemen: pair.$1.rendemen),
    strongest: pair == null
        ? null
        : (label: pair.$2.label, rendemen: pair.$2.rendemen),
  );
}
