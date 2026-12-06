import 'package:flutter/material.dart';
import 'package:printing/printing.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/available_action.dart';
import '../../widgets/cane_motif.dart';
import '../../widgets/kloter_cane_overlay.dart';
import '../../widgets/page_header.dart';
import '../../widgets/summary_card.dart';
import '../kloter/demo_production.dart';
import 'connected_report_controls.dart';
import 'connected_reports.dart';
import 'demo_analytics.dart';
import 'owner_report_export_page.dart';
import 'printable_report.dart';
import 'production_recap_section.dart';
import 'report_paginated_list.dart';
import 'report_pdf.dart';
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

  @override
  Widget build(BuildContext context) {
    final label = niraText(NiraType.caption, color: Colors.white);
    final value = niraText(
      NiraType.body,
      color: Colors.white,
      weight: FontWeight.w700,
    );
    final note =
        report.scopeNote ??
        (report.provisional && report.isProfit
            ? 'Margin kloter terbuka masih sementara.'
            : null);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(niraRadius - 2),
          child: DecoratedBox(
            decoration: const BoxDecoration(gradient: niraSummaryGradient),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Stack(
                  children: [
                    const Positioned.fill(
                      child: IgnorePointer(
                        child: ClipRect(
                          child: CustomPaint(painter: CanePatternPainter()),
                        ),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.symmetric(
                        vertical: NiraSpace.md,
                        horizontal: NiraSpace.lg,
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        spacing: NiraSpace.sm,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              spacing: NiraSpace.xs,
                              children: [
                                Text(
                                  report.totalLabel,
                                  style: value.copyWith(
                                    fontSize: NiraType.section,
                                  ),
                                ),
                                NiraValue(
                                  ready ? report.totalDisplay : '—',
                                  label: report.totalLabel,
                                  style: niraText(
                                    NiraType.metric,
                                    color: niraYellow,
                                    weight: FontWeight.w700,
                                  ),
                                ),
                                if (ready && note != null)
                                  Text(note, style: label),
                              ],
                            ),
                          ),
                          IconButton.filled(
                            tooltip: 'Pilih periode laporan',
                            onPressed: onSettings,
                            style: IconButton.styleFrom(
                              backgroundColor: niraPaper,
                              foregroundColor: niraGreen,
                              minimumSize: const Size.square(48),
                              visualDensity: VisualDensity.standard,
                              elevation: 2,
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(
                                  niraRadius - 2,
                                ),
                              ),
                            ),
                            icon: const NiraIcon(
                              'calendar',
                              22,
                              color: niraGreen,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                DecoratedBox(
                  decoration: const BoxDecoration(
                    color: Color(0x60051C17),
                    border: Border(top: BorderSide(color: Colors.white24)),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(NiraSpace.md),
                    child: LayoutBuilder(
                      builder: (context, constraints) {
                        Widget fact(IconData icon, String title, String text) =>
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              spacing: NiraSpace.xs,
                              children: [
                                Row(
                                  spacing: NiraSpace.xs,
                                  children: [
                                    Icon(icon, size: 16, color: Colors.white),
                                    Flexible(child: Text(title, style: label)),
                                  ],
                                ),
                                Text(text, style: value),
                              ],
                            );
                        final factory = fact(
                          Icons.factory_outlined,
                          'Nama pabrik',
                          report.factory,
                        );
                        final period = fact(
                          Icons.calendar_month_outlined,
                          'Periode laporan',
                          report.period,
                        );
                        final inline =
                            constraints.maxWidth >=
                            224 * MediaQuery.textScalerOf(context).scale(1);
                        if (inline) {
                          return Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            spacing: NiraSpace.md,
                            children: [
                              Expanded(child: factory),
                              Expanded(child: period),
                            ],
                          );
                        }
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          spacing: NiraSpace.sm,
                          children: [factory, period],
                        );
                      },
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        if (report.synthetic)
          Padding(
            padding: const EdgeInsets.only(top: NiraSpace.sm),
            child: Align(
              alignment: Alignment.centerLeft,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: niraYellow.withValues(alpha: .35),
                  borderRadius: BorderRadius.circular(niraRadius),
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: NiraSpace.sm,
                    vertical: NiraSpace.xs,
                  ),
                  child: Text(
                    'Data contoh',
                    style: niraText(NiraType.body, weight: FontWeight.w700),
                  ),
                ),
              ),
            ),
          ),
      ],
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
    return DecoratedBox(
      decoration: BoxDecoration(
        color: niraPaper,
        border: Border.all(color: niraGreen),
        borderRadius: BorderRadius.circular(niraRadius),
      ),
      child: Padding(
        padding: const EdgeInsets.all(NiraSpace.md),
        child: Column(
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
                resetToken: (
                  report.kind,
                  report.period,
                  report.synthetic,
                  query,
                ),
                builder: (rows) => Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: NiraSpace.sm,
                  children: [
                    for (final row in rows) _ProfitReportLot(row: row),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _ProfitReportLot extends StatelessWidget {
  const _ProfitReportLot({required this.row});

  final AnalyticsRow row;

  @override
  Widget build(BuildContext context) {
    final label = niraText(NiraType.caption, color: Colors.white);
    final detail = niraText(
      NiraType.body,
      color: Colors.white,
      weight: FontWeight.w600,
    );
    final heading = niraText(
      NiraType.section,
      color: niraYellow,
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
            Icon(icon, size: 16, color: Colors.white),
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
          style: detail,
          textAlign: alignRight ? TextAlign.right : TextAlign.left,
        ),
      ],
    );

    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: niraGreen,
        borderRadius: BorderRadius.circular(niraRadius),
      ),
      child: Stack(
        children: [
          const KloterCaneOverlay(batch: true),
          Padding(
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
                      style: row.value.startsWith('-')
                          ? heading.copyWith(color: const Color(0xFFFFDBB3))
                          : heading,
                    ),
                  ],
                );
                final supplier = fact(
                  Icons.badge_outlined,
                  'Pemasok',
                  row.supplier,
                );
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
                    const Divider(height: 1, color: Colors.white24),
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
          ),
        ],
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

  Future<T?> _showSheet<T>(WidgetBuilder builder) => showModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    constraints: const BoxConstraints(maxWidth: niraMaxContentWidth),
    backgroundColor: niraPaper,
    builder: (context) => SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
          NiraSpace.lg,
          0,
          NiraSpace.lg,
          NiraSpace.lg,
        ),
        child: builder(context),
      ),
    ),
  );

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

  static final _actionStyle = FilledButton.styleFrom(
    minimumSize: const Size(48, 48),
    visualDensity: VisualDensity.standard,
  );

  Future<void> _openExport(PrintableReport report) async {
    bool? saving;
    var failed = false;
    await _showSheet<void>(
      (context) => StatefulBuilder(
        builder: (context, update) {
          Future<void> run(bool save) async {
            if (saving != null) return;
            update(() {
              saving = save;
              failed = false;
            });
            final success = await _export(report, save: save);
            if (context.mounted) {
              update(() {
                saving = null;
                failed = !success;
              });
            }
          }

          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: NiraSpace.sm,
            children: [
              const NiraPageHeader(
                title: Text('Ekspor laporan'),
                inset: 0,
                leadingIcon: Icons.close_rounded,
                leadingTooltip: 'Tutup ekspor',
              ),
              Padding(
                padding: const EdgeInsets.only(bottom: NiraSpace.sm),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  spacing: NiraSpace.xs,
                  children: [
                    Text(
                      report.title,
                      style: niraText(
                        NiraType.section,
                        weight: FontWeight.w700,
                      ),
                    ),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      spacing: NiraSpace.sm,
                      children: [
                        const Padding(
                          padding: EdgeInsets.only(top: NiraSpace.xs),
                          child: Icon(
                            Icons.calendar_month_outlined,
                            size: NiraType.section,
                            color: niraLeaf,
                          ),
                        ),
                        Expanded(
                          child: Text(
                            report.period,
                            semanticsLabel: 'Periode laporan: ${report.period}',
                            style: niraText(NiraType.body, color: niraLeaf),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              if (failed)
                Semantics(
                  liveRegion: true,
                  child: const Text(
                    'Laporan belum berhasil dibuka. Coba lagi.',
                  ),
                ),
              FilledButton.icon(
                style: _actionStyle,
                onPressed: saving == null ? () => run(false) : null,
                icon: const Icon(Icons.print_outlined),
                label: Text(
                  saving == false ? 'Menyiapkan cetak…' : 'Cetak laporan',
                ),
              ),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(48, 48),
                  visualDensity: VisualDensity.standard,
                ),
                onPressed: saving == null ? () => run(true) : null,
                icon: const Icon(Icons.file_download_outlined),
                label: Text(saving == true ? 'Menyiapkan PDF…' : 'Simpan PDF'),
              ),
            ],
          );
        },
      ),
    );
  }

  Future<bool> _export(PrintableReport report, {required bool save}) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      final bytes = await buildReportPdf(report);
      if (!mounted) return false;
      if (save) {
        await Printing.sharePdf(bytes: bytes, filename: report.filename);
      } else {
        await Printing.layoutPdf(
          onLayout: (_) async => bytes,
          name: report.filename,
          dynamicLayout: false,
        );
      }
      return true;
    } catch (_) {
      return false;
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
                  OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(48, 48),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(niraRadius),
                      ),
                      visualDensity: VisualDensity.standard,
                    ),
                    onPressed: enabled ? () => _openExport(report) : null,
                    icon: const Icon(Icons.ios_share_outlined, size: 20),
                    label: const Text('Ekspor laporan'),
                  ),
                  if (report.isProfit) ...[
                    const SizedBox(height: NiraSpace.md),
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
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(
                        'Tampilkan data contoh',
                        style: niraText(NiraType.body),
                      ),
                      value: reports.synthetic,
                      onChanged: _busy
                          ? null
                          : (value) => reports.setSynthetic(value ?? false),
                    ),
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
