import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/available_action.dart';
import '../../widgets/page_header.dart';
import '../../widgets/report_summary_card.dart';
import '../kloter/demo_production.dart';
import 'connected_report_controls.dart';
import 'connected_reports.dart';
import 'demo_analytics.dart';
import 'owner_report_export_page.dart';
import 'printable_report.dart';
import 'production_recap_section.dart';
import 'report_paginated_list.dart';
import 'report_pdf.dart';
import 'report_export_sheet.dart';
import '../kloter/kloter_date_filter.dart';

class ReportExportPage extends StatefulWidget {
  const ReportExportPage({
    required this.kind,
    required this.analytics,
    required this.factory,
    required this.onNavigate,
    this.production,
    this.report,
    this.reports,
    this.onFilter,
    this.approvedLots,
    this.statusMessage,
    super.key,
  });

  final PrintableReportKind kind;
  final DemoAnalytics analytics;
  final String factory;
  final ValueChanged<NiraTab> onNavigate;
  final DemoProduction? production;
  final PrintableReport? report;
  final ConnectedReports? reports;
  final VoidCallback? onFilter;
  final List<DemoKloter>? approvedLots;
  final Widget? statusMessage;

  @override
  State<ReportExportPage> createState() => _ReportExportPageState();
}

class _ReportOverview extends StatelessWidget {
  const _ReportOverview({
    required this.report,
    required this.ready,
    required this.onSettings,
  });

  final PrintableReport report;
  final bool ready;
  final VoidCallback? onSettings;

  String get _periodLabel {
    final range = report.dateRange;
    if (range == null || report.isProfit) return report.period;
    final start = range.start;
    final end = range.end;
    if (DateUtils.isSameDay(start, end)) return formatDate(end);
    if (DateUtils.isSameMonth(start, end)) {
      return '${start.day}–${formatDate(end)}';
    }
    return '${formatDate(start)} – ${formatDate(end)}';
  }

  @override
  Widget build(BuildContext context) {
    final recap = report.recap;
    final note =
        report.scopeNote ??
        (report.provisional && report.isProfit
            ? 'Margin kloter terbuka masih sementara.'
            : null);
    return ReportSummaryCard(
      title: report.totalLabel,
      compact: !report.isProfit,
      value: ready ? recapQuantity(report.totalDisplay) : '—',
      factoryName: report.factory,
      period: _periodLabel,
      periodSemantics: report.period,
      coverage: ready && recap != null
          ? recapCoverage(recap.sugarCount, recap.kloter.length)
          : null,
      note: ready ? note : null,
      synthetic: report.synthetic,
      action: ReportPeriodButton(onPressed: onSettings),
    );
  }
}

class _ProfitReportDetails extends StatelessWidget {
  const _ProfitReportDetails({
    required this.report,
    required this.query,
    required this.ready,
    required this.loading,
    this.status,
  });

  final PrintableReport report;
  final String query;
  final bool ready;
  final bool loading;
  final Widget? status;

  @override
  Widget build(BuildContext context) {
    final count = '${report.rows.length} kloter';
    final badge = ready ? count : (loading ? 'Memuat' : 'Belum tersedia');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.md,
      children: [
        OverflowBar(
          alignment: MainAxisAlignment.spaceBetween,
          overflowAlignment: OverflowBarAlignment.end,
          spacing: NiraSpace.sm,
          overflowSpacing: NiraSpace.xs,
          children: [
            Semantics(
              header: true,
              child: Text(
                'Margin per kloter',
                style: niraText(NiraType.section, weight: FontWeight.w700),
              ),
            ),
            DecoratedBox(
              decoration: BoxDecoration(
                color: niraGreen,
                borderRadius: BorderRadius.circular(niraRadius),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: NiraSpace.sm,
                  vertical: NiraSpace.xs,
                ),
                child: Semantics(
                  label: ready ? '$count dengan perhitungan margin' : badge,
                  excludeSemantics: true,
                  child: Text(
                    badge,
                    style: niraText(
                      NiraType.caption,
                      color: Colors.white,
                      weight: FontWeight.w700,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
        if (!ready)
          status ?? const Text('Rincian margin belum tersedia.')
        else if (report.rows.isEmpty)
          Text(
            'Belum ada kloter dengan perhitungan margin pada periode ini.',
            style: niraText(NiraType.body, color: niraGreen),
          )
        else
          ReportPaginatedList<AnalyticsRow>(
            items: report.rows,
            resetToken: (report.kind, report.period, report.synthetic, query),
            builder: (rows) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: NiraSpace.sm,
              children: [for (final row in rows) _ProfitReportLot(row: row)],
            ),
          ),
      ],
    );
  }
}

class _ProfitReportLot extends StatelessWidget {
  const _ProfitReportLot({required this.row});

  final AnalyticsRow row;

  @override
  Widget build(BuildContext context) {
    final label = niraText(NiraType.caption, color: niraLeaf);
    final heading = niraText(
      NiraType.section,
      color: niraGreen,
      weight: FontWeight.w700,
    );
    Widget fact(
      IconData icon,
      String title,
      String value, {
      bool alignRight = false,
    }) => Column(
      crossAxisAlignment: alignRight
          ? CrossAxisAlignment.end
          : CrossAxisAlignment.start,
      spacing: NiraSpace.xs,
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          spacing: NiraSpace.xs,
          children: [
            Icon(icon, size: 16, color: niraLeaf),
            Flexible(
              child: Text(
                title,
                style: label,
                textAlign: alignRight ? TextAlign.right : TextAlign.left,
              ),
            ),
          ],
        ),
        Text(
          value,
          style: label,
          textAlign: alignRight ? TextAlign.right : TextAlign.left,
        ),
      ],
    );

    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: niraLine),
        borderRadius: BorderRadius.circular(niraRadius),
      ),
      padding: const EdgeInsets.all(NiraSpace.md),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final inline =
              constraints.maxWidth >=
              216 * MediaQuery.textScalerOf(context).scale(1);
          final identity = Semantics(
            header: true,
            child: Text(row.code, style: heading),
          );
          final margin = Column(
            crossAxisAlignment: inline
                ? CrossAxisAlignment.end
                : CrossAxisAlignment.start,
            children: [
              Text('Margin kloter', style: label),
              NiraValue(
                row.value,
                label: 'Margin kloter',
                abbreviate: false,
                alignment: inline
                    ? Alignment.centerRight
                    : Alignment.centerLeft,
                style: heading,
              ),
            ],
          );
          final supplier = fact(Icons.badge_outlined, 'Pemasok', row.supplier);
          final date = fact(
            Icons.calendar_month_outlined,
            'Tanggal penerimaan',
            formatDate(row.occurredDate),
            alignRight: true,
          );
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: NiraSpace.sm,
            children: [
              if (inline)
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  spacing: NiraSpace.sm,
                  children: [
                    Expanded(child: identity),
                    Expanded(child: margin),
                  ],
                )
              else ...[
                identity,
                margin,
              ],
              const Divider(height: 1, color: niraLine),
              if (inline)
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  spacing: NiraSpace.md,
                  children: [
                    Expanded(child: supplier),
                    Expanded(child: date),
                  ],
                )
              else ...[
                supplier,
                date,
              ],
            ],
          );
        },
      ),
    );
  }
}

class _ReportExportPageState extends State<ReportExportPage> {
  bool _busy = false;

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

  Future<void> _filter() async {
    if (widget.reports case final reports?) {
      await filterConnectedReport(context, reports);
      return;
    }
    final result = await showKloterDateFilter(
      context,
      widget.analytics.dateFilter,
      today: widget.approvedLots == null
          ? DemoProduction.today
          : DateTime.now(),
    );
    if (result == null || !mounted) return;
    widget.analytics.setDateFilter(result.selection);
  }

  Future<void> _openExport(PrintableReport report) => showReportExportSheet(
    context,
    title: report.title,
    period: report.period,
    filename: report.filename,
    buildPdf: () => buildReportPdf(report),
    onBusyChanged: (busy) {
      if (mounted) setState(() => _busy = busy);
    },
  );

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([
      widget.analytics,
      if (widget.production != null) widget.production!,
      if (widget.reports != null) widget.reports!,
    ]),
    builder: (context, _) {
      final report =
          widget.reports?.printable(widget.kind) ??
          widget.report ??
          (widget.approvedLots != null
              ? PrintableReport.fromApprovedLots(
                  widget.kind,
                  factory: widget.factory,
                  filter: widget.analytics.dateFilter,
                  lots: widget.approvedLots!,
                )
              : PrintableReport.fromAnalytics(
                  widget.kind,
                  widget.analytics,
                  factory: widget.factory,
                  production: widget.production,
                ));
      final dataReady =
          widget.statusMessage == null &&
          (widget.reports == null || widget.reports!.data != null);
      final enabled =
          !_busy &&
          dataReady &&
          (report.recap?.kloter.isNotEmpty ?? report.rows.isNotEmpty);
      final scrollHeader =
          MediaQuery.textScalerOf(context).scale(NiraPageHeader.titleSize) >=
          36;
      final header = NiraPageHeader(title: Text(report.title));
      return NiraScaffold(
        tab: NiraTab.beranda,
        topGap: NiraSpace.xs,
        floatingNavigation: true,
        onNavigate: widget.onNavigate,
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!scrollHeader) header,
            Expanded(
              child: ListView(
                padding: EdgeInsets.fromLTRB(
                  niraPageInset(context),
                  NiraSpace.sm,
                  niraPageInset(context),
                  NiraSpace.lg,
                ),
                children: [
                  if (scrollHeader)
                    NiraPageHeader(title: Text(report.title), inset: 0),
                  _ReportOverview(
                    report: report,
                    ready: dataReady,
                    onSettings: _busy ? null : widget.onFilter ?? _filter,
                  ),
                  const SizedBox(height: NiraSpace.sm),
                  ReportExportButton(
                    onPressed: enabled ? () => _openExport(report) : null,
                  ),
                  if (report.isProfit) ...[
                    const SizedBox(height: NiraSpace.lg),
                    _ProfitReportDetails(
                      report: report,
                      query: widget.analytics.query,
                      ready: dataReady,
                      loading: widget.reports?.loading ?? false,
                      status:
                          widget.statusMessage ??
                          (widget.reports == null
                              ? null
                              : ConnectedReportStatus(
                                  reports: widget.reports!,
                                )),
                    ),
                  ] else ...[
                    if (widget.reports case final reports?)
                      ConnectedReportStatus(reports: reports),
                    ?widget.statusMessage,
                    if (report.recap case final recap? when dataReady) ...[
                      const SizedBox(height: NiraSpace.md),
                      ProductionRecapSummary(
                        recap: recap,
                        provisional: report.provisional,
                      ),
                      const SizedBox(height: NiraSpace.md),
                      ProductionRecapSection(
                        key: ValueKey((
                          report.period,
                          report.synthetic,
                          widget.analytics.query,
                        )),
                        recap: recap,
                      ),
                    ],
                  ],
                  if (widget.reports case final reports?
                      when !report.isProfit) ...[
                    NiraAvailableAction(
                      available: reports.pagedReportsAvailable,
                      child: TextButton(
                        onPressed: _busy
                            ? null
                            : () => selectConnectedReportDimensions(
                                context,
                                reports,
                              ),
                        child: Text(
                          reports.dimensions.isEmpty
                              ? 'Filter data laporan'
                              : 'Filter data laporan (${reports.dimensions.length})',
                        ),
                      ),
                    ),
                    if (reports.api.reportExportsEnabled &&
                        const {'admin', 'owner'}.contains(reports.scope.role))
                      OutlinedButton.icon(
                        onPressed: _busy
                            ? null
                            : () => Navigator.of(context).push<void>(
                                MaterialPageRoute(
                                  builder: (_) =>
                                      OwnerReportExportPage(reports: reports),
                                ),
                              ),
                        icon: const Icon(Icons.file_download_outlined),
                        label: const Text('Ekspor laporan di server'),
                      ),
                  ],
                ],
              ),
            ),
          ],
        ),
      );
    },
  );
}
