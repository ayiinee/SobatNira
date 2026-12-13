import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/report_summary_card.dart';
import '../kloter/demo_production.dart';
import '../kloter/kloter_date_filter.dart';
import '../laporan/report_export_sheet.dart';
import '../laporan/report_pdf.dart';
import 'settings_demo.dart';
import 'settings_widgets.dart';

class HargaBiayaPage extends StatefulWidget {
  const HargaBiayaPage({
    required this.settings,
    required this.onNavigate,
    this.operationalFirst = false,
    this.unavailable = false,
    this.demoLots = const [],
    super.key,
  });

  final SettingsDemo settings;
  final ValueChanged<NiraTab> onNavigate;
  final bool operationalFirst;
  final bool unavailable;
  final List<DemoKloter> demoLots;

  @override
  State<HargaBiayaPage> createState() => _HargaBiayaPageState();
}

class _HargaBiayaPageState extends State<HargaBiayaPage> {
  final _form = GlobalKey<FormState>();
  KloterDateFilter? _dateFilter;
  late final _grades = widget.settings.grades
      .where((grade) => grade.active)
      .toList();
  late final _prices = {
    for (final grade in _grades)
      grade.id: TextEditingController(text: widget.settings.priceFor(grade.id)),
  };
  late final _cost = TextEditingController(
    text: widget.settings.operationalCost,
  );

  @override
  void dispose() {
    for (final controller in _prices.values) {
      controller.dispose();
    }
    _cost.dispose();
    super.dispose();
  }

  void _save() {
    if (!_form.currentState!.validate()) return;
    final prices = {
      for (final entry in _prices.entries)
        entry.key: _formatRupiah(entry.value.text.trim()),
    };
    final cost = _formatRupiah(_cost.text.trim());
    widget.settings.savePrices(prices, cost);

    for (final entry in prices.entries) {
      _prices[entry.key]!.text = entry.value;
    }
    _cost.text = cost;
    FocusScope.of(context).unfocus();
    showSettingsSaved(
      context,
      message: 'Perubahan harga tersimpan selama sesi demo',
    );
  }

  Future<void> _filter() async {
    final result = await showKloterDateFilter(context, _dateFilter);
    if (result == null || !mounted) return;
    setState(() => _dateFilter = result.selection);
  }

  Future<void> _export(List<DemoKloter> lots, String rate) {
    final period = _dateFilter?.label ?? 'Semua tanggal';
    final factory = widget.settings.factory.name;
    final rows = [
      for (final lot in lots)
        (
          supplier: lot.supplier,
          code: lot.code,
          date: formatDate(lot.date, short: true),
          amounts: [rate],
        ),
    ];
    return showReportExportSheet(
      context,
      title: 'Laporan tarif operasional demo',
      period: period,
      filename: 'sobatnira-biaya-operasional-demo.pdf',
      buildPdf: () => buildLotReportPdf(
        title: 'Laporan tarif operasional demo',
        factory: factory,
        period: period,
        synthetic: true,
        totalLabel: 'Biaya operasional per kloter',
        totalDisplay: rate,
        amountLabels: const ['Tarif operasional'],
        rows: rows,
      ),
    );
  }

  @override
  Widget build(BuildContext context) => SettingsPageFrame(
    title: widget.operationalFirst ? 'Biaya Operasional' : 'Harga & Biaya',
    tab: widget.operationalFirst ? NiraTab.beranda : NiraTab.pengaturan,
    onNavigate: widget.onNavigate,
    subtitle: widget.operationalFirst
        ? null
        : 'Harga jual per grade dan biaya operasional',
    bottomAction: NiraButton(
      'Simpan perubahan',
      widget.unavailable ? null : _save,
    ),
    children: [
      if (widget.unavailable)
        const SettingsMessage(
          icon: Icons.receipt_long_outlined,
          message: 'Data harga dan biaya operasional belum tersedia.',
        )
      else ...[
        if (widget.operationalFirst) ...[
          ListenableBuilder(
            listenable: widget.settings,
            builder: (context, _) {
              final rate = 'Rp${widget.settings.operationalCost}';
              final lots = widget.demoLots
                  .where((lot) => _dateFilter?.contains(lot.date) ?? true)
                  .toList();
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: NiraSpace.sm,
                children: [
                  ReportSummaryCard(
                    title: 'Biaya operasional per kloter',
                    value: rate,
                    factoryName: widget.settings.factory.name,
                    note: _dateFilter?.label,
                    action: ReportPeriodButton(onPressed: _filter),
                    synthetic: true,
                  ),
                  ReportExportButton(
                    onPressed: lots.isEmpty ? null : () => _export(lots, rate),
                  ),
                ],
              );
            },
          ),
          const SizedBox(height: NiraSpace.lg),
        ],
        Form(
          key: _form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (widget.operationalFirst) ...[
                _operationalPanel(),
                const SizedBox(height: NiraSpace.lg),
              ],
              _gradePanel(),
              if (!widget.operationalFirst) ...[
                const SizedBox(height: NiraSpace.xl),
                _operationalPanel(),
              ],
              const SizedBox(height: NiraSpace.md),
              const SettingsNote('Perubahan tersimpan selama sesi demo.'),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: () => Navigator.maybePop(context),
                  child: const Text('Batal'),
                ),
              ),
            ],
          ),
        ),
      ],
    ],
  );

  Widget _gradePanel() => _maybePanel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.md,
      children: [
        const SettingsHeading('Harga per grade'),
        const SettingsNote('Harga jual gula per kilogram'),
        if (_grades.isEmpty) const SettingsNote('Belum ada grade aktif.'),
        for (final grade in _grades)
          _moneyField(
            label: grade.value.name,
            controller: _prices[grade.id]!,
            unit: '/kg',
            optional: widget.settings.priceFor(grade.id) == null,
          ),
      ],
    ),
  );

  Widget _operationalPanel() => _maybePanel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.md,
      children: [
        if (!widget.operationalFirst) const SettingsHeading('Biaya per kloter'),
        _moneyField(
          label: 'Biaya Operasional',
          controller: _cost,
          unit: '/kloter',
        ),
        const SettingsNote('Dikenakan satu kali setiap kloter'),
      ],
    ),
  );

  Widget _maybePanel({required Widget child}) =>
      widget.operationalFirst ? child : SettingsPanel(child: child);

  Widget _moneyField({
    required String label,
    required TextEditingController controller,
    required String unit,
    bool optional = false,
  }) => TextFormField(
    controller: controller,
    keyboardType: TextInputType.number,
    style: niraText(NiraType.body, weight: FontWeight.w600),
    decoration: settingsInputDecoration(
      label,
      prefix: 'Rp ',
      suffix: unit,
      hint: optional ? 'Belum diatur' : null,
    ),
    validator: (input) {
      final value = input?.trim() ?? '';
      if (value.isEmpty && optional) return null;
      return RegExp(r'^(?:\d+|\d{1,3}(?:\.\d{3})+)$').hasMatch(value)
          ? null
          : 'Masukkan harga dalam Rupiah.';
    },
  );
}

String _formatRupiah(String value) {
  final digits = value
      .replaceAll('.', '')
      .replaceFirst(RegExp(r'^0+(?=\d)'), '');
  return digits.replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => '.');
}
