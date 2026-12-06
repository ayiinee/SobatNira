import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_insight_tab.dart';
import 'agents_look.dart';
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

/// The owner's Agents tab: a fixed header and three swipeable sections — the analysis tools,
/// the period's insight, and a conversation with SobatNira.
class AgentsPage extends StatefulWidget {
  const AgentsPage({
    required this.backend,
    required this.onNavigate,
    this.onOpenNotifications,
    this.onOpenReview,
    this.onOpenBatch,
    this.initialSection = 0,
    super.key,
  });

  final AgentsBackend backend;
  final ValueChanged<NiraTab> onNavigate;
  final VoidCallback? onOpenNotifications;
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
    final inset = niraPageInset(context);
    final attention = agentAttentionCount(_reportData);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: EdgeInsets.fromLTRB(inset, NiraSpace.sm, inset, 0),
          child: _Header(
            factory: widget.backend.factoryName,
            owner: widget.backend.ownerName,
            onBell: widget.onOpenNotifications,
          ),
        ),
        const SizedBox(height: NiraSpace.md),
        _SectionTabs(controller: _tabs, attention: attention),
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

class _SectionTabs extends StatelessWidget {
  const _SectionTabs({required this.controller, required this.attention});

  final TabController controller;
  final int attention;

  @override
  Widget build(BuildContext context) {
    final label = niraText(NiraType.body, weight: FontWeight.w600);
    return TabBar(
      controller: controller,
      labelColor: niraGreen,
      unselectedLabelColor: agentMutedText,
      labelStyle: label,
      unselectedLabelStyle: label.copyWith(fontWeight: FontWeight.w500),
      labelPadding: const EdgeInsets.symmetric(horizontal: 4),
      indicatorColor: niraGreen,
      indicatorWeight: 3,
      indicatorSize: TabBarIndicatorSize.label,
      dividerColor: agentHairline,
      overlayColor: WidgetStateProperty.resolveWith(
        (states) => states.contains(WidgetState.pressed)
            ? niraGreen.withValues(alpha: .08)
            : Colors.transparent,
      ),
      tabs: [
        const Tab(text: 'Analisis Pintar'),
        Tab(
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Flexible(
                child: Text('Insight Data', overflow: TextOverflow.ellipsis),
              ),
              if (attention > 0) ...[
                const SizedBox(width: 6),
                Container(
                  constraints: const BoxConstraints(minWidth: 20),
                  height: 20,
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  alignment: Alignment.center,
                  decoration: const BoxDecoration(
                    color: niraGold,
                    borderRadius: BorderRadius.all(Radius.circular(10)),
                  ),
                  child: Semantics(
                    label: '$attention temuan perlu perhatian',
                    child: Text(
                      '$attention',
                      style: agentLabel(
                        color: niraGreen,
                      ).copyWith(fontWeight: FontWeight.w600),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
        const Tab(text: 'Tanya AI'),
      ],
    );
  }
}

/// The factory and owner on the Agents green, with the work notifications.
class _Header extends StatelessWidget {
  const _Header({required this.factory, required this.owner, this.onBell});

  final String factory, owner;
  final VoidCallback? onBell;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(8),
    decoration: BoxDecoration(
      color: niraGreen,
      borderRadius: BorderRadius.circular(36),
    ),
    child: Row(
      children: [
        Container(
          padding: const EdgeInsets.all(2),
          decoration: const BoxDecoration(
            color: Colors.white,
            shape: BoxShape.circle,
          ),
          child: ClipOval(
            child: Image.asset(
              'assets/sobatnira/art/profil-demo.png',
              width: 44,
              height: 44,
              fit: BoxFit.cover,
              excludeFromSemantics: true,
            ),
          ),
        ),
        const SizedBox(width: NiraSpace.md),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                factory,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: niraText(
                  NiraType.caption,
                  color: const Color(0xE6FFFFFF),
                ),
              ),
              Text(
                owner,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: niraText(
                  NiraType.section,
                  color: Colors.white,
                  weight: FontWeight.w600,
                ),
              ),
            ],
          ),
        ),
        if (onBell case final openNotifications?)
          Semantics(
            button: true,
            label: 'Notifikasi pekerjaan',
            child: Material(
              color: Colors.white,
              shape: const CircleBorder(),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: openNotifications,
                child: const SizedBox.square(
                  dimension: 44,
                  child: Center(child: NiraIcon('bell', 20, color: niraGreen)),
                ),
              ),
            ),
          ),
      ],
    ),
  );
}
