import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_charts.dart';
import 'agents_look.dart';
import 'agents_widgets.dart';

/// "Insight Data": the period's briefing, the cane-to-sugar chain, key figures, findings and targets.
class InsightTab extends StatelessWidget {
  const InsightTab({
    required this.period,
    required this.report,
    required this.onPeriod,
    required this.onRetry,
    required this.onFinding,
    required this.onSimulate,
    required this.onTraceLot,
    required this.onTargets,
    super.key,
  });

  final AgentPeriod period;
  final Future<Json> report;
  final ValueChanged<AgentPeriod> onPeriod;
  final VoidCallback onRetry, onTargets;
  final void Function(Json finding, Json report) onFinding;
  final ValueChanged<Json> onSimulate, onTraceLot;

  @override
  Widget build(BuildContext context) {
    final inset = niraPageInset(context);
    return FutureBuilder<Json>(
      future: report,
      builder: (context, snapshot) {
        final data = snapshot.data;
        return ListView(
          key: const PageStorageKey('agents-insight'),
          padding: EdgeInsets.fromLTRB(inset, NiraSpace.lg, inset, 40),
          children: [
            const AgentBanner(
              mascot: AgentMascot.presenting,
              title: 'Insight Data',
              subtitle:
                  'Apa yang berubah di pabrik, berapa nilainya, dan dari kloter mana asalnya',
            ),
            const SizedBox(height: NiraSpace.lg),
            AgentChips<AgentPeriod>(
              semanticsLabel: 'Periode ringkasan',
              options: [for (final p in agentPeriods()) (p, p.label)],
              selected: period,
              onSelected: onPeriod,
            ),
            const SizedBox(height: NiraSpace.xl),
            if (snapshot.hasError)
              AgentState.fromError(snapshot.error!, onRetry)
            else if (data == null)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 48),
                child: AgentState.loading(label: 'Menghitung ringkasan…'),
              )
            else
              for (final (i, section) in [
                _Briefing(report: data),
                if (data['data_status'] != 'no_data') ...[
                  _Flow(report: data),
                  _Stats(report: data),
                ],
                _Findings(
                  report: data,
                  onAction: (finding) => onFinding(finding, data),
                  onSimulate: onSimulate,
                  onTraceLot: onTraceLot,
                ),
                _Targets(report: data, onOpen: onTargets),
              ].indexed)
                Padding(
                  padding: EdgeInsets.only(top: i == 0 ? 0 : 28),
                  child: section,
                ),
          ],
        );
      },
    );
  }
}

/// Number of findings that ask for attention, for the tab badge.
int agentAttentionCount(Json? report) =>
    (report?['findings'] as List? ?? const [])
        .where((f) => (f as Json)['tone'] == 'attention')
        .length;

class _Briefing extends StatelessWidget {
  const _Briefing({required this.report});

  final Json report;

  @override
  Widget build(BuildContext context) {
    final kpis = report['kpis'] as Json;
    final now = kpis['current'] as Json, before = kpis['previous'] as Json;
    final rendemen = agentNum(now['rendemen']);
    final change = agentChange(
      rendemen,
      agentNum(before['rendemen']),
      format: (d) => '${agentNumber(d, 1)} poin',
    );
    final lines = (report['briefing'] as List? ?? const []).cast<String>();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (rendemen != null) ...[
          Text(
            'Rendemen ${(report['period'] as Json)['label']}',
            style: agentLabel(),
          ),
          const SizedBox(height: 4),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              AgentTweenFigure(
                value: rendemen,
                format: (v) => agentPercent(v, 2),
                style: agentFigure(40, weight: FontWeight.w500),
              ),
              const SizedBox(width: NiraSpace.md),
              if (change case final change?)
                Flexible(
                  child: Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: Text(
                      '${change.text}\nvs ${(report['previous'] as Json)['label']}',
                      style: agentLabel(color: change.color),
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: NiraSpace.md),
        ],
        Semantics(
          liveRegion: true,
          child: Text(
            lines.join(' '),
            style: niraText(NiraType.section, height: 1.55),
          ),
        ),
      ],
    );
  }
}

class _Flow extends StatelessWidget {
  const _Flow({required this.report});

  final Json report;

  @override
  Widget build(BuildContext context) {
    final flow = report['flow'] as Json;
    double n(String key) => agentNum(flow[key]) ?? 0;
    return AgentPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const AgentSectionTitle(
            'Rantai rendemen',
            note: 'Dari tebu yang diterima sampai nilai gulanya',
          ),
          FlowRibbon(
            stops: [
              (
                label: 'Tebu',
                value: '${agentNumber(n('receivedCaneKg'))} kg',
                mass: n('receivedCaneKg'),
                money: false,
              ),
              (
                label: 'Nira',
                value: '${agentNumber(n('juiceLiters'))} L',
                mass: n('juiceLiters'),
                money: false,
              ),
              (
                label: 'Gula',
                value: '${agentNumber(n('sugarKg'))} kg',
                mass: n('sugarKg'),
                money: false,
              ),
              (
                label: 'Nilai',
                value: agentRupiah(n('valueRupiah'), short: true),
                mass: 0,
                money: true,
              ),
            ],
          ),
          const SizedBox(height: NiraSpace.sm),
          Text(
            'Margin ${agentRupiah(n('marginRupiah'))} setelah biaya ${agentRupiah(n('costRupiah'))}. '
            '${agentNumber(n('producedLots'))} dari ${agentNumber(n('lots'))} kloter sudah dihitung.',
            style: niraText(NiraType.caption, color: niraLeaf),
          ),
        ],
      ),
    );
  }
}

class _Stats extends StatelessWidget {
  const _Stats({required this.report});

  final Json report;

  @override
  Widget build(BuildContext context) {
    final kpis = report['kpis'] as Json;
    final now = kpis['current'] as Json, before = kpis['previous'] as Json;
    final top = now['topGrade'] as String? ?? 'teratas';
    final stats = [
      AgentStat(
        label: 'Margin per kg gula',
        value: agentNum(now['marginPerKgSugar']),
        format: agentRupiah,
        change: agentChange(
          agentNum(now['marginPerKgSugar']),
          agentNum(before['marginPerKgSugar']),
          format: agentRupiah,
        ),
      ),
      AgentStat(
        label: 'Porsi grade $top',
        value: agentNum(now['topGradeShare']),
        format: (v) => agentPercent(v, 0),
        change: agentChange(
          agentNum(now['topGradeShare']),
          agentNum(before['topGradeShare']),
          format: (d) => '${agentNumber(d, 1)} poin',
        ),
      ),
      AgentStat(
        label: 'Jeda datang ke giling',
        value: agentNum(now['waitHours']),
        format: (v) => '${agentNumber(v, 1)} jam',
        change: agentChange(
          agentNum(now['waitHours']),
          agentNum(before['waitHours']),
          format: (d) => '${agentNumber(d, 1)} jam',
          higherIsBetter: false,
        ),
      ),
    ];
    return LayoutBuilder(
      builder: (context, box) => box.maxWidth < 300
          ? Column(
              children: [
                for (final stat in stats)
                  Padding(
                    padding: const EdgeInsets.only(bottom: NiraSpace.lg),
                    child: SizedBox(width: double.infinity, child: stat),
                  ),
              ],
            )
          : IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final (i, stat) in stats.indexed) ...[
                    if (i > 0)
                      const VerticalDivider(
                        width: NiraSpace.xl,
                        color: agentHairline,
                      ),
                    Expanded(child: stat),
                  ],
                ],
              ),
            ),
    );
  }
}

const _simulatable = {
  'supplier_gap',
  'top_grade_shift',
  'batch_gap',
  'rendemen_change',
  'brix_threshold',
  'wait_effect',
  'target_missed',
};

class _Findings extends StatefulWidget {
  const _Findings({
    required this.report,
    required this.onAction,
    required this.onSimulate,
    required this.onTraceLot,
  });

  final Json report;
  final ValueChanged<Json> onAction, onSimulate, onTraceLot;

  @override
  State<_Findings> createState() => _FindingsState();
}

class _FindingsState extends State<_Findings> {
  bool expanded = false;

  @override
  Widget build(BuildContext context) {
    final report = widget.report;
    final onAction = widget.onAction, onSimulate = widget.onSimulate;
    final onTraceLot = widget.onTraceLot;
    void onExpand() => setState(() => expanded = true);
    final findings = (report['findings'] as List? ?? const []).cast<Json>();
    final lots = (report['lots'] as List? ?? const []).cast<Json>();
    final shown = expanded ? findings : findings.take(4).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AgentSectionTitle(
          'Temuan',
          note: findings.isEmpty
              ? null
              : 'Urut dari dampak rupiah terbesar pada periode ini',
        ),
        if (findings.isEmpty)
          Text(
            'Belum ada pola yang menonjol. Setiap kelompok masih dalam kisaran rata-rata pabrik.',
            style: niraText(NiraType.body, color: niraLeaf),
          )
        else
          AgentPanel(
            padding: const EdgeInsets.symmetric(horizontal: NiraSpace.lg),
            child: Column(
              children: [
                for (final (i, finding) in shown.indexed) ...[
                  if (i > 0) const Divider(height: 1, color: agentHairline),
                  AgentFindingTile(
                    finding: finding,
                    onAction: () => onAction(finding),
                    onSimulate: _simulatable.contains(finding['kind'])
                        ? () => onSimulate(finding)
                        : null,
                    onEvidence: () => showAgentEvidence(
                      context,
                      title: finding['title'] as String,
                      lotIds: (finding['evidence'] as List).cast<String>(),
                      lots: lots,
                      onTrace: onTraceLot,
                    ),
                  ),
                ],
              ],
            ),
          ),
        if (!expanded && findings.length > shown.length)
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: onExpand,
              child: Text(
                'Tampilkan ${findings.length - shown.length} temuan lain',
              ),
            ),
          ),
      ],
    );
  }
}

class _Targets extends StatelessWidget {
  const _Targets({required this.report, required this.onOpen});

  final Json report;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final targets = (report['targets'] as List? ?? const []).cast<Json>();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AgentSectionTitle(
          'Target',
          trailing: TextButton(
            onPressed: onOpen,
            child: Text(targets.isEmpty ? 'Tetapkan target' : 'Ubah'),
          ),
        ),
        if (targets.isEmpty)
          Text(
            'Tetapkan target rendemen atau porsi grade, lalu Agents menandai saat hasil menyimpang.',
            style: niraText(NiraType.body, color: niraLeaf),
          )
        else
          for (final target in targets)
            Padding(
              padding: const EdgeInsets.only(bottom: NiraSpace.md),
              child: AgentTargetBar(target: target),
            ),
      ],
    );
  }
}
