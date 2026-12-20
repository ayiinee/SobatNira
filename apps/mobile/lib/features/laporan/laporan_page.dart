import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/nira_loading.dart';
import '../../widgets/summary_card.dart';
import '../kloter/kloter_date_filter.dart';
import 'connected_report_controls.dart' show ConnectedReportStatus;
import 'connected_reports.dart';
import 'demo_analytics.dart';
import '../kloter/demo_lot_fixture.dart';
import '../kloter/demo_production.dart' show formatDate, DemoProduction;
import 'report_date_button.dart';
import 'report_week_picker.dart';
import 'margin_chart.dart';
import 'production_chart.dart';
import 'report_detail_page.dart';
import 'report_paginated_list.dart';

class LaporanPage extends StatefulWidget {
  const LaporanPage({
    required this.analytics,
    required this.onOpenDetail,
    this.onOpenStock,
    this.reports,
    super.key,
  });

  final DemoAnalytics analytics;
  final ValueChanged<ReportDetailKind> onOpenDetail;
  final VoidCallback? onOpenStock;
  final ConnectedReports? reports;

  @override
  State<LaporanPage> createState() => _LaporanPageState();
}

class _LaporanPageState extends State<LaporanPage> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final reports = widget.reports;
      if (mounted &&
          reports != null &&
          reports.data == null &&
          reports.error == null) {
        reports.ensureDetails();
      }
    });
  }

  ConnectedReports? get _reports => widget.reports;
  List<AnalyticsRow> get _rows =>
      _reports?.rows(widget.analytics.tab) ?? widget.analytics.visibleRows;

  DateTimeRange get _week {
    final selected =
        (_reports?.filter ?? widget.analytics.dateFilter)?.range.end;
    if (selected != null) return reportWeek(selected);
    if (_reports?.pagedOnly == true) {
      final latest = _reports?.summary.data?['latestReceivedAt'];
      if (latest is String) return reportWeek(DateTime.parse(latest).toLocal());
    }
    final dates =
        _reports?.lots.map(
          (lot) => DateTime.parse(lot['receivedAt'] as String).toLocal(),
        ) ??
        widget.analytics
            .rowsFor(ReportTab.production)
            .map((row) => row.occurredDate);
    if (dates.isNotEmpty) {
      return reportWeek(dates.reduce((a, b) => a.isAfter(b) ? a : b));
    }
    return reportWeek(_reports?.filterToday ?? DemoProduction.today);
  }

  Future<void> _applyWeek(DateTimeRange range) async {
    final selection = KloterDateFilter(KloterPeriod.custom, range);
    if (_reports case final reports?) {
      await reports.setFilter(selection);
    } else {
      widget.analytics.setDateFilter(selection);
    }
  }

  Future<void> _dateFilter() async {
    FocusScope.of(context).unfocus();
    final result = await showReportWeekPicker(context, _week);
    if (!mounted || result == null) return;
    await _applyWeek(result);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([widget.analytics, _reports]),
    builder: (context, _) => Column(
      children: [
        NiraTabs(
          labels: const ['Produksi', 'Margin'],
          selected: widget.analytics.tab.index,
          onSelected: (index) =>
              widget.analytics.setTab(ReportTab.values[index]),
        ),
        Expanded(
          child: NiraLoading(
            busy: _reports?.loading ?? false,
            finish: _reports?.error == null,
            label: 'Memuat laporan…',
            child: _reportBody(),
          ),
        ),
      ],
    ),
  );

  Widget _reportBody() {
    final production = widget.analytics.tab == ReportTab.production;
    if (_reports case final reports?) {
      if (reports.pagedOnly ||
          reports.error != null ||
          (!production && reports.narrow)) {
        final inset = niraPageInset(context);
        return ListView(
          padding: EdgeInsets.fromLTRB(
            inset,
            NiraSpace.md,
            inset,
            NiraSpace.lg,
          ),
          children: [
            _periodControl(),
            const SizedBox(height: NiraSpace.md),
            if (reports.pagedOnly) ...[
              if (production)
                NiraSummaryPair(
                  first: NiraSummaryCard(
                    'Gula final',
                    reports.summary.amount('finalSugarKg', unit: ' kg'),
                  ),
                  second: NiraSummaryCard(
                    'Tebu diterima (kg)',
                    reports.summary.amount('caneNetKg'),
                    boxes: true,
                  ),
                )
              else
                NiraSummaryCard(
                  'Margin Produksi',
                  reports.summary.amount('productionMarginRupiah', money: true),
                  cane: true,
                  compactValue: true,
                ),
              const SizedBox(height: NiraSpace.md),
              ConnectedReportStatus(reports: reports),
            ] else if (reports.error != null)
              ConnectedReportStatus(reports: reports)
            else
              const Text(
                'Buka Rekap untuk menghapus filter batch atau grade dan melihat margin.',
              ),
            if (production) ..._stockActions(),
          ],
        );
      }
    }
    return production ? _production() : _margin();
  }

  Widget _production() {
    final header = _productionHeader();
    return widget.analytics.variant == ProductionVariant.grade
        ? _gradeTable(header)
        : _rendemenTable(header);
  }

  Widget _productionHeader() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      NiraSummaryPair(
        first: NiraSummaryCard(
          'Gula final',
          _reports?.amount('finalSugarKg', unit: ' kg') ??
              '${demoNumber(widget.analytics.sugarTotal)} kg',
        ),
        second: NiraSummaryCard(
          'Tebu diterima (kg)',
          _reports?.amount('caneNetKg') ??
              demoNumber(widget.analytics.caneTotal),
          boxes: true,
        ),
      ),
      ..._stockActions(),
      const SizedBox(height: NiraSpace.md),
      _chartCard(),
      const SizedBox(height: NiraSpace.md),
    ],
  );

  Widget _marginHeader() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      NiraSummaryCard(
        'Margin Produksi',
        _reports?.amount('productionMarginRupiah', money: true) ??
            demoMoney(widget.analytics.marginTotal),
        cane: true,
        compactValue: true,
      ),
      const SizedBox(height: NiraSpace.sm),
      NiraSummaryPair(
        first: NiraSummaryCard(
          'Nilai produksi',
          _reports?.amount('productionValueRupiah', money: true) ??
              demoMoney(widget.analytics.valueTotal),
          compactValue: true,
        ),
        second: NiraSummaryCard(
          'Total biaya',
          _reports?.amount('totalCostRupiah', money: true) ??
              demoMoney(widget.analytics.costTotal),
          boxes: true,
          compactValue: true,
        ),
      ),
      const SizedBox(height: NiraSpace.md),
      _chartCard(margin: true),
      const SizedBox(height: NiraSpace.md),
    ],
  );

  Widget _periodControl() {
    final date = widget.analytics.dateFilter?.range;
    return ReportPeriodControl(
      period:
          _reports?.period ??
          (date == null
              ? 'Semua tanggal'
              : '${formatDate(date.start)} – ${formatDate(date.end)}'),
      onPressed: _dateFilter,
    );
  }

  List<Widget> _stockActions() => [
    if (widget.onOpenStock case final open?) ...[
      const SizedBox(height: NiraSpace.sm),
      OutlinedButton.icon(
        onPressed: open,
        style: OutlinedButton.styleFrom(
          alignment: Alignment.centerLeft,
          minimumSize: const Size(0, 48),
          padding: const EdgeInsets.symmetric(horizontal: NiraSpace.lg),
          backgroundColor: niraGreen.withValues(alpha: .045),
          side: const BorderSide(color: niraLine),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(niraRadius),
          ),
        ),
        icon: const Icon(Icons.inventory_2_outlined, size: 20),
        label: const Row(
          children: [
            Expanded(child: Text('Stok pabrik')),
            Icon(Icons.chevron_right, size: 20),
          ],
        ),
      ),
    ],
  ];

  Widget _chartCard({bool margin = false}) {
    final week = _week;
    return margin
        ? MarginChart(
            rows: _rows
                .where(
                  (row) =>
                      row.value != '—' &&
                      !DateUtils.dateOnly(
                        row.occurredDate,
                      ).isBefore(week.start) &&
                      !DateUtils.dateOnly(row.occurredDate).isAfter(week.end),
                )
                .toList(),
            onFilter: _dateFilter,
          )
        : ProductionChart(
            analytics: widget.analytics,
            reports: _reports,
            onFilter: _dateFilter,
            range: week,
          );
  }

  Widget _rendemenTable(Widget header) => _tableSection(
    title: 'Rendemen',
    scrollHeader: header,
    columns: const ['Pemasok', 'Gula final', 'Rendemen'],
    rows: _rows,
    onTap: (row) {
      widget.analytics.selectedRow = row;
      widget.onOpenDetail(ReportDetailKind.rendemen);
    },
  );

  Widget _gradeTable(Widget header) => _tableSection(
    title: 'Komposisi Grade',
    scrollHeader: header,
    columns: const ['Grade', 'Berat', 'Porsi'],
    rows:
        _reports?.gradeRows ??
        [
          for (final grade in ['A', 'B', 'C'])
            AnalyticsRow(
              'Grade $grade',
              '',
              '${widget.analytics.gradeWeight(grade)} kg',
              widget.analytics.sugarTotal == 0
                  ? '0,0%'
                  : '${demoNumber(widget.analytics.gradeWeight(grade) / widget.analytics.sugarTotal * 100, decimals: 1)}%',
            ),
        ],
    onTap: (row) {
      widget.analytics.selectedRow = row;
      widget.onOpenDetail(ReportDetailKind.grade);
    },
  );

  Widget _margin() => _tableSection(
    title: 'Detail margin kloter',
    scrollHeader: _marginHeader(),
    columns: const ['Pemasok', 'Margin'],
    rows: _rows,
    onTap: (row) {
      widget.analytics.selectedRow = row;
      widget.onOpenDetail(ReportDetailKind.margin);
    },
  );

  Widget _plainTable(
    String title,
    List<String> columns,
    List<AnalyticsRow> rows,
    ValueChanged<AnalyticsRow> onTap,
  ) {
    final twoColumns = columns.length == 2;
    final trailingGap = twoColumns ? NiraSpace.md : 0.0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(title, style: niraText(NiraType.section, weight: FontWeight.w700)),
        const SizedBox(height: NiraSpace.sm),
        Row(
          children: [
            for (var index = 0; index < columns.length; index++)
              Expanded(
                flex: index == 0 ? 4 : 3,
                child: Text(
                  columns[index],
                  textAlign: index == 0
                      ? TextAlign.start
                      : twoColumns
                      ? TextAlign.end
                      : TextAlign.center,
                  style: niraText(
                    NiraType.caption,
                    color: niraLeaf,
                    weight: FontWeight.w600,
                  ),
                ),
              ),
            SizedBox(width: 20 + trailingGap),
          ],
        ),
        const SizedBox(height: NiraSpace.xs),
        const Divider(height: 1, thickness: 1, color: niraLine),
        if (rows.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: NiraSpace.lg),
            child: Text(
              'Data tidak ditemukan',
              textAlign: TextAlign.center,
              style: niraText(NiraType.caption, color: niraLeaf),
            ),
          )
        else
          for (final row in rows) ...[
            InkWell(
              onTap: () => onTap(row),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 40),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      Expanded(
                        flex: 4,
                        child: Text(
                          row.supplier,
                          style: niraText(NiraType.body),
                        ),
                      ),
                      Expanded(
                        flex: 3,
                        child: NiraValue(
                          row.value,
                          label: row.supplier,
                          alignment: twoColumns
                              ? AlignmentDirectional.centerEnd.resolve(
                                  Directionality.of(context),
                                )
                              : Alignment.center,
                          style: niraText(NiraType.body),
                        ),
                      ),
                      if (columns.length > 2)
                        Expanded(
                          flex: 3,
                          child: NiraValue(
                            row.secondary,
                            alignment: Alignment.center,
                            style: niraText(NiraType.body),
                          ),
                        ),
                      SizedBox(width: trailingGap),
                      const Icon(
                        Icons.chevron_right,
                        color: niraGreen,
                        size: 20,
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const Divider(height: 1, thickness: 1, color: niraLine),
          ],
      ],
    );
  }

  Widget _tableSection({
    required String title,
    required Widget scrollHeader,
    required List<String> columns,
    required List<AnalyticsRow> rows,
    required ValueChanged<AnalyticsRow> onTap,
  }) => ReportPaginatedList<AnalyticsRow>(
    items: rows,
    scrollHeader: scrollHeader,
    resetToken: (
      title,
      _reports?.filter ?? widget.analytics.dateFilter,
      widget.analytics.query,
    ),
    builder: (visibleRows) => _plainTable(title, columns, visibleRows, onTap),
  );
}
