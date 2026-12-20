import 'package:flutter/foundation.dart';

import '../pekerjaan/review_api.dart';
import 'connected_production.dart';
import 'demo_production.dart';
import 'kloter_date_filter.dart';

/// One independently filtered view. Counts always describe all matching rows.
class ConnectedLotPager extends ChangeNotifier {
  ConnectedLotPager(
    this.api,
    this.scope, {
    this.synthetic = false,
    this.previewLimit,
    this.status,
    this.date,
  });
  // A preview uses the first cursor to decide whether to offer more rows.
  // Only the full browser needs totals across statuses.
  final int? previewLimit;
  final ReviewApi api;
  final FactoryScope scope;
  bool synthetic;
  String? status;
  String search = '';
  String? selectedId;
  KloterDateFilter? date;
  List<DemoKloter> items = const [];
  List<DemoKloter> suggestions = const [];
  Json? counts;
  String? nextCursor;
  Object? error;
  Object? moreError;
  Object? countsError;
  Object? suggestionsError;
  bool retryingMetadata = false;
  bool loading = false;
  bool loadingMore = false;
  bool initialized = false;
  int _generation = 0;
  int _loadedPages = 1;
  List<DemoKloter>? _legacyRows;
  bool _disposed = false;
  bool get hasMore => nextCursor != null;

  // Offset servers already returned all matching rows. The kloter screen
  // groups them by date independently of the row limit used on Beranda.
  List<DemoKloter> get datePageItems => _legacyRows ?? items;
  bool get hasMoreDateItems => _legacyRows == null && hasMore;

  Future<void> _refreshLegacy(
    Map<String, String> base,
    String? status,
    int generation,
    int pages,
  ) async {
    final query = base['q']?.toLowerCase() ?? '';
    final id = base['lotId'];
    String normalize(String value) =>
        value.toLowerCase().replaceAll(RegExp(r'[\s-]+'), '');
    final term = normalize(query);
    int rank(DemoKloter lot) {
      final keys = [normalize(lot.code), normalize(lot.id!)];
      if (keys.contains(term)) return 0;
      if (keys.any((key) => key.startsWith(term))) return 1;
      return keys.any((key) => key.contains(term)) ? 2 : 3;
    }

    final rows = <String, DemoKloter>{};
    var offset = 0;
    while (true) {
      final page = await api.legacyLotPage(scope, base, offset);
      if (generation != _generation) return;
      final batch = (page['items'] as List).cast<Json>();
      for (final row in batch) {
        final lot = connectedLot(row);
        if (date?.contains(lot.date) == false) continue;
        if (id != null
            ? lot.id == id
            : query.isEmpty ||
                  (term.isNotEmpty && rank(lot) < 3) ||
                  lot.supplier.toLowerCase().contains(query)) {
          rows[lot.id!] = lot;
        }
      }
      offset += batch.length;
      if (batch.isEmpty || offset >= (page['total'] as int)) break;
    }
    final closed = rows.values.where((lot) => lot.status == KloterStatus.done);
    counts = {
      'total': rows.length,
      'open': rows.length - closed.length,
      'closed': closed.length,
    };
    final visible = rows.values
        .where(
          (lot) =>
              status == null ||
              (lot.status == KloterStatus.done ? 'closed' : 'open') == status,
        )
        .toList();
    _legacyRows = List.unmodifiable(visible);
    _showLegacyPages(pages);
    if (term.isNotEmpty && id == null) {
      final matches = visible.where((lot) => rank(lot) < 3).toList()
        ..sort((a, b) {
          final order = rank(a).compareTo(rank(b));
          return order == 0 ? a.code.compareTo(b.code) : order;
        });
      suggestions = List.unmodifiable(matches.take(5));
    }
  }

  void _showLegacyPages(int pages) {
    final rows = _legacyRows!;
    items = List.unmodifiable(rows.take(pages * 30));
    nextCursor = items.length < rows.length ? '${items.length}' : null;
    _loadedPages = pages;
  }

  Future<Json?> _firstCursorPage(Map<String, String> filters) async {
    if (!api.supportsLotCursor) return null;
    try {
      return await api.lotCursor(
        scope,
        filters: filters,
        limit: previewLimit ?? 30,
      );
    } on ReviewApiError catch (failure) {
      if (!failure.unsupportedQuery) rethrow;
      return null;
    }
  }

  Map<String, String> get filters => {
    'synthetic': '$synthetic',
    'searchMode': 'normalized',
    if (search.trim().isNotEmpty && selectedId == null) 'q': search.trim(),
    'lotId': ?selectedId,
    if (date != null) ...{
      'receivedFrom': DateTime(
        date!.range.start.year,
        date!.range.start.month,
        date!.range.start.day,
      ).toUtc().toIso8601String(),
      // Calendar construction preserves the next local midnight across DST.
      'receivedBefore': DateTime(
        date!.range.end.year,
        date!.range.end.month,
        date!.range.end.day + 1,
      ).toUtc().toIso8601String(),
    },
  };

  Future<void> setFilters({
    required String search,
    required String? status,
    required KloterDateFilter? date,
    String? selectedId,
  }) {
    this.search = search;
    this.status = status;
    this.date = date;
    this.selectedId = selectedId;
    return refresh(reset: true);
  }

  Future<void> _metadata(
    int generation,
    Future<Json> request, {
    bool suggest = false,
  }) async {
    try {
      final result = await request;
      if (generation != _generation) return;
      if (suggest) {
        suggestions = List.unmodifiable(
          (result['items'] as List).cast<Json>().map(connectedLot),
        );
        suggestionsError = null;
      } else {
        if (['total', 'open', 'closed'].any((key) => result[key] is! int)) {
          throw const FormatException('Hitungan kloter tidak lengkap.');
        }
        counts = result;
        countsError = null;
      }
    } catch (failure) {
      if (generation != _generation) return;
      if (suggest) {
        suggestionsError = failure;
      } else {
        counts = null;
        countsError = failure;
      }
    }
    notifyListeners();
  }

  Future<void> retryMetadata() async {
    if (_disposed || loading || retryingMetadata) return;
    final generation = _generation;
    retryingMetadata = true;
    notifyListeners();
    await Future.wait([
      if (countsError != null)
        _metadata(generation, api.lotCounts(scope, filters)),
      if (suggestionsError != null)
        _metadata(
          generation,
          api.lotSuggestions(
            scope,
            {...filters, 'status': ?status}..remove('searchMode'),
          ),
          suggest: true,
        ),
    ]);
    if (generation != _generation) return;
    retryingMetadata = false;
    notifyListeners();
  }

  Future<void> refresh({bool reset = false}) async {
    if (_disposed) return;
    final generation = ++_generation;
    final pages = reset ? 1 : _loadedPages;
    final base = filters;
    final pageFilters = {...base, 'status': ?status};
    loading = true;
    initialized = true;
    loadingMore = false;
    error = moreError = countsError = suggestionsError = null;
    retryingMetadata = false;
    if (reset) {
      _loadedPages = 1;
      items = const [];
      _legacyRows = null;
      counts = null;
      nextCursor = null;
    }
    suggestions = const [];
    notifyListeners();
    try {
      final firstRequest = _firstCursorPage(pageFilters);
      final countsRequest = api.supportsLotCursor && previewLimit == null
          ? api.lotCounts(scope, base)
          : null;
      final suggestionsRequest = api.supportsLotCursor && base.containsKey('q')
          ? api.lotSuggestions(scope, {...pageFilters}..remove('searchMode'))
          : null;
      // The cursor can fail or switch to the legacy endpoint before metadata arrives.
      countsRequest?.ignore();
      suggestionsRequest?.ignore();
      final first = await firstRequest;
      if (generation != _generation) return;
      if (first == null) {
        await _refreshLegacy(base, pageFilters['status'], generation, pages);
      } else {
        final rows = <String, DemoKloter>{};
        var page = first;
        var loadedPages = 1;
        for (var index = 0; index < pages; index++) {
          for (final row in (page['items'] as List).cast<Json>()) {
            rows[row['id'] as String] = connectedLot(row);
          }
          final cursor = page['nextCursor'] as String?;
          if (index + 1 >= pages || cursor == null) break;
          page = await api.lotCursor(
            scope,
            filters: pageFilters,
            after: cursor,
          );
          loadedPages++;
          if (generation != _generation) return;
        }
        items = List.unmodifiable(rows.values);
        _loadedPages = loadedPages;
        nextCursor = page['nextCursor'] as String?;
        _legacyRows = null;
        loading = false;
        notifyListeners();
        await Future.wait([
          if (countsRequest != null) _metadata(generation, countsRequest),
          if (suggestionsRequest != null)
            _metadata(generation, suggestionsRequest, suggest: true),
        ]);
        return;
      }
    } catch (failure) {
      if (generation != _generation) return;
      error = failure;
    }
    if (generation != _generation) return;
    loading = false;
    notifyListeners();
  }

  Future<void> loadMore() async {
    if (_disposed ||
        loading ||
        loadingMore ||
        error != null ||
        nextCursor == null) {
      return;
    }
    if (_legacyRows != null) {
      _showLegacyPages(_loadedPages + 1);
      notifyListeners();
      return;
    }
    final generation = _generation;
    final cursor = nextCursor!;
    loadingMore = true;
    moreError = null;
    notifyListeners();
    try {
      final page = await api.lotCursor(
        scope,
        filters: {...filters, 'status': ?status},
        after: cursor,
      );
      if (generation != _generation) return;
      final rows = {for (final item in items) item.id!: item};
      for (final row in (page['items'] as List).cast<Json>()) {
        rows[row['id'] as String] = connectedLot(row);
      }
      final next = page['nextCursor'] as String?;
      if (next == cursor) {
        throw const FormatException('Cursor kloter tidak bergerak.');
      }
      items = List.unmodifiable(rows.values);
      _loadedPages++;
      nextCursor = next;
    } catch (failure) {
      if (generation != _generation) return;
      moreError = failure;
    }
    if (generation != _generation) return;
    loadingMore = false;
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _generation++;
    super.dispose();
  }
}
