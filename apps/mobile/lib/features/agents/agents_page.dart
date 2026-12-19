import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_insight_tab.dart';
import 'agents_tools_tab.dart';
import 'agents_widgets.dart';
import 'analisis_produksi_page.dart';
import 'laporan_agents_page.dart';
import 'pantau_nota_page.dart';
import 'pola_page.dart';
import 'simulasi_page.dart';
import 'tanya_ai_page.dart';
import 'target_page.dart';
import 'telusuri_produksi_page.dart';

/// The owner's Agents tab: three swipeable sections — the analysis tools,
/// the period's insight, and a conversation with SobatNira.
class AgentsPage extends StatefulWidget {
  const AgentsPage({
    required this.backend,
    required this.onNavigate,
    this.onOpenReview,
    this.onOpenBatch,
    this.initialSection = 0,
    super.key,
  });

  final AgentsBackend backend;
  final ValueChanged<NiraTab> onNavigate;
  final ValueChanged<String>? onOpenReview;
  final void Function(String batchId, String? code)? onOpenBatch;

  /// 0 Analisis Pintar, 1 Insight Data, 2 Tanya AI.
  final int initialSection;

  @override
  State<AgentsPage> createState() => _AgentsPageState();
}

class _AgentsPageState extends State<AgentsPage>
    with SingleTickerProviderStateMixin {
  late final _tabs = TabController(
    length: 3,
    vsync: this,
    initialIndex: widget.initialSection,
  );
  AgentPeriod _period = AgentPeriod.lastDays(30);
  late Future<Json> _report = _load();
  Json? _reportData;
  Json? _attention;

  @override
  void initState() {
    super.initState();
    _loadAttention();
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  Future<Json> _load() {
    final future = widget.backend.insights(_period);
    future.then((data) {
      if (mounted) setState(() => _reportData = data);
    }, onError: (_) {});
    return future;
  }

  Future<void> _loadAttention() async {
    try {
      final reply = await widget.backend.capability('get_document_attention', {
        ...AgentPeriod.lastDays(7).json,
        'status': 'HELD',
      });
      if (mounted) setState(() => _attention = reply);
    } catch (_) {
      // The count is optional; without it the tool card shows no badge.
    }
  }

  void _setPeriod(AgentPeriod period) => setState(() {
    _period = period;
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

  List<AgentTool> get _tools {
    final held = _attention?['result']?['matching'] as int? ?? 0;
    return [
      (
        mascot: AgentMascot.thinking,
        title: 'Pola dan Penyebab',
        subtitle: 'Bandingkan pemasok, brix, jeda giling, wajan, dan chef',
        action: 'Cari polanya',
        badge: null,
        onTap: () => _open(_pola('supplier', 'rendemen')),
      ),
      (
        mascot: AgentMascot.sprout,
        title: 'Simulasi',
        subtitle: 'Hitung dampak keputusan sebelum dijalankan',
        action: 'Coba simulasi',
        badge: null,
        onTap: () => _open(_simulasi()),
      ),
      (
        mascot: AgentMascot.thumbsUp,
        title: 'Target',
        subtitle: 'Tetapkan dan pantau rendemen serta grade',
        action: 'Atur target',
        badge: null,
        onTap: () => _open(_targets()),
      ),
      (
        mascot: AgentMascot.trace,
        title: 'Telusuri Produksi',
        subtitle: 'Lacak asal tebu hingga tiap batchnya',
        action: 'Telusuri',
        badge: null,
        onTap: () => _open(_trace()),
      ),
      (
        mascot: AgentMascot.nota,
        title: 'Pantau Nota',
        subtitle: 'Lihat nota masuk dan yang perlu ditinjau',
        action: 'Lihat nota',
        badge: held > 0 ? '$held' : null,
        onTap: () => _open(_nota()),
      ),
      (
        mascot: AgentMascot.analysis,
        title: 'Analisis Grade',
        subtitle: 'Bandingkan hasil gula per grade antar periode',
        action: 'Bandingkan grade',
        badge: null,
        onTap: () => _open(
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
      ),
      (
        mascot: AgentMascot.report,
        title: 'Laporan',
        subtitle: 'Buat rekap, PDF, dan XLSX',
        action: 'Buat laporan',
        badge: null,
        onTap: () => _open(
          LaporanAgentsPage(
            backend: widget.backend,
            onNavigate: widget.onNavigate,
          ),
        ),
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final attention = agentAttentionCount(_reportData);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ListenableBuilder(
          listenable: _tabs,
          builder: (context, _) => NiraTabs(
            labels: const ['Analisis Pintar', 'Insight Data', 'Tanya AI'],
            selected: _tabs.index,
            height: NiraTabs.primaryHeight,
            inset: NiraTabs.primaryInset,
            badgeIndex: attention > 0 ? 1 : null,
            badgeCount: attention,
            badgeDescription: 'temuan perlu perhatian',
            onSelected: _tabs.animateTo,
          ),
        ),
        Expanded(
          child: TabBarView(
            controller: _tabs,
            children: [
              ToolsTab(tools: _tools),
              InsightTab(
                period: _period,
                report: _report,
                onPeriod: _setPeriod,
                onRetry: () => setState(() => _report = _load()),
                onFinding: _runFinding,
                onSimulate: (finding) => _open(
                  _simulasi(_simulationFocus(finding['kind'] as String?)),
                ),
                onTraceLot: (lot) =>
                    _open(_trace(search: lot['code'] as String?)),
                onTargets: () => _open(_targets()),
              ),
              TanyaAiTab(
                backend: widget.backend,
                period: _period,
                onPeriod: _setPeriod,
                onAction: _tanyaAction,
              ),
            ],
          ),
        ),
      ],
    );
  }
}
