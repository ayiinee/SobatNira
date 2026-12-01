import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_look.dart';
import 'agents_widgets.dart';

const _metrics = [
  (
    key: 'rendemen',
    label: 'Rendemen',
    unit: '%',
    kpi: 'rendemen',
    hint: 'Kg gula per 100 kg tebu',
  ),
  (
    key: 'top_grade_share',
    label: 'Porsi grade teratas',
    unit: '%',
    kpi: 'topGradeShare',
    hint: 'Bagian gula yang masuk grade dengan harga tertinggi',
  ),
  (
    key: 'margin_per_kg_sugar',
    label: 'Margin per kg gula',
    unit: 'Rp',
    kpi: 'marginPerKgSugar',
    hint: 'Nilai gula dikurangi semua biaya, dibagi kg gula',
  ),
  (
    key: 'wait_hours',
    label: 'Jeda datang ke giling',
    unit: 'jam',
    kpi: 'waitHours',
    hint: 'Paling lama; tebu yang menunggu kehilangan gula',
  ),
];

/// Targets the owner sets; Agents compares every period against them.
class TargetPage extends StatefulWidget {
  const TargetPage({
    required this.backend,
    required this.onNavigate,
    required this.period,
    super.key,
  });

  final AgentsBackend backend;
  final ValueChanged<NiraTab> onNavigate;
  final AgentPeriod period;

  @override
  State<TargetPage> createState() => _TargetPageState();
}

class _TargetPageState extends State<TargetPage> {
  late Future<Json> _report = widget.backend.insights(widget.period);
  final _fields = {for (final m in _metrics) m.key: TextEditingController()};
  bool _filled = false, _saving = false;
  String? _error;

  @override
  void dispose() {
    for (final field in _fields.values) {
      field.dispose();
    }
    super.dispose();
  }

  void _fill(Json report) {
    if (_filled) return;
    _filled = true;
    for (final target
        in (report['targets'] as List? ?? const []).cast<Json>()) {
      final value = agentNum(target['value']);
      if (value != null) {
        _fields[target['metric']]?.text = value == value.roundToDouble()
            ? value.toStringAsFixed(0)
            : '$value'.replaceAll('.', ',');
      }
    }
  }

  Future<void> _save() async {
    final targets = <Json>[];
    for (final m in _metrics) {
      // "6,5" and "6.5" are decimals; dots are thousands only beside a comma or in rupiah.
      final typed = _fields[m.key]!.text.trim();
      final raw = typed.contains(',') || m.unit == 'Rp'
          ? typed.replaceAll('.', '').replaceAll(',', '.')
          : typed;
      final value = raw.isEmpty ? null : double.tryParse(raw);
      if (raw.isNotEmpty &&
          (value == null || value < 0 || (m.unit == '%' && value > 100))) {
        setState(() => _error = '${m.label}: isi angka yang valid.');
        return;
      }
      targets.add({'metric': m.key, 'value': value});
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.backend.saveTargets(targets);
      if (!mounted) return;
      setState(() => _report = widget.backend.insights(widget.period));
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Target disimpan')));
    } catch (error) {
      if (mounted) {
        setState(
          () => _error = error is ReviewApiError
              ? error.message
              : 'Target belum tersimpan. Coba lagi.',
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => AgentPageFrame(
    title: 'Target',
    mascot: AgentMascot.analysis,
    onNavigate: widget.onNavigate,
    body: FutureBuilder<Json>(
      future: _report,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return AgentState.fromError(
            snapshot.error!,
            () => setState(
              () => _report = widget.backend.insights(widget.period),
            ),
          );
        }
        final report = snapshot.data;
        if (report == null) return const AgentState.loading();
        _fill(report);
        final kpis = (report['kpis'] as Json)['current'] as Json;
        final status = {
          for (final t in (report['targets'] as List? ?? const []).cast<Json>())
            t['metric']: t,
        };
        return ListView(
          padding: EdgeInsets.fromLTRB(
            niraPageInset(context),
            NiraSpace.md,
            niraPageInset(context),
            40,
          ),
          children: [
            Text(
              'Capaian dihitung dari ${widget.period.label.toLowerCase()} (${widget.period.dates}). Kosongkan untuk menghapus target.',
              style: agentLabel(),
            ),
            const SizedBox(height: NiraSpace.lg),
            for (final m in _metrics) ...[
              AgentPanel(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      m.label,
                      style: niraText(NiraType.body, weight: FontWeight.w600),
                    ),
                    Text(m.hint, style: agentLabel()),
                    const SizedBox(height: NiraSpace.md),
                    Row(
                      children: [
                        Expanded(
                          child: Text(switch (agentNum(kpis[m.kpi])) {
                            null => 'Belum ada data periode ini',
                            final v =>
                              'Sekarang ${m.unit == 'Rp'
                                  ? agentRupiah(v)
                                  : m.unit == 'jam'
                                  ? '${agentNumber(v, 1)} jam'
                                  : agentPercent(v, m.key == 'rendemen' ? 2 : 1)}',
                          }, style: agentFigure(NiraType.body)),
                        ),
                        SizedBox(
                          width: 132,
                          child: TextField(
                            controller: _fields[m.key],
                            enabled: !_saving,
                            keyboardType: const TextInputType.numberWithOptions(
                              decimal: true,
                            ),
                            inputFormatters: [
                              FilteringTextInputFormatter.allow(
                                RegExp(r'[0-9.,]'),
                              ),
                            ],
                            textAlign: TextAlign.right,
                            style: agentFigure(NiraType.body),
                            decoration: InputDecoration(
                              isDense: true,
                              hintText: 'Target',
                              prefixText: m.unit == 'Rp' ? 'Rp ' : null,
                              suffixText: m.unit == 'Rp' ? null : ' ${m.unit}',
                            ),
                          ),
                        ),
                      ],
                    ),
                    if (status[m.key] case final target?) ...[
                      const SizedBox(height: NiraSpace.md),
                      AgentTargetBar(target: target),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: NiraSpace.md),
            ],
            if (_error case final error?)
              Padding(
                padding: const EdgeInsets.only(bottom: NiraSpace.md),
                child: AgentNotice([error], icon: Icons.error_outline_rounded),
              ),
            FilledButton(
              onPressed: _saving ? null : _save,
              child: Text(_saving ? 'Menyimpan…' : 'Simpan target'),
            ),
          ],
        );
      },
    ),
  );
}
