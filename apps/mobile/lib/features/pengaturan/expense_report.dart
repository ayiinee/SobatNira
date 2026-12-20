import '../pekerjaan/review_api.dart';

/// Each page already includes the official totals for the entire selection.
class ExpenseReport {
  ExpenseReport(
    this.api,
    this.scope, {
    required this.synthetic,
    this.from,
    this.before,
  });

  final ReviewApi api;
  final FactoryScope scope;
  final bool synthetic;
  final DateTime? from;
  final DateTime? before;
  static const limit = 20;

  Future<Json> page(int offset) async {
    Json data;
    try {
      data = await api.reportDetailPage(
        scope,
        synthetic: synthetic,
        offset: offset,
        limit: limit,
        from: from,
        before: before,
      );
    } on ReviewApiError catch (error) {
      if (offset != 0 || !error.unsupportedQuery) rethrow;
      data = await api.productionReport(
        scope,
        synthetic: synthetic,
        from: from,
        before: before,
      );
    }
    final rows = data['items'];
    final paged = data['view'] == 'page';
    if (rows is! List ||
        !rows.every(
          (item) =>
              item is Json &&
              item['lotId'] is String &&
              item['code'] is String &&
              item['supplier'] is String &&
              (!paged || item['closed'] is bool) &&
              (item['calculation'] == null || item['calculation'] is Json),
        )) {
      throw const FormatException('Rincian kloter tidak tersedia.');
    }
    if (paged) {
      final count = data['totals']?['lotCount'];
      final next = data['nextOffset'];
      if (count is! int ||
          count < 0 ||
          data['offset'] != offset ||
          data['limit'] != limit ||
          rows.length != (count - offset).clamp(0, limit) ||
          next != (offset + limit < count ? offset + limit : null)) {
        throw const FormatException('Halaman biaya tidak lengkap.');
      }
    } else if (offset != 0 ||
        data['view'] != null ||
        data['nextOffset'] != null) {
      throw const FormatException('Halaman biaya tidak tersedia.');
    }
    return data;
  }

  /// Fetch the remaining rows only for an explicit PDF request. Fail closed
  /// if rows move between pages or the official totals change during export.
  Future<List<Json>> exportRows(Json current) async {
    final totals = current['totals'];
    final ids = <String>{};
    final approved = <Json>[];
    var offset = 0;
    while (true) {
      final data = (current['offset'] ?? 0) == offset
          ? current
          : await page(offset);
      for (final key in ['lotCount', 'producedLotCount', 'totalCostRupiah']) {
        if (data['totals']?[key] != totals?[key]) {
          throw const FormatException('Total biaya berubah.');
        }
      }
      for (final row in (data['items'] as List).cast<Json>()) {
        final id = row['lotId'] as String;
        if (!ids.add(id)) throw const FormatException('Kloter ganda.');
        if (row['calculation'] != null) {
          // Batch details are large and the expense PDF only uses costs.
          approved.add({...row}..remove('batches'));
        }
      }
      final next = data['nextOffset'] as int?;
      if (next == null) break;
      offset = next;
    }
    if (current['view'] == 'page' &&
        (ids.length != totals['lotCount'] ||
            approved.length != totals['producedLotCount'])) {
      throw const FormatException('Laporan biaya tidak lengkap.');
    }
    return approved;
  }
}
