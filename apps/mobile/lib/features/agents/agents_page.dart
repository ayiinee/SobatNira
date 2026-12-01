import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_charts.dart';
import 'agents_look.dart';
import 'agents_widgets.dart';
import 'analisis_produksi_page.dart';
import 'laporan_agents_page.dart';
import 'pantau_nota_page.dart';
import 'pola_page.dart';
import 'simulasi_page.dart';
import 'tanya_panel.dart';
import 'target_page.dart';
import 'telusuri_produksi_page.dart';

/// The owner's workroom: what changed, what it is worth, and where to look next.
class AgentsPage extends StatefulWidget {
  const AgentsPage({
    required this.backend,
    required this.onNavigate,
    this.onOpenNotifications,
    this.onOpenReview,
    this.onOpenBatch,
    super.key,
  });

  final AgentsBackend backend;
  final ValueChanged<NiraTab> onNavigate;
  final VoidCallback? onOpenNotifications;
  final ValueChanged<String>? onOpenReview;
  final void Function(String batchId, String? code)? onOpenBatch;

  @override
  State<AgentsPage> createState() => _AgentsPageState();
}

class _AgentsPageState extends State<AgentsPage>
    with SingleTickerProviderStateMixin {
  // One entrance per app session; coming back to the tab does not replay it.
  static bool _introduced = false;
  late final _intro = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 700),
    value: _introduced ? 1 : 0,
  );
  AgentPeriod _period = AgentPeriod.lastDays(30);
  late Future<Json> _report = _load();
  Json? _attention;
  bool _allFindings = false;

  @override
  void initState() {
    super.initState();
    _loadAttention();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _introduced) return;
      _introduced = true;
      if (MediaQuery.disableAnimationsOf(context)) {
        _intro.value = 1;
      } else {
        _intro.forward();
      }
    });
  }

  @override
  void dispose() {
    _intro.dispose();
    super.dispose();
  }

  Future<Json> _load() => widget.backend.insights(_period);

  Future<void> _loadAttention() async {
    try {
      final reply = await widget.backend.capability('get_document_attention', {
        ...AgentPeriod.lastDays(7).json,
        'status': 'HELD',
      });
      if (mounted) setState(() => _attention = reply);
    } catch (_) {
      // The count is optional; without it the tool row shows no badge.
    }
  }

  void _setPeriod(AgentPeriod period) => setState(() {
    _period = period;
    _allFindings = false;
    _report = _load();
  });

  Future<void> _open(Widget page) => Navigator.of(context)
      .push(MaterialPageRoute<void>(builder: (_) => page))
      .then((_) {
        if (!mounted) return;
        _loadAttention();
        setState(() => _report = _load());
      });

  PantauNotaPage _nota() => PantauNotaPage(
    backend: widget.backend,
    onNavigate: widget.onNavigate,
    onOpenReview: widget.onOpenReview,
    initialPeriod: AgentPeriod.lastDays(7),
    initialStatus: 'HELD',
  );

  Widget _trace({String? search}) => TelusuriProduksiPage(
    backend: widget.backend,
    onNavigate: widget.onNavigate,
    onOpenBatch: widget.onOpenBatch,
    initialSearch: search,
  );

  Widget _pola(String dimension, String metric) => PolaPage(
    backend: widget.backend,
    onNavigate: widget.onNavigate,
    period: _period,
    initialDimension: dimension,
    initialMetric: metric,
    onTraceLot: (lot) => _open(_trace(search: lot['code'] as String?)),
  );

  SimulasiPage _simulasi([String? focus]) => SimulasiPage(
    backend: widget.backend,
    onNavigate: widget.onNavigate,
    period: _period,
    focus: focus,
  );

  TargetPage _targets() => TargetPage(
    backend: widget.backend,
    onNavigate: widget.onNavigate,
    period: _period,
  );

  void _runFinding(Json finding, Json report) {
    final action = finding['action'] as Json? ?? const {};
    switch (action['type']) {
      case 'pola':
        _open(_pola(action['dimension'] as String, action['metric'] as String));
      case 'lot':
        final lot = (report['lots'] as List).cast<Json>().where(
          (l) => l['id'] == action['lotId'],
        );
        _open(_trace(search: lot.firstOrNull?['code'] as String?));
      case 'target':
        _open(_targets());
      default:
        _open(_nota());
    }
  }

  static String? _simulationFocus(String? kind) => switch (kind) {
    'supplier_gap' => 'supplier',
    'top_grade_shift' || 'batch_gap' => 'grade',
    'rendemen_change' ||
    'brix_threshold' ||
    'wait_effect' ||
    'target_missed' => 'rendemen',
    _ => null,
  };

  bool _tanyaAction(Json action) {
    final args = action['args'] as Json? ?? const {};
    switch (action['type']) {
      case 'open_pola':
        _open(_pola(args['dimension'] as String, args['metric'] as String));
      case 'open_lot':
        _open(_trace());
      case 'open_target':
        _open(_targets());
      case 'open_nota':
        _open(_nota());
      default:
        return false;
    }
    return true;
  }

  @override
  Widget build(BuildContext context) {
    final inset = niraPageInset(context);
    return FutureBuilder<Json>(
      future: _report,
      builder: (context, snapshot) {
        final report = snapshot.data;
        final sections = <Widget>[
          _Header(
            factory: widget.backend.factoryName,
            owner: widget.backend.ownerName,
            onBell: widget.onOpenNotifications,
          ),
          AgentChips<AgentPeriod>(
            semanticsLabel: 'Periode ringkasan',
            options: [
              for (final p in [
                AgentPeriod.lastDays(7),
                AgentPeriod.lastDays(30),
                AgentPeriod.month(0),
                AgentPeriod.month(-1),
              ])
                (p, p.label),
            ],
            selected: _period,
            onSelected: _setPeriod,
          ),
          if (snapshot.hasError)
            AgentState.fromError(
              snapshot.error!,
              () => setState(() => _report = _load()),
            )
          else if (report == null)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 48),
              child: AgentState.loading(label: 'Menghitung ringkasan…'),
            )
          else ...[
            _Briefing(report: report),
            if (report['data_status'] != 'no_data') ...[
              _Flow(report: report),
              _Stats(report: report),
            ],
            _Findings(
              report: report,
              expanded: _allFindings,
              onExpand: () => setState(() => _allFindings = true),
              onAction: (finding) => _runFinding(finding, report),
              onSimulate: (finding) => _open(
                _simulasi(_simulationFocus(finding['kind'] as String?)),
              ),
              onTraceLot: (lot) =>
                  _open(_trace(search: lot['code'] as String?)),
            ),
            _Targets(report: report, onOpen: () => _open(_targets())),
          ],
          TanyaPanel(
            backend: widget.backend,
            page: 'insight',
            requestContext: () => {'period': _period.json},
            onAction: _tanyaAction,
          ),
          _Tools(
            held: _attention?['result']?['matching'] as int? ?? 0,
            onPola: () => _open(_pola('supplier', 'rendemen')),
            onSimulasi: () => _open(_simulasi()),
            onTarget: () => _open(_targets()),
            onTrace: () => _open(_trace()),
            onNota: () => _open(_nota()),
            onAnalisis: () => _open(
              AnalisisProduksiPage(
                backend: widget.backend,
                onNavigate: widget.onNavigate,
                onOpenReport: (period) => _open(
                  LaporanAgentsPage(
                    backend: widget.backend,
                    onNavigate: widget.onNavigate,
                    initialPeriod: period,
                  ),
                ),
              ),
            ),
            onLaporan: () => _open(
              LaporanAgentsPage(
                backend: widget.backend,
                onNavigate: widget.onNavigate,
              ),
            ),
          ),
        ];
        return ListView(
          key: const PageStorageKey('agents-hub'),
          padding: EdgeInsets.fromLTRB(inset, NiraSpace.md, inset, 40),
          children: [
            for (final (i, section) in sections.indexed)
              Padding(
                padding: EdgeInsets.only(top: i == 0 ? 0 : 28),
                child: _Entrance(animation: _intro, index: i, child: section),
              ),
          ],
        );
      },
    );
  }
}

/// The single load sequence: each section fades and rises a few pixels, in reading order.
class _Entrance extends StatelessWidget {
  const _Entrance({
    required this.animation,
    required this.index,
    required this.child,
  });

  final Animation<double> animation;
  final int index;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final start = (index * .08).clamp(0.0, .5);
    final curved = CurvedAnimation(
      parent: animation,
      curve: Interval(
        start,
        (start + .5).clamp(0, 1),
        curve: Curves.easeOutCubic,
      ),
    );
    return FadeTransition(
      opacity: curved,
      child: SlideTransition(
        position: Tween(
          begin: const Offset(0, .03),
          end: Offset.zero,
        ).animate(curved),
        child: child,
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.factory, required this.owner, this.onBell});

  final String factory, owner;
  final VoidCallback? onBell;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Expanded(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              factory,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: niraText(NiraType.title, weight: FontWeight.w600),
            ),
            const SizedBox(height: 2),
            Text('Ruang kendali $owner', style: agentLabel()),
          ],
        ),
      ),
      IconButton(
        tooltip: 'Notifikasi pekerjaan',
        onPressed: onBell ?? () => showUnavailable(context),
        style: IconButton.styleFrom(
          backgroundColor: Colors.white,
          side: const BorderSide(color: agentHairline),
          fixedSize: const Size.square(44),
        ),
        icon: const NiraIcon('bell', 20, color: niraGreen),
      ),
    ],
  );
}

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

class _Findings extends StatelessWidget {
  const _Findings({
    required this.report,
    required this.expanded,
    required this.onExpand,
    required this.onAction,
    required this.onSimulate,
    required this.onTraceLot,
  });

  final Json report;
  final bool expanded;
  final VoidCallback onExpand;
  final ValueChanged<Json> onAction, onSimulate, onTraceLot;

  @override
  Widget build(BuildContext context) {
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

class _Tools extends StatelessWidget {
  const _Tools({
    required this.held,
    required this.onPola,
    required this.onSimulasi,
    required this.onTarget,
    required this.onTrace,
    required this.onNota,
    required this.onAnalisis,
    required this.onLaporan,
  });

  final int held;
  final VoidCallback onPola,
      onSimulasi,
      onTarget,
      onTrace,
      onNota,
      onAnalisis,
      onLaporan;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const AgentSectionTitle('Alat analisis'),
      AgentToolRow(
        mascot: AgentMascot.analysis,
        title: 'Pola dan penyebab',
        subtitle: 'Bandingkan pemasok, brix, jeda giling, wajan, dan chef',
        onTap: onPola,
      ),
      AgentToolRow(
        mascot: AgentMascot.report,
        title: 'Simulasi',
        subtitle: 'Hitung dampak keputusan sebelum dijalankan',
        onTap: onSimulasi,
      ),
      AgentToolRow(
        mascot: AgentMascot.analysis,
        title: 'Target',
        subtitle: 'Tetapkan dan pantau rendemen serta grade',
        onTap: onTarget,
      ),
      AgentToolRow(
        mascot: AgentMascot.trace,
        title: 'Telusuri produksi',
        subtitle: 'Dari tebu datang sampai tiap batch',
        onTap: onTrace,
      ),
      AgentToolRow(
        mascot: AgentMascot.nota,
        title: 'Pantau nota',
        subtitle: 'Nota masuk dan yang perlu ditinjau',
        badge: held > 0 ? '$held tertahan' : null,
        onTap: onNota,
      ),
      AgentToolRow(
        mascot: AgentMascot.analysis,
        title: 'Analisis grade',
        subtitle: 'Bandingkan hasil gula per grade antar periode',
        onTap: onAnalisis,
      ),
      AgentToolRow(
        mascot: AgentMascot.report,
        title: 'Laporan',
        subtitle: 'Rekap, PDF, dan XLSX',
        onTap: onLaporan,
      ),
    ],
  );
}
