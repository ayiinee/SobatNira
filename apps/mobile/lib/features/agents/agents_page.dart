import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_widgets.dart';
import 'analisis_produksi_page.dart';
import 'laporan_agents_page.dart';
import 'pantau_nota_page.dart';
import 'telusuri_produksi_page.dart';

/// Owner landing page of the Agents tab: a header, an optional attention card and four agents.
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
  // One entrance sequence per app session; returning to the tab should not replay it.
  static bool _introduced = false;
  late final _intro = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 900),
    value: _introduced ? 1 : 0,
  );
  AgentPeriod _period = AgentPeriod.lastDays(7);
  Json? _attention;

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

  // The tab stays alive, so the count is reloaded after every agent page closes, on a fresh window.
  Future<void> _loadAttention() async {
    final period = AgentPeriod.lastDays(7);
    try {
      final reply = await widget.backend.capability('get_document_attention', {
        ...period.json,
        'status': 'HELD',
      });
      if (mounted) {
        setState(() {
          _period = period;
          _attention = reply;
        });
      }
    } catch (_) {
      // The card is optional: without a provable count the page shows only the agents.
    }
  }

  void _open(Widget page) => Navigator.of(context)
      .push(MaterialPageRoute<void>(builder: (_) => page))
      .then((_) => _loadAttention());

  PantauNotaPage _nota({String? issueCode}) => PantauNotaPage(
    backend: widget.backend,
    onNavigate: widget.onNavigate,
    onOpenReview: widget.onOpenReview,
    initialPeriod: _period,
    initialStatus: 'HELD',
    initialIssueCode: issueCode,
  );

  @override
  Widget build(BuildContext context) {
    final inset = niraPageInset(context);
    final agents = [
      (
        AgentMascot.nota,
        'Pantau Nota',
        'Lihat nota masuk dan yang perlu ditinjau',
        () => _open(_nota()),
      ),
      (
        AgentMascot.trace,
        'Telusuri Produksi',
        'Lacak asal tebu hingga tiap batchnya',
        () => _open(
          TelusuriProduksiPage(
            backend: widget.backend,
            onNavigate: widget.onNavigate,
            onOpenBatch: widget.onOpenBatch,
          ),
        ),
      ),
      (
        AgentMascot.analysis,
        'Analisis Produksi',
        'Bandingkan hasil dan distribusi tebu',
        () => _open(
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
        AgentMascot.report,
        'Laporan',
        'Buat rekap, PDF, dan XLSX',
        () => _open(
          LaporanAgentsPage(
            backend: widget.backend,
            onNavigate: widget.onNavigate,
          ),
        ),
      ),
    ];
    final held = _attention?['result']?['matching'] as int? ?? 0;
    return ListView(
      key: const PageStorageKey('agents-hub'),
      padding: EdgeInsets.fromLTRB(inset, 0, inset, NiraSpace.xl),
      children: [
        _Staggered(
          animation: _intro,
          index: 0,
          child: _Header(
            factory: widget.backend.factoryName,
            owner: widget.backend.ownerName,
            onBell: widget.onOpenNotifications,
          ),
        ),
        AnimatedSize(
          duration: agentMotion(context, 320),
          curve: Curves.easeOutCubic,
          child: held > 0
              ? Padding(
                  padding: const EdgeInsets.only(top: NiraSpace.lg),
                  child: _AttentionCard(
                    count: held,
                    reasons: (_attention!['result']['byReason'] as List)
                        .cast<Json>(),
                    period: _period,
                    onOpen: () => _open(_nota()),
                  ),
                )
              : const SizedBox(width: double.infinity),
        ),
        for (final (i, (mascot, title, subtitle, onTap)) in agents.indexed)
          Padding(
            padding: const EdgeInsets.only(top: 22),
            child: _Staggered(
              animation: _intro,
              index: i + 1,
              child: _AgentBanner(
                mascot: mascot,
                title: title,
                subtitle: subtitle,
                green: i.isOdd,
                onTap: onTap,
              ),
            ),
          ),
      ],
    );
  }
}

/// Fades and lifts one item of the entrance sequence in order.
class _Staggered extends StatelessWidget {
  const _Staggered({
    required this.animation,
    required this.index,
    required this.child,
  });

  final Animation<double> animation;
  final int index;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final start = (index * .12).clamp(0.0, .6);
    final curved = CurvedAnimation(
      parent: animation,
      curve: Interval(
        start,
        (start + .45).clamp(0.0, 1.0),
        curve: Curves.easeOutCubic,
      ),
    );
    return FadeTransition(
      opacity: curved,
      child: SlideTransition(
        position: Tween(
          begin: const Offset(0, .08),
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
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.fromLTRB(10, 10, 10, 10),
    decoration: BoxDecoration(
      color: niraGreen,
      borderRadius: BorderRadius.circular(40),
      boxShadow: const [
        BoxShadow(
          color: Color(0x33174B35),
          blurRadius: 10,
          offset: Offset(0, 4),
        ),
      ],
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
              width: 46,
              height: 46,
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
                style: niraText(NiraType.body, color: Colors.white),
              ),
              Text(
                owner,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: niraText(
                  NiraType.title,
                  color: Colors.white,
                  weight: FontWeight.w600,
                ),
              ),
            ],
          ),
        ),
        if (onBell case final open?)
          Semantics(
            button: true,
            label: 'Notifikasi pekerjaan',
            child: Material(
              color: Colors.white,
              shape: const CircleBorder(),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: open,
                child: const SizedBox.square(
                  dimension: 50,
                  child: Center(child: NiraIcon('bell', 24, color: niraGreen)),
                ),
              ),
            ),
          ),
      ],
    ),
  );
}

class _AttentionCard extends StatelessWidget {
  const _AttentionCard({
    required this.count,
    required this.reasons,
    required this.period,
    required this.onOpen,
  });

  final int count;
  final List<Json> reasons;
  final AgentPeriod period;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) => Material(
    color: agentGoldWash,
    borderRadius: BorderRadius.circular(niraRadius),
    child: InkWell(
      borderRadius: BorderRadius.circular(niraRadius),
      onTap: onOpen,
      child: Container(
        padding: const EdgeInsets.all(NiraSpace.lg),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(niraRadius),
          border: const Border(left: BorderSide(color: niraGold, width: 5)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Perlu perhatian',
              style: niraText(
                NiraType.caption,
                color: niraOchre,
                weight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: NiraSpace.xs),
            Text(
              '$count nota belum disahkan pada ${period.label.toLowerCase()}',
              style: niraText(NiraType.section, weight: FontWeight.w700),
            ),
            if (reasons.isNotEmpty) ...[
              const SizedBox(height: NiraSpace.xs),
              Text(
                [
                  for (final r in reasons.take(2))
                    '${agentReasonLabel(r['code'] as String)} (${r['count']})',
                ].join(', '),
                style: niraText(NiraType.caption, color: niraLeaf),
              ),
            ],
            const SizedBox(height: NiraSpace.md),
            Align(
              alignment: Alignment.centerLeft,
              child: FilledButton(
                onPressed: onOpen,
                style: FilledButton.styleFrom(minimumSize: const Size(0, 40)),
                child: Text('Lihat $count nota'),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

/// One agent: the whole card is the target. White cards carry the mascot on the left,
/// green cards on the right, alternating down the page.
class _AgentBanner extends StatefulWidget {
  const _AgentBanner({
    required this.mascot,
    required this.title,
    required this.subtitle,
    required this.green,
    required this.onTap,
  });

  final AgentMascot mascot;
  final String title, subtitle;
  final bool green;
  final VoidCallback onTap;

  @override
  State<_AgentBanner> createState() => _AgentBannerState();
}

class _AgentBannerState extends State<_AgentBanner> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final green = widget.green;
    final foreground = green ? Colors.white : niraGreen;
    final mascot = AnimatedSlide(
      offset: _pressed ? const Offset(0, -.05) : Offset.zero,
      duration: agentMotion(context, 160),
      curve: Curves.easeOutCubic,
      child: Image.asset(
        widget.mascot.path,
        width: 118,
        height: 118,
        excludeFromSemantics: true,
      ),
    );
    final copy = Expanded(
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          green ? NiraSpace.lg : NiraSpace.sm,
          18,
          green ? NiraSpace.sm : NiraSpace.lg,
          18,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              widget.title,
              style: niraText(
                NiraType.metric,
                color: foreground,
                weight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 2),
            Text(
              widget.subtitle,
              style: niraText(NiraType.caption, color: foreground),
            ),
            const SizedBox(height: NiraSpace.md),
            ExcludeSemantics(
              child: Container(
                height: 36,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: green ? Colors.white : niraGreen,
                  borderRadius: BorderRadius.circular(niraRadius),
                ),
                child: Text(
                  'Klik untuk Telusuri',
                  style: niraText(
                    NiraType.body,
                    color: green ? niraGreen : Colors.white,
                    weight: FontWeight.w700,
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
    return Semantics(
      button: true,
      label: '${widget.title}. ${widget.subtitle}',
      excludeSemantics: true,
      child: GestureDetector(
        onTapDown: (_) => setState(() => _pressed = true),
        onTapCancel: () => setState(() => _pressed = false),
        onTapUp: (_) => setState(() => _pressed = false),
        onTap: widget.onTap,
        child: AnimatedScale(
          scale: _pressed ? .98 : 1,
          duration: agentMotion(context, 160),
          curve: Curves.easeOutCubic,
          child: Container(
            decoration: BoxDecoration(
              color: green ? niraGreen : Colors.white,
              borderRadius: BorderRadius.circular(niraRadius),
              border: green ? null : Border.all(color: niraGreen, width: 1.6),
              boxShadow: const [niraShadow],
            ),
            child: Row(
              children: green
                  ? [
                      copy,
                      Padding(
                        padding: const EdgeInsets.only(right: 4),
                        child: mascot,
                      ),
                    ]
                  : [
                      Padding(
                        padding: const EdgeInsets.only(left: 6),
                        child: mascot,
                      ),
                      copy,
                    ],
            ),
          ),
        ),
      ),
    );
  }
}
