import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_charts.dart';
import 'agents_look.dart';
import 'agents_widgets.dart';
import 'tanya_panel.dart';

const _dimensions = [
  ('supplier', 'Pemasok'),
  ('caneType', 'Jenis tebu'),
  ('brix', 'Brix'),
  ('wait', 'Jeda giling'),
  ('day', 'Per hari'),
  ('weekday', 'Hari'),
  ('wok', 'Wajan'),
  ('chef', 'Chef'),
  ('shift', 'Sif'),
];
const _batchDimensions = {'wok', 'chef', 'shift'};
// Bands keep their natural order so a threshold or a slope is visible.
const _ordered = {'brix', 'wait', 'weekday', 'wok'};

typedef _Metric = ({String key, String label, String Function(double) format});

final _lotMetrics = <_Metric>[
  (key: 'rendemen', label: 'Rendemen', format: (v) => agentPercent(v, 2)),
  (key: 'marginPerKgCane', label: 'Margin per kg tebu', format: agentRupiah),
  (
    key: 'topGradeShare',
    label: 'Grade teratas',
    format: (v) => agentPercent(v, 0),
  ),
  (key: 'sugarKg', label: 'Gula', format: (v) => '${agentNumber(v)} kg'),
  (
    key: 'waitHours',
    label: 'Jeda ke giling',
    format: (v) => '${agentNumber(v, 1)} jam',
  ),
];
final _batchMetrics = <_Metric>[
  (
    key: 'topGradeShare',
    label: 'Grade teratas',
    format: (v) => agentPercent(v, 0),
  ),
  (
    key: 'avgBatchKg',
    label: 'Gula per batch',
    format: (v) => '${agentNumber(v, 1)} kg',
  ),
  (key: 'sugarKg', label: 'Total gula', format: (v) => '${agentNumber(v)} kg'),
];
final _dayMetrics = <_Metric>[
  (key: 'rendemen', label: 'Rendemen', format: (v) => agentPercent(v, 2)),
  (key: 'marginRupiah', label: 'Margin', format: agentRupiah),
  (key: 'sugarKg', label: 'Gula', format: (v) => '${agentNumber(v)} kg'),
];

List<_Metric> _metricsFor(String dimension) => switch (dimension) {
  'day' => _dayMetrics,
  _ when _batchDimensions.contains(dimension) => _batchMetrics,
  'wait' => _lotMetrics.where((m) => m.key != 'waitHours').toList(),
  _ => _lotMetrics,
};

/// "Pola dan penyebab": one dimension against one measure, ranked, with the findings that came
/// from it and the lots behind every bar.
class PolaPage extends StatefulWidget {
  const PolaPage({
    required this.backend,
    required this.onNavigate,
    required this.period,
    this.initialDimension = 'supplier',
    this.initialMetric = 'rendemen',
    this.onTraceLot,
    super.key,
  });

  final AgentsBackend backend;
  final ValueChanged<NiraTab> onNavigate;
  final AgentPeriod period;
  final String initialDimension, initialMetric;
  final ValueChanged<Json>? onTraceLot;

  @override
  State<PolaPage> createState() => _PolaPageState();
}

class _PolaPageState extends State<PolaPage> {
  late AgentPeriod _period = widget.period;
  late String _dimension = widget.initialDimension;
  late String _metric = widget.initialMetric == 'topGrade'
      ? 'topGradeShare'
      : widget.initialMetric;
  late Future<Json> _report = widget.backend.insights(_period);

  _Metric get _chosen {
    final metrics = _metricsFor(_dimension);
    return metrics.where((m) => m.key == _metric).firstOrNull ?? metrics.first;
  }

  void _setDimension(String dimension) => setState(() {
    _dimension = dimension;
    if (!_metricsFor(dimension).any((m) => m.key == _metric)) {
      _metric = _metricsFor(dimension).first.key;
    }
  });

  VoidCallback? _resolveTanyaAction(Json action) {
    if (action['type'] != 'open_pola') return null;
    final args = action['args'] as Json? ?? const {};
    return () => setState(() {
      _dimension = args['dimension'] as String;
      _metric = args['metric'] as String;
    });
  }

  @override
  Widget build(BuildContext context) => AgentPageFrame(
    title: 'Pola dan penyebab',
    mascot: AgentMascot.thinking,
    onNavigate: widget.onNavigate,
    body: ListView(
      padding: EdgeInsets.fromLTRB(
        niraPageInset(context),
        NiraSpace.md,
        niraPageInset(context),
        40,
      ),
      children: [
        AgentPeriodBar(
          value: _period,
          onChanged: (p) => setState(() {
            _period = p;
            _report = widget.backend.insights(p);
          }),
        ),
        const SizedBox(height: NiraSpace.lg),
        Text('Bandingkan berdasarkan', style: agentLabel()),
        const SizedBox(height: NiraSpace.xs),
        AgentChips<String>(
          semanticsLabel: 'Dimensi',
          options: _dimensions,
          selected: _dimension,
          onSelected: _setDimension,
        ),
        const SizedBox(height: NiraSpace.md),
        Text('Ukuran', style: agentLabel()),
        const SizedBox(height: NiraSpace.xs),
        AgentChips<String>(
          semanticsLabel: 'Ukuran',
          options: [for (final m in _metricsFor(_dimension)) (m.key, m.label)],
          selected: _chosen.key,
          onSelected: (m) => setState(() => _metric = m),
        ),
        const SizedBox(height: NiraSpace.xl),
        FutureBuilder<Json>(
          future: _report,
          builder: (context, snapshot) {
            if (snapshot.hasError) {
              return AgentState.fromError(
                snapshot.error!,
                () =>
                    setState(() => _report = widget.backend.insights(_period)),
              );
            }
            final report = snapshot.data;
            if (report == null) return const AgentState.loading();
            return _dimension == 'day' ? _days(report) : _groups(report);
          },
        ),
        const SizedBox(height: NiraSpace.xl),
        TanyaPanel(
          backend: widget.backend,
          page: 'insight',
          requestContext: () => {'period': _period.json},
          resolveAction: _resolveTanyaAction,
        ),
      ],
    ),
  );

  Widget _days(Json report) {
    final metric = _chosen;
    final points = [
      for (final day in (report['trend'] as List? ?? const []).cast<Json>())
        if (agentNum(day[metric.key]) case final value?)
          (
            label: (day['day'] as String)
                .substring(5)
                .split('-')
                .reversed
                .join('/'),
            value: value,
          ),
    ];
    final average = metric.key == 'rendemen'
        ? agentNum(((report['kpis'] as Json)['current'] as Json)['rendemen'])
        : null;
    return AgentPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AgentSectionTitle(
            '${metric.label} per hari',
            note: average == null
                ? null
                : 'Garis putus-putus: rata-rata periode',
          ),
          TrendLine(
            points: points,
            format: metric.format,
            average: average,
            height: 200,
          ),
        ],
      ),
    );
  }

  Widget _groups(Json report) {
    final metric = _chosen;
    final batchLevel = _batchDimensions.contains(_dimension);
    final groups =
        ((report['breakdowns'] as Json)[_dimension] as List? ?? const [])
            .cast<Json>()
            .where((g) => agentNum(g[metric.key]) != null)
            .toList();
    final known = groups.where((g) => g['key'] != 'none').toList();
    if (!_ordered.contains(_dimension)) {
      known.sort(
        (a, b) => metric.key == 'waitHours'
            ? agentNum(a[metric.key])!.compareTo(agentNum(b[metric.key])!)
            : agentNum(b[metric.key])!.compareTo(agentNum(a[metric.key])!),
      );
    }
    bool thin(Json g) => batchLevel
        ? (g['batches'] as int? ?? 0) < 3
        : (g['lots'] as int? ?? 0) < 2;
    final now = (report['kpis'] as Json)['current'] as Json;
    final average = switch (metric.key) {
      'rendemen' => agentNum(now['rendemen']),
      'topGradeShare' => agentNum(now['topGradeShare']),
      'waitHours' => agentNum(now['waitHours']),
      'marginPerKgCane' =>
        (agentNum(now['producedCaneKg']) ?? 0) > 0
            ? (agentNum(now['marginRupiah']) ?? 0) /
                  agentNum(now['producedCaneKg'])!
            : null,
      'avgBatchKg' =>
        (agentNum(now['batches']) ?? 0) > 0
            ? (agentNum(now['sugarKg']) ?? 0) / agentNum(now['batches'])!
            : null,
      _ => null,
    };
    final lots = (report['lots'] as List? ?? const []).cast<Json>();
    void evidence(Json group) => showAgentEvidence(
      context,
      title: '${group['label']}',
      lotIds: (group['evidence'] as List? ?? const []).cast<String>(),
      lots: lots,
      onTrace: widget.onTraceLot,
    );
    final solid = known.where((g) => !thin(g)).toList()
      ..sort(
        (a, b) => agentNum(b[metric.key])!.compareTo(agentNum(a[metric.key])!),
      );
    final coverage = (report['coverage'] as Json?)?[_dimension];
    final findings = (report['findings'] as List? ?? const [])
        .cast<Json>()
        .where((f) => (f['action'] as Json?)?['dimension'] == _dimension)
        .toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AgentPanel(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AgentSectionTitle(
                '${metric.label} per ${_dimensions.firstWhere((d) => d.$1 == _dimension).$2.toLowerCase()}',
                note: 'Ketuk baris untuk melihat kloternya',
              ),
              RankBars(
                points: [
                  for (final g in known)
                    (
                      key: g['key'] as String,
                      label: g['label'] as String,
                      value: agentNum(g[metric.key])!,
                      text: metric.format(agentNum(g[metric.key])!),
                      thin: thin(g),
                    ),
                ],
                average: average,
                averageText: average == null
                    ? null
                    : 'Rata-rata pabrik ${metric.format(average)}',
                lowerIsBetter: metric.key == 'waitHours',
                onTap: (point) =>
                    evidence(known.firstWhere((g) => g['key'] == point.key)),
              ),
            ],
          ),
        ),
        const SizedBox(height: NiraSpace.lg),
        Text(
          _reading(solid, metric, batchLevel),
          style: niraText(NiraType.body, height: 1.5),
        ),
        if (known.any(thin) || (coverage is num && coverage < 100)) ...[
          const SizedBox(height: NiraSpace.md),
          AgentNotice([
            if (known.any(thin))
              'Bar yang pucat berisi kurang dari ${batchLevel ? '3 batch' : '2 kloter'}, jadi belum cukup untuk kesimpulan.',
            if (coverage is num && coverage < 100)
              'Baru $coverage% ${batchLevel ? 'batch' : 'kloter'} yang mencatat data ini.',
          ]),
        ],
        if (findings.isNotEmpty) ...[
          const SizedBox(height: NiraSpace.xl),
          const AgentSectionTitle('Temuan dari pola ini'),
          AgentPanel(
            padding: const EdgeInsets.symmetric(horizontal: NiraSpace.lg),
            child: Column(
              children: [
                for (final (i, f) in findings.indexed) ...[
                  if (i > 0) const Divider(height: 1, color: agentHairline),
                  AgentFindingTile(
                    finding: f,
                    onAction: () => setState(() {
                      _metric =
                          ((f['action'] as Json)['metric'] as String) ==
                              'topGrade'
                          ? 'topGradeShare'
                          : (f['action'] as Json)['metric'] as String;
                    }),
                    onEvidence: () => showAgentEvidence(
                      context,
                      title: f['title'] as String,
                      lotIds: (f['evidence'] as List).cast<String>(),
                      lots: lots,
                      onTrace: widget.onTraceLot,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ],
    );
  }

  String _reading(List<Json> solid, _Metric metric, bool batchLevel) {
    if (solid.length < 2) {
      return 'Belum cukup kelompok dengan data memadai untuk dibandingkan pada periode ini.';
    }
    final lowerIsBetter = metric.key == 'waitHours';
    final best = lowerIsBetter ? solid.last : solid.first;
    final worst = lowerIsBetter ? solid.first : solid.last;
    final gap = (agentNum(best[metric.key])! - agentNum(worst[metric.key])!)
        .abs();
    final unit = batchLevel ? 'batch' : 'kloter';
    final gapText = metric.key == 'rendemen' || metric.key == 'topGradeShare'
        ? '${agentNumber(gap, 1)} poin'
        : metric.format(gap);
    return 'Selisih $gapText antara ${best['label']} (${metric.format(agentNum(best[metric.key])!)}, '
        '${best[batchLevel ? 'batches' : 'lots']} $unit) dan ${worst['label']} '
        '(${metric.format(agentNum(worst[metric.key])!)}, ${worst[batchLevel ? 'batches' : 'lots']} $unit). '
        'Ini hubungan dalam data, bukan bukti tunggal penyebab.';
  }
}
