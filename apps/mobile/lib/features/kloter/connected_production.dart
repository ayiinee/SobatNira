import 'dart:async';

import 'package:flutter/foundation.dart';

import '../pekerjaan/review_api.dart';
import 'demo_production.dart';
import 'connected_lot_pager.dart';
import 'kloter_review_notes.dart';
import 'kloter_date_filter.dart';
import '../laporan/connected_reports.dart';

class ConnectedProduction extends ChangeNotifier {
  ConnectedProduction(
    this.api,
    this.scope, {
    bool synthetic = false,
    this.onSyntheticChanged,
  }) : reports = ConnectedReports(api, scope, synthetic: synthetic),
       reviewNotes = KloterReviewNotes(api, scope),
       home = ConnectedLotPager(
         api,
         scope,
         synthetic: synthetic,
         previewLimit: homePreviewLimit,
         status: 'open',
         date: KloterDateFilter.preset(
           KloterPeriod.today,
           today: DateTime.now(),
         ),
       ),
       browser = ConnectedLotPager(api, scope, synthetic: synthetic),
       _synthetic = synthetic {
    reports.addListener(_sourceChanged);
    reports.summary.addListener(notifyListeners);
    home.addListener(notifyListeners);
    browser.addListener(notifyListeners);
    reviewNotes.addListener(notifyListeners);
  }
  static const homePreviewLimit = 5;
  final ReviewApi api;
  final FactoryScope scope;
  final ConnectedReports reports;
  final ConnectedLotPager home;
  final ConnectedLotPager browser;
  final KloterReviewNotes reviewNotes;
  final ValueChanged<bool>? onSyntheticChanged;
  bool _synthetic;
  bool _disposed = false;
  bool _browserStale = false;
  late final source = ValueNotifier<bool>(_synthetic);
  List<DemoKloter> get lots => home.items;
  bool get loading => home.loading;
  Object? get error => home.error;

  void _sourceChanged() {
    if (_synthetic == reports.synthetic) return;
    _synthetic = reports.synthetic;
    source.value = _synthetic;
    _browserStale = false;
    onSyntheticChanged?.call(_synthetic);
    home.synthetic = browser.synthetic = _synthetic;
    browser.search = '';
    browser.selectedId = null;
    browser.date = null;
    browser.status = null;
    unawaited(home.refresh(reset: true));
    // An unopened browser has no rows to clear. Its first visit uses the new source.
    if (browser.initialized) unawaited(browser.refresh(reset: true));
  }

  // Invalidate hidden detail immediately. Only rebuild it when the user
  // returns; the home summary and the five-row preview stay up to date.
  Future<void> afterChange({
    required bool browserVisible,
    required bool reportVisible,
    bool includeReviews = false,
  }) async {
    if (_disposed) return;
    _browserStale = browser.initialized && !browserVisible;
    await Future.wait([
      if (reportVisible) reports.refresh() else reports.refreshHome(),
      home.refresh(reset: true),
      if (browserVisible && browser.initialized) browser.refresh(),
      if (includeReviews && reviewNotes.initialized && !_synthetic)
        reviewNotes.refreshAfterWrite(),
    ]);
  }

  Future<void> visitBrowser() async {
    if (_disposed || !_browserStale) return;
    _browserStale = false;
    await browser.refresh(reset: true);
  }

  Future<void> refresh() => _disposed
      ? Future.value()
      : Future.wait([
          if (reports.detailsRequested && reports.error == null)
            reports.refresh()
          else
            reports.refreshHome(),
          home.refresh(),
          if (browser.initialized) browser.refresh(),
          if (reviewNotes.initialized && !_synthetic) reviewNotes.refresh(),
        ]);

  @override
  void dispose() {
    _disposed = true;
    reports.removeListener(_sourceChanged);
    source.dispose();
    reports.summary.removeListener(notifyListeners);
    home.removeListener(notifyListeners);
    browser.removeListener(notifyListeners);
    reviewNotes.removeListener(notifyListeners);
    home.dispose();
    browser.dispose();
    reviewNotes.dispose();
    reports.dispose();
    super.dispose();
  }
}

DemoKloter connectedLot(Json row) {
  final suppliedCode = row['displayCode'] as String?;
  final id = row['id'] as String;
  final received = DateTime.parse(row['receivedAt'] as String).toLocal();
  final date = DateTime(received.year, received.month, received.day);
  final code = (suppliedCode?.isNotEmpty ?? false) ? suppliedCode! : id;
  final intake = row['intake'] as Json?;
  final milling = row['milling'] as Json?;
  DemoReview review(Json? approved, List<DemoField> fields) {
    final document = approved?['document'] as Json?;
    final revision = document?['revisionNumber'] ?? document?['revisionId'];
    final documentId = document?['documentId'];
    return DemoReview([
      DemoField('Status', approved == null ? 'Belum disahkan' : 'Disahkan'),
      ...fields,
      if (documentId != null) DemoField('ID nota', '$documentId'),
      if (revision != null) DemoField('Revisi tercatat', '$revision'),
    ], verified: approved != null);
  }

  return DemoKloter.connected(
    record: row,
    code: code,
    date: date,
    intake: review(intake, [
      DemoField('Tanggal masuk', formatDate(date)),
      DemoField('Pengirim', row['supplierName'] as String),
      if (row['caneTypeCode'] case final String type)
        DemoField('Jenis tebu', type),
    ]),
    milling: review(milling, [DemoField('Kloter sumber', code)]),
  );
}
