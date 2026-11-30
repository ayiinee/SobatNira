import 'package:flutter/material.dart';
import 'package:printing/printing.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/page_header.dart';
import '../../widgets/summary_card.dart';
import '../kloter/demo_production.dart';
import '../kloter/kloter_date_filter.dart';
import 'connected_report_controls.dart';
import 'connected_reports.dart';
import 'demo_analytics.dart';
import 'printable_report.dart';
import 'production_recap_section.dart';
import 'report_paginated_list.dart';
import 'report_pdf.dart';
import 'report_date_button.dart';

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

class _ReportContext extends StatelessWidget {
  const _ReportContext({
    required this.factory,
    required this.period,
    required this.onFilter,
  });

  final String factory;
  final String period;
  final VoidCallback? onFilter;

  @override
  Widget build(BuildContext context) {
    final label = niraText(NiraType.body, color: niraLeaf);
    final factoryInfo = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text('Nama pabrik', style: label),
        Text(factory, style: niraText(NiraType.title, weight: FontWeight.w700)),
      ],
    );
    final periodInfo = Row(
      spacing: NiraSpace.sm,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('Periode laporan', style: label),
              Text(
                period,
                style: niraText(NiraType.section, weight: FontWeight.w700),
              ),
            ],
          ),
        ),
        ReportDateButton(onPressed: onFilter),
      ],
    );
    return NiraOutline(
      Padding(
        padding: const EdgeInsets.all(NiraSpace.md),
        child: LayoutBuilder(
          builder: (context, constraints) {
            if (constraints.maxWidth >=
                20 * MediaQuery.textScalerOf(context).scale(NiraType.section)) {
              return IntrinsicHeight(
                child: Row(
                  spacing: NiraSpace.md,
                  children: [
                    Expanded(flex: 4, child: factoryInfo),
                    const VerticalDivider(width: 1, color: niraLine),
                    Expanded(flex: 5, child: periodInfo),
                  ],
                ),
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: NiraSpace.sm,
              children: [
                factoryInfo,
                const Divider(height: 1, color: niraLine),
                periodInfo,
              ],
            );
          },
        ),
      ),
    );
  }
}

class _ProfitReportDetails extends StatelessWidget {
  const _ProfitReportDetails({required this.report, required this.query});

  final PrintableReport report;
  final String query;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: NiraSpace.xl),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      spacing: NiraSpace.md,
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          spacing: NiraSpace.xs,
          children: [
            Semantics(
              container: true,
              header: true,
              child: Text(
                'Rincian per kloter',
                style: niraText(NiraType.title, weight: FontWeight.w700),
              ),
            ),
            Text(
              '${report.rows.length} kloter · ${report.synthetic ? 'Data contoh' : 'Data disahkan'}',
              style: niraText(NiraType.body, color: niraLeaf),
            ),
          ],
        ),
        if (report.rows.isEmpty)
          Text(
            'Tidak ada data pada periode ini.',
            style: niraText(NiraType.section),
          )
        else
          ReportPaginatedList<AnalyticsRow>(
            items: report.rows,
            resetToken: (report.kind, report.period, report.synthetic, query),
            builder: (rows) => Column(
              spacing: NiraSpace.sm,
              children: [for (final row in rows) _ProfitReportLot(row: row)],
            ),
          ),
      ],
    ),
  );
}

class _ProfitReportLot extends StatelessWidget {
  const _ProfitReportLot({required this.row});

  final AnalyticsRow row;

  @override
  Widget build(BuildContext context) {
    final label = niraText(NiraType.body, color: niraLeaf);
    final identity = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      spacing: NiraSpace.xs,
      children: [
        Text('ID kloter', style: label),
        Text(
          row.code,
          style: niraText(NiraType.section, weight: FontWeight.w700),
        ),
        Text('Pemasok', style: label),
        Text(row.supplier, style: niraText(NiraType.section)),
      ],
    );
    return Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(niraRadius),
        side: const BorderSide(color: niraLine),
      ),
      child: Padding(
        padding: const EdgeInsets.all(NiraSpace.md),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final inline =
                constraints.maxWidth >=
                288 * MediaQuery.textScalerOf(context).scale(1);
            final margin = Column(
              crossAxisAlignment: inline
                  ? CrossAxisAlignment.end
                  : CrossAxisAlignment.start,
              spacing: NiraSpace.xs,
              children: [
                Text('Margin kloter', style: label),
                NiraValue(
                  row.value,
                  label: 'Margin kloter ${row.code}',
                  abbreviate: false,
                  alignment: inline
                      ? Alignment.centerRight
                      : Alignment.centerLeft,
                  style: niraText(NiraType.title, weight: FontWeight.w700),
                ),
              ],
            );
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: NiraSpace.sm,
              children: [
                if (inline)
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: NiraSpace.md,
                    children: [
                      Expanded(child: identity),
                      Expanded(child: margin),
                    ],
                  )
                else
                  identity,
                const Divider(height: 1, color: niraLine),
                Wrap(
                  spacing: NiraSpace.sm,
                  runSpacing: NiraSpace.xs,
                  children: [
                    Text('Tanggal penerimaan', style: label),
                    Text(
                      formatDate(row.occurredDate),
                      style: niraText(NiraType.body, weight: FontWeight.w600),
                    ),
                  ],
                ),
                if (!inline) margin,
              ],
            );
          },
        ),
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
    if (widget.onFilter != null) {
      widget.onFilter!();
      return;
    }
    final result = await showKloterDateFilter(
      context,
      widget.analytics.dateFilter,
      today: widget.approvedLots == null ? null : DateTime.now(),
    );
    if (mounted && result != null) {
      widget.analytics.setDateFilter(result.selection);
    }
  }

  Future<void> _export(PrintableReport report, {bool save = false}) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final bytes = await buildReportPdf(report);
      if (!mounted) return;
      if (save) {
        await Printing.sharePdf(bytes: bytes, filename: report.filename);
      } else {
        await Printing.layoutPdf(
          onLayout: (_) async => bytes,
          name: report.filename,
          dynamicLayout: false,
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Laporan belum berhasil dibuka. Coba lagi.'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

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
      const actionPadding = EdgeInsets.symmetric(horizontal: NiraSpace.md);
      final scrollHeader =
          MediaQuery.textScalerOf(context).scale(NiraType.metric) > 36;
      final header = NiraPageHeader(title: Text(report.title));
      return NiraScaffold(
        tab: NiraTab.beranda,
        onNavigate: widget.onNavigate,
        bottomAction: OverflowBar(
          spacing: NiraSpace.sm,
          overflowSpacing: NiraSpace.xs,
          alignment: MainAxisAlignment.center,
          overflowAlignment: OverflowBarAlignment.center,
          children: [
            FilledButton.icon(
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 48),
                padding: actionPadding,
                visualDensity: VisualDensity.standard,
              ),
              onPressed: enabled ? () => _export(report) : null,
              icon: const Icon(Icons.print_outlined, size: 20),
              label: Text(_busy ? 'Menyiapkan laporan…' : 'Cetak laporan'),
            ),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 48),
                padding: actionPadding,
                visualDensity: VisualDensity.standard,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(niraRadius),
                ),
                backgroundColor: Colors.white,
                side: const BorderSide(color: niraLine),
              ),
              onPressed: enabled ? () => _export(report, save: true) : null,
              icon: const Icon(Icons.file_download_outlined, size: 20),
              label: const Text('Simpan PDF'),
            ),
          ],
        ),
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!scrollHeader) header,
            Expanded(
              child: ListView(
                padding: EdgeInsets.fromLTRB(
                  niraPageInset(context),
                  NiraSpace.xs,
                  niraPageInset(context),
                  NiraSpace.lg,
                ),
                children: [
                  if (scrollHeader) header,
                  _ReportContext(
                    factory: report.factory,
                    period: report.period,
                    onFilter: _busy ? null : _filter,
                  ),
                  if (widget.reports case final reports?) ...[
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(
                        'Tampilkan data contoh',
                        style: niraText(NiraType.section),
                      ),
                      value: reports.synthetic,
                      onChanged: _busy
                          ? null
                          : (value) => reports.setSynthetic(value ?? false),
                    ),
                    ConnectedReportStatus(reports: reports),
                  ],
                  const SizedBox(height: NiraSpace.md),
                  NiraSummaryCard(report.totalLabel, report.totalDisplay),
                  if (dataReady && report.recap != null) ...[
                    const SizedBox(height: NiraSpace.sm),
                    ProductionRecapSummary(recap: report.recap!),
                  ],
                  if (report.scopeNote case final note?) ...[
                    const SizedBox(height: NiraSpace.sm),
                    Text(note, style: niraText(NiraType.body, color: niraLeaf)),
                  ],
                  if (report.provisional) ...[
                    const SizedBox(height: NiraSpace.sm),
                    Text(
                      'Margin kloter yang masih terbuka bersifat sementara.',
                      style: niraText(NiraType.body, color: niraLeaf),
                    ),
                  ],
                  if (widget.statusMessage case final status?) ...[
                    const SizedBox(height: NiraSpace.md),
                    status,
                  ],
                  if (dataReady)
                    if (report.recap case final recap?) ...[
                      const SizedBox(height: NiraSpace.xl),
                      ProductionRecapSection(
                        key: ValueKey((
                          report.period,
                          report.synthetic,
                          widget.analytics.query,
                        )),
                        recap: recap,
                        synthetic: report.synthetic,
                      ),
                    ] else
                      _ProfitReportDetails(
                        report: report,
                        query: widget.analytics.query,
                      ),
                ],
              ),
            ),
          ],
        ),
      );
    },
  );
}
