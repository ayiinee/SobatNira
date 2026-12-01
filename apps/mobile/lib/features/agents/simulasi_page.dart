import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_look.dart';
import 'agents_widgets.dart';
import 'simulation.dart';

/// "Bagaimana jika": move one lever at a time and see the margin per 30 days move with it.
class SimulasiPage extends StatefulWidget {
  const SimulasiPage({
    required this.backend,
    required this.onNavigate,
    required this.period,
    this.focus,
    super.key,
  });

  final AgentsBackend backend;
  final ValueChanged<NiraTab> onNavigate;
  final AgentPeriod period;

  /// `grade`, `rendemen` or `supplier`: the lever shown first.
  final String? focus;

  @override
  State<SimulasiPage> createState() => _SimulasiPageState();
}

class _SimulasiPageState extends State<SimulasiPage> {
  late Future<Json> _report = widget.backend.insights(widget.period);
  var _levers = const SimulationLevers();
  bool _saving = false;

  void _set({
    double? topShareDelta,
    double? canePriceChange,
    double? rendemenDelta,
    double? supplierShift,
  }) => setState(
    () => _levers = SimulationLevers(
      topShareDelta: topShareDelta ?? _levers.topShareDelta,
      canePriceChange: canePriceChange ?? _levers.canePriceChange,
      rendemenDelta: rendemenDelta ?? _levers.rendemenDelta,
      supplierShift: supplierShift ?? _levers.supplierShift,
    ),
  );

  Future<void> _saveTargets(Json kpis) async {
    final rendemen = agentNum(kpis['rendemen']);
    final share = agentNum(kpis['topGradeShare']);
    final chosen = [
      if (rendemen != null && _levers.rendemenDelta > 0)
        {
          'metric': 'rendemen',
          'value': double.parse(
            (rendemen + _levers.rendemenDelta).toStringAsFixed(2),
          ),
        },
      if (share != null && _levers.topShareDelta > 0)
        {
          'metric': 'top_grade_share',
          'value': double.parse(
            (share + _levers.topShareDelta).toStringAsFixed(1),
          ),
        },
    ];
    final messenger = ScaffoldMessenger.of(context);
    if (chosen.isEmpty) {
      messenger.showSnackBar(
        const SnackBar(
          content: Text(
            'Naikkan rendemen atau porsi grade dulu untuk dijadikan target.',
          ),
        ),
      );
      return;
    }
    setState(() => _saving = true);
    try {
      final current = await widget.backend.targets();
      final merged = {
        for (final t in current) t['metric']: t,
        for (final t in chosen) t['metric']: t,
      };
      await widget.backend.saveTargets(merged.values.toList());
      messenger.showSnackBar(
        SnackBar(
          content: Text('${chosen.length} target disimpan dari simulasi'),
        ),
      );
    } catch (error) {
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            error is ReviewApiError
                ? error.message
                : 'Target belum tersimpan. Coba lagi.',
          ),
        ),
      );
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => AgentPageFrame(
    title: 'Simulasi',
    mascot: AgentMascot.report,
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
        final input = report['simulation'] as Json;
        final kpis = (report['kpis'] as Json)['current'] as Json;
        if ((agentNum(input['sugarKg']) ?? 0) <= 0) {
          return const AgentState.empty(
            'Simulasi butuh kloter yang sudah punya hasil gula pada periode ini.',
          );
        }
        final result = simulate(input, _levers);
        final delta = result.newMargin - result.baseMargin;
        final rendemen = agentNum(kpis['rendemen']) ?? 0;
        final share = agentNum(kpis['topGradeShare']) ?? 0;
        final top = kpis['topGrade'] as String? ?? 'teratas';
        final levers = <String, Widget>{
          'grade': _Lever(
            title: 'Porsi grade $top',
            value: _levers.topShareDelta,
            min: 0,
            max: (100 - share).clamp(0, 30).toDouble(),
            divisions: 30,
            reading:
                '${agentPercent(share, 0)} menjadi ${agentPercent(share + _levers.topShareDelta, 0)}',
            effect: result.grade,
            onChanged: (v) => _set(topShareDelta: v),
          ),
          'rendemen': _Lever(
            title: 'Rendemen',
            value: _levers.rendemenDelta,
            min: -1,
            max: 1.5,
            divisions: 25,
            reading:
                '${agentPercent(rendemen, 2)} menjadi ${agentPercent(rendemen + _levers.rendemenDelta, 2)}',
            effect: result.rendemen,
            onChanged: (v) => _set(rendemenDelta: v),
          ),
          'cane': _Lever(
            title: 'Harga beli tebu',
            value: _levers.canePriceChange * 100,
            min: -20,
            max: 20,
            divisions: 40,
            reading: _levers.canePriceChange == 0
                ? 'sama dengan sekarang'
                : '${_levers.canePriceChange < 0 ? 'turun' : 'naik'} ${agentNumber(_levers.canePriceChange.abs() * 100)}%',
            effect: result.cane,
            onChanged: (v) => _set(canePriceChange: v / 100),
          ),
          if (result.weakest != null)
            'supplier': _Lever(
              title: 'Alihkan pasokan',
              value: _levers.supplierShift * 100,
              min: 0,
              max: 100,
              divisions: 20,
              reading:
                  '${agentNumber(_levers.supplierShift * 100)}% tebu ${result.weakest!.label} '
                  '(${agentPercent(result.weakest!.rendemen, 2)}) dari ${result.strongest!.label} '
                  '(${agentPercent(result.strongest!.rendemen, 2)})',
              effect: result.supplier,
              onChanged: (v) => _set(supplierShift: v / 100),
            ),
        };
        final order = [
          ?widget.focus,
          ...levers.keys.where((k) => k != widget.focus),
        ].where(levers.containsKey);
        return ListView(
          padding: EdgeInsets.fromLTRB(
            niraPageInset(context),
            NiraSpace.md,
            niraPageInset(context),
            40,
          ),
          children: [
            Text(
              'Dasar ${widget.period.label.toLowerCase()} (${widget.period.dates}), dihitung per 30 hari',
              style: agentLabel(),
            ),
            const SizedBox(height: NiraSpace.lg),
            AgentPanel(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Margin per 30 hari', style: agentLabel()),
                  const SizedBox(height: 6),
                  AgentTweenFigure(
                    value: result.newMargin,
                    format: agentRupiah,
                    style: agentFigure(36),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    delta.abs() < 1
                        ? 'Sama dengan sekarang, ${agentRupiah(result.baseMargin)}'
                        : '${delta > 0 ? '+' : '−'}${agentRupiah(delta.abs())} dibanding sekarang (${agentRupiah(result.baseMargin)})',
                    style: agentLabel(
                      color: delta.abs() < 1
                          ? agentMutedText
                          : delta > 0
                          ? agentGood
                          : niraOchre,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: NiraSpace.xl),
            for (final key in order) ...[
              levers[key]!,
              const SizedBox(height: NiraSpace.lg),
            ],
            const AgentNotice([
              'Perkiraan dari data periode ini. Biaya selain tebu dianggap tetap saat gula bertambah.',
            ]),
            const SizedBox(height: NiraSpace.lg),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () =>
                        setState(() => _levers = const SimulationLevers()),
                    child: const Text('Kembalikan'),
                  ),
                ),
                const SizedBox(width: NiraSpace.md),
                Expanded(
                  child: FilledButton(
                    onPressed: _saving ? null : () => _saveTargets(kpis),
                    child: Text(_saving ? 'Menyimpan…' : 'Jadikan target'),
                  ),
                ),
              ],
            ),
          ],
        );
      },
    ),
  );
}

class _Lever extends StatelessWidget {
  const _Lever({
    required this.title,
    required this.value,
    required this.min,
    required this.max,
    required this.divisions,
    required this.reading,
    required this.effect,
    required this.onChanged,
  });

  final String title, reading;
  final double value, min, max, effect;
  final int divisions;
  final ValueChanged<double> onChanged;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Text(
              title,
              style: niraText(NiraType.body, weight: FontWeight.w600),
            ),
          ),
          Text(
            effect.abs() < 1
                ? 'Rp0'
                : '${effect > 0 ? '+' : '−'}${agentRupiah(effect.abs())}',
            style: agentFigure(
              NiraType.body,
              weight: FontWeight.w600,
              color: effect.abs() < 1
                  ? agentMutedText
                  : effect > 0
                  ? agentGood
                  : niraOchre,
            ),
          ),
        ],
      ),
      Text(reading, style: agentLabel()),
      SliderTheme(
        data: SliderTheme.of(context).copyWith(
          activeTrackColor: niraGreen,
          inactiveTrackColor: agentWash,
          thumbColor: niraGreen,
          overlayColor: niraGreen.withValues(alpha: .08),
          trackHeight: 4,
        ),
        child: Slider(
          value: value.clamp(min, max),
          min: min,
          max: max <= min ? min + 1 : max,
          divisions: divisions,
          label: title,
          onChanged: max <= min ? null : onChanged,
        ),
      ),
    ],
  );
}
