import 'package:flutter/material.dart';

import '../../widgets/nira_loading.dart';
import '../../widgets/available_action.dart';
import '../../widgets/report_summary_card.dart';

import '../../sobatnira_ui.dart';
import '../kloter/connected_production.dart';
import '../kloter/connected_lot_pager.dart';
import '../kloter/kloter_date_filter.dart';
import '../kloter/lot_page_footer.dart';
import '../kloter/demo_production.dart';
import '../kloter/official_batch_workflow.dart';
import '../laporan/connected_reports.dart';
import '../laporan/report_export_sheet.dart';
import '../laporan/report_pdf.dart';
import '../pekerjaan/review_api.dart';
import 'cost_correction_inbox.dart';
import 'expense_report.dart';
import 'settings_widgets.dart';

class ConnectedExpensesPage extends StatefulWidget {
  const ConnectedExpensesPage({
    required this.production,
    required this.onNavigate,
    this.fromSettings = false,
    super.key,
  });

  final ConnectedProduction production;
  final ValueChanged<NiraTab> onNavigate;
  final bool fromSettings;

  @override
  State<ConnectedExpensesPage> createState() => _ConnectedExpensesPageState();
}

class _ConnectedExpensesPageState extends State<ConnectedExpensesPage> {
  ConnectedProduction get _production => widget.production;
  late final bool _synthetic = _production.reports.synthetic;
  late final _correctionsAvailable = ReviewApi.readFeatureAvailable(
    _production.api.lotCostCorrections(_production.scope),
  );
  late final _pager = ConnectedLotPager(
    _production.api,
    _production.scope,
    synthetic: _synthetic,
    status: 'open',
  );
  late ExpenseReport _source = _createSource();
  late Future<Json> _report = _load();
  int _offset = 0;
  bool _legacy = false;
  KloterDateFilter? _dateFilter;
  final _saved = <String, Json>{};
  bool get _canEnterCosts =>
      !widget.fromSettings && !_synthetic && _production.scope.role == 'admin';

  @override
  void dispose() {
    _pager.dispose();
    super.dispose();
  }

  ExpenseReport _createSource() {
    final range = _dateFilter?.range;
    return ExpenseReport(
      _production.api,
      _production.scope,
      synthetic: _synthetic,
      from: range?.start,
      before: range == null
          ? null
          : DateTime(range.end.year, range.end.month, range.end.day + 1),
    );
  }

  Future<Json> _load() async {
    final source = _source;
    final offset = _offset;
    if (widget.fromSettings) {
      final factory = await _production.api.getProduction(
        _production.scope.basePath,
      );
      if (factory['role'] != 'owner') throw const ReviewApiError(403);
    }
    final report = await source.page(offset);
    if (mounted && identical(source, _source) && offset == _offset) {
      _legacy = report['view'] != 'page';
      if (_legacy && _canEnterCosts) {
        _pager.setFilters(search: '', status: 'open', date: _dateFilter);
      }
    }
    return report;
  }

  void _page(int offset) => setState(() {
    _offset = offset;
    _report = _load();
  });

  Future<void> _filter() async {
    final result = await showKloterDateFilter(
      context,
      _dateFilter,
      today: _production.reports.filterToday,
    );
    if (result == null || !mounted) return;
    setState(() {
      _dateFilter = result.selection;
      _offset = 0;
      _source = _createSource();
      _report = _load();
    });
  }

  Future<void> _export(Json report, String total) {
    final source = _source;
    final period = _dateFilter?.label ?? 'Semua tanggal';
    final factory = _production.scope.factoryName;
    return showReportExportSheet(
      context,
      title: 'Laporan biaya operasional',
      period: period,
      filename: 'sobatnira-biaya-operasional.pdf',
      buildPdf: () async {
        final lots = await source.exportRows(report);
        final rows = lots
            .map<LotReportPdfRow>((lot) {
              final calculation = lot['calculation'] as Json;
              final costs = calculation['costs'] as Json?;
              final received = lot['receivedAt'];
              final date = received is String
                  ? DateTime.tryParse(received)?.toLocal()
                  : null;
              return (
                supplier: lot['supplier'] as String,
                code: lot['code'] as String,
                date: date == null ? '—' : formatDate(date, short: true),
                amounts: [
                  _costValue(costs?['operationalRupiah']),
                  _costValue(calculation['totalCostRupiah']),
                ],
              );
            })
            .toList(growable: false);
        return buildLotReportPdf(
          title: 'Laporan biaya operasional',
          factory: factory,
          period: period,
          synthetic: _synthetic,
          totalLabel: 'Total biaya produksi',
          totalDisplay: total,
          amountLabels: const ['Biaya operasional', 'Total biaya'],
          rows: rows,
        );
      },
    );
  }

  Future<void> _save(String id, String code) async {
    final result = await showLotCostsForm(
      context,
      _production.api,
      _production.scope,
      id,
      code,
    );
    if (!mounted || result == null) return;
    setState(() => _saved[id] = result);
  }

  Future<void> _requestCorrection(Json lot) async {
    final proposed = await showLotCostsForm(
      context,
      _production.api,
      _production.scope,
      lot['lotId'] as String,
      lot['code'] as String,
      correction: true,
    );
    if (!mounted || proposed == null) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Koreksi dikirim untuk persetujuan owner.')),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (widget.fromSettings && _production.scope.role != 'owner') {
      return SettingsPageFrame(
        title: 'Harga & Biaya',
        subtitle: _production.scope.factoryName,
        keepTitleVisible: true,
        onNavigate: widget.onNavigate,
        children: const [
          SettingsMessage(
            icon: Icons.lock_outline,
            message:
                'Rincian harga dan biaya di Pengaturan tersedia untuk pemilik pabrik.',
          ),
        ],
      );
    }
    return ListenableBuilder(
      listenable: _pager,
      builder: (context, _) => FutureBuilder<Json>(
        future: _report,
        builder: (context, snapshot) => _expenses(snapshot),
      ),
    );
  }

  Widget _expenses(AsyncSnapshot<Json> snapshot) {
    final report = snapshot.connectionState == ConnectionState.done
        ? snapshot.data
        : null;
    final totals = report?['totals'];
    final total = _costValue(totals is Json ? totals['totalCostRupiah'] : null);
    final lots = (report?['items'] as List? ?? const []).cast<Json>();
    final approved = {
      for (final lot in lots)
        if (lot['calculation'] != null) lot['lotId'] as String: lot,
    };
    final editable = <({String id, String code, String supplier})>[
      if (_canEnterCosts && !_legacy)
        for (final row in lots)
          if (row['closed'] == false && row['calculation'] == null)
            (
              id: row['lotId'] as String,
              code: row['code'] as String,
              supplier: row['supplier'] as String,
            ),
      if (_canEnterCosts && _legacy)
        for (final lot in _pager.items)
          if (lot.id != null &&
              lot.intake.verified &&
              lot.status != KloterStatus.done &&
              !approved.containsKey(lot.id))
            (id: lot.id!, code: lot.code, supplier: lot.supplier),
    ];
    final count = report?['view'] == 'page' ? totals['lotCount'] as int : 0;
    final next = report?['nextOffset'] as int?;
    final paginated = !_legacy && (_offset > 0 || next != null);
    final pageCount = (count / ExpenseReport.limit).ceil();
    return SettingsPageFrame(
      title: widget.fromSettings ? 'Harga & Biaya' : 'Biaya Operasional',
      keepTitleVisible: widget.fromSettings,
      tab: widget.fromSettings ? NiraTab.pengaturan : NiraTab.beranda,
      onNavigate: widget.onNavigate,
      subtitle: widget.fromSettings
          ? [
              _production.scope.factoryName,
              'Semua tanggal',
              if (_synthetic) 'Data sintetis',
            ].join(' · ')
          : null,
      children: [
        if (!widget.fromSettings) ...[
          ReportSummaryCard(
            title: 'Total biaya produksi',
            value: total,
            factoryName: _production.scope.factoryName,
            action: ReportPeriodButton(onPressed: _filter),
            synthetic: _synthetic,
          ),
          const SizedBox(height: NiraSpace.sm),
          ReportExportButton(
            onPressed:
                report != null &&
                    (approved.isNotEmpty ||
                        (paginated &&
                            (totals?['producedLotCount'] as int? ?? 0) > 0))
                ? () => _export(report, total)
                : null,
          ),
          const SizedBox(height: NiraSpace.lg),
        ],
        if (!_synthetic)
          NiraAvailableAction(
            available: _correctionsAvailable,
            child: Padding(
              padding: const EdgeInsets.only(bottom: NiraSpace.xl),
              child: OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(48, 48),
                ),
                onPressed: () async {
                  final changed = await Navigator.of(context).push<bool>(
                    MaterialPageRoute(
                      builder: (_) => CostCorrectionInbox(
                        api: _production.api,
                        scope: _production.scope,
                        fromSettings: widget.fromSettings,
                      ),
                    ),
                  );
                  if (!mounted || changed != true) return;
                  setState(() => _report = _load());
                  final reports = _production.reports;
                  if (reports.detailsRequested) {
                    reports.refresh();
                  } else {
                    reports.refreshHome();
                  }
                },
                icon: const Icon(Icons.receipt_long_outlined, size: 20),
                label: const Text('Pengajuan koreksi biaya'),
              ),
            ),
          ),
        if (snapshot.connectionState != ConnectionState.done)
          const NiraLoading(label: 'Memuat biaya…')
        else if (snapshot.hasError)
          SettingsLoadError.fromError(
            snapshot.error,
            message: 'Data harga dan biaya belum bisa dimuat.',
            onRetry: () => setState(() {
              _report = _load();
            }),
          )
        else ...[
          if (widget.fromSettings) ...[
            _heading('Rincian per kloter', section: true),
            Text(
              'Pilih kloter untuk melihat biaya dan harga jual dari produksi yang sudah disahkan.',
              style: niraText(NiraType.body, color: niraLeaf),
            ),
            const SizedBox(height: NiraSpace.lg),
          ],
          if (editable.isEmpty &&
              approved.isEmpty &&
              (!_legacy ||
                  widget.fromSettings ||
                  (!_pager.loading && _pager.error == null && !_pager.hasMore)))
            SettingsMessage(
              icon: Icons.inbox_outlined,
              message: paginated
                  ? 'Tidak ada rincian biaya di halaman ini.'
                  : 'Belum ada biaya operasional tercatat.',
            ),
          if (editable.isNotEmpty) ...[
            const SettingsNote(
              'Empat komponen biaya tersimpan bersama dan dapat diperbarui sebelum batch pertama divalidasi.',
            ),
            const SizedBox(height: NiraSpace.md),
            for (final lot in editable)
              Padding(
                padding: const EdgeInsets.only(bottom: NiraSpace.md),
                child: SettingsPanel(
                  padding: EdgeInsets.zero,
                  child: ListTile(
                    title: Text(
                      lot.code,
                      style: niraText(
                        NiraType.section,
                        weight: FontWeight.w700,
                      ),
                    ),
                    subtitle: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(lot.supplier),
                        Text(
                          _saved.containsKey(lot.id)
                              ? _costValue(
                                  _saved[lot.id]?['operational_rupiah'],
                                )
                              : 'Biaya belum diisi',
                        ),
                      ],
                    ),
                    trailing: _saved.containsKey(lot.id)
                        ? const Tooltip(
                            message: 'Biaya tersimpan',
                            child: Icon(
                              Icons.check_circle_outline,
                              color: niraGreen,
                            ),
                          )
                        : TextButton(
                            onPressed: () => _save(lot.id, lot.code),
                            child: const Text('Isi biaya'),
                          ),
                  ),
                ),
              ),
          ],
          if (widget.fromSettings && approved.isNotEmpty)
            SettingsRows(
              rows: [for (final lot in approved.values) _approvedCosts(lot)],
            ),
          if (!widget.fromSettings)
            for (final lot in approved.values)
              Padding(
                padding: const EdgeInsets.only(bottom: NiraSpace.md),
                child: SettingsPanel(
                  padding: EdgeInsets.zero,
                  child: _approvedCosts(lot),
                ),
              ),
          if (paginated)
            NiraPagination(
              page: _offset ~/ ExpenseReport.limit + 1,
              pageCount: _offset >= count ? null : pageCount,
              onPrevious: _offset > 0
                  ? () => _page(_offset - ExpenseReport.limit)
                  : null,
              onNext: next == null ? null : () => _page(next),
            ),
          if (_legacy && _canEnterCosts) ...[
            if (_pager.loading) const NiraLoading(label: 'Memuat kloter…'),
            if (_pager.error != null)
              TextButton(
                onPressed: _pager.refresh,
                child: const Text('Coba lagi kloter untuk biaya'),
              ),
            LotPageFooter(_pager),
          ],
        ],
      ],
    );
  }

  String _costValue(Object? cost) => cost == null ? '—' : reportMoney(cost);

  Widget _approvedCosts(Json lot) {
    final calculation = lot['calculation'] as Json;
    final costs = calculation['costs'] as Json?;
    final prices = <(String, String)>{
      for (final batch in (lot['batches'] as List? ?? const []).cast<Json>())
        for (final grade in (batch['grades'] as List? ?? const []).cast<Json>())
          if (grade['code'] case final String code)
            if (grade['pricePerKgRupiah'] case final String price)
              (code, price),
    };
    return ExpansionTile(
      internalAddSemanticForOnTap: true,
      tilePadding: const EdgeInsets.symmetric(horizontal: NiraSpace.lg),
      childrenPadding: const EdgeInsets.fromLTRB(
        NiraSpace.lg,
        NiraSpace.xs,
        NiraSpace.lg,
        NiraSpace.lg,
      ),
      shape: const Border(),
      collapsedShape: const Border(),
      iconColor: niraGreen,
      collapsedIconColor: niraGreen,
      title: Text(
        lot['code'] as String,
        style: niraText(
          widget.fromSettings ? NiraType.body : NiraType.section,
          weight: widget.fromSettings ? FontWeight.w600 : FontWeight.w700,
        ),
      ),
      subtitle: Text(
        lot['supplier'] as String,
        style: niraText(
          widget.fromSettings ? NiraType.caption : NiraType.body,
          color: niraLeaf,
        ),
      ),
      minTileHeight: 68,
      expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Divider(height: NiraSpace.lg, color: niraLine),
        _heading('Komponen biaya'),
        for (final (key, label) in _costFields)
          _amountRow(label, _costValue(costs?[key])),
        if (prices.isNotEmpty) ...[
          const Divider(height: NiraSpace.xl, color: niraLine),
          _heading('Harga jual per grade'),
          for (final (code, price) in prices)
            _amountRow('Grade $code', '${reportMoney(price)}/kg'),
        ],
        if (!_synthetic)
          NiraAvailableAction(
            available: _correctionsAvailable,
            child: Padding(
              padding: const EdgeInsets.only(top: NiraSpace.md),
              child: OutlinedButton(
                onPressed: () => _requestCorrection(lot),
                child: const Text('Ajukan koreksi biaya'),
              ),
            ),
          ),
      ],
    );
  }

  static const _costFields = [
    ('operationalRupiah', 'Biaya operasional'),
    ('caneRupiah', 'Biaya tebu'),
    ('ingredientRupiah', 'Biaya bahan'),
    ('otherRupiah', 'Biaya lain'),
  ];

  Widget _heading(String title, {bool section = false}) => Padding(
    padding: const EdgeInsets.only(bottom: NiraSpace.xs),
    child: Semantics(
      container: true,
      headingLevel: section ? 2 : 3,
      child: Text(
        title,
        style: niraText(
          section ? NiraType.section : NiraType.body,
          weight: FontWeight.w700,
        ),
      ),
    ),
  );

  Widget _amountRow(String label, String amount) => Padding(
    padding: const EdgeInsets.symmetric(vertical: NiraSpace.xs),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Text(label, style: niraText(NiraType.body, color: niraLeaf)),
        ),
        const SizedBox(width: NiraSpace.md),
        Expanded(
          child: Text(
            amount,
            textAlign: TextAlign.end,
            style: niraText(NiraType.body, weight: FontWeight.w700),
          ),
        ),
      ],
    ),
  );
}
