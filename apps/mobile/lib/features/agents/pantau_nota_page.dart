import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../kloter/demo_production.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_widgets.dart';
import 'nota_detail_page.dart';
import 'tanya_panel.dart';

typedef _Filters = ({
  AgentPeriod period,
  String? status,
  String? type,
  String? reason,
});

/// Pantau Nota: which notes are held, the reason recorded on the active revision, and where
/// to check it. OCR status, operator confirmation and approval stay separate.
class PantauNotaPage extends StatefulWidget {
  const PantauNotaPage({
    required this.backend,
    required this.onNavigate,
    this.onOpenReview,
    this.initialPeriod,
    this.initialStatus = 'HELD',
    this.initialIssueCode,
    super.key,
  });

  final AgentsBackend backend;
  final ValueChanged<NiraTab> onNavigate;
  final ValueChanged<String>? onOpenReview;
  final AgentPeriod? initialPeriod;
  final String? initialStatus;
  final String? initialIssueCode;

  @override
  State<PantauNotaPage> createState() => _PantauNotaPageState();
}

class _PantauNotaPageState extends State<PantauNotaPage> {
  late _Filters _filters = (
    period: widget.initialPeriod ?? AgentPeriod.lastDays(7),
    status: widget.initialStatus,
    type: null,
    reason: widget.initialIssueCode,
  );
  final _history = <_Filters>[];
  Json? _data;
  final _items = <Json>[];
  Object? _error;
  bool _loading = true, _more = false;
  int _token = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool append = false}) async {
    final token = ++_token;
    setState(() {
      if (append) {
        _more = true;
      } else {
        _loading = true;
        _error = null;
      }
    });
    try {
      final f = _filters;
      final reply = await widget.backend.capability('get_document_attention', {
        ...f.period.json,
        'status': ?f.status,
        'documentType': ?f.type,
        'issueCode': ?f.reason,
        if (append) 'offset': '${_items.length}',
      });
      if (!mounted || token != _token) return;
      setState(() {
        _data = reply;
        if (!append) _items.clear();
        _items.addAll((reply['result']['items'] as List).cast<Json>());
      });
    } catch (error) {
      if (mounted && token == _token) setState(() => _error = error);
    } finally {
      if (mounted && token == _token) setState(() => _loading = _more = false);
    }
  }

  void _apply(_Filters next, {bool remember = false}) {
    if (next == _filters) return;
    if (remember) _history.add(_filters);
    _filters = next;
    _load();
  }

  VoidCallback? _resolveAction(Json action) {
    final args = (action['args'] as Json?) ?? const {};
    switch (action['type']) {
      case 'filter_status':
        return () => _apply((
          period: _filters.period,
          status: args['status'] as String?,
          type: _filters.type,
          reason: null,
        ), remember: true);
      case 'filter_reason':
        return () => _apply((
          period: _filters.period,
          status: 'HELD',
          type: _filters.type,
          reason: args['issueCode'] as String?,
        ), remember: true);
      case 'open_review':
        final open = widget.onOpenReview;
        final task = args['taskId'];
        return open == null || task is! String ? null : () => open(task);
      default:
        return null;
    }
  }

  void _undo() {
    if (_history.isEmpty) return;
    _filters = _history.removeLast();
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final inset = niraPageInset(context);
    final f = _filters;
    final result = _data?['result'] as Json?;
    final matching = result?['matching'] as int? ?? 0;
    final reasons = (result?['byReason'] as List? ?? const []).cast<Json>();
    return AgentPageFrame(
      title: 'Pantau Nota',
      mascot: AgentMascot.nota,
      onNavigate: widget.onNavigate,
      body: ListView(
        padding: EdgeInsets.fromLTRB(inset, NiraSpace.sm, inset, NiraSpace.xl),
        children: [
          AgentPeriodBar(
            value: f.period,
            onChanged: (p) => _apply((
              period: p,
              status: f.status,
              type: f.type,
              reason: f.reason,
            )),
          ),
          const SizedBox(height: NiraSpace.md),
          AgentChips<String?>(
            semanticsLabel: 'Status nota',
            options: [
              for (final s in [
                'HELD',
                'MANUAL_REVIEW_REQUIRED',
                'PENDING_VALIDATION',
                'RETURNED_FOR_CORRECTION',
                'VALIDATED',
              ])
                (s, agentStatusLabels[s]!),
              (null, 'Semua status'),
            ],
            selected: f.status,
            onSelected: (s) => _apply((
              period: f.period,
              status: s,
              type: f.type,
              reason: s == 'VALIDATED' ? null : f.reason,
            )),
          ),
          const SizedBox(height: NiraSpace.sm),
          AgentChips<String?>(
            semanticsLabel: 'Jenis nota',
            options: const [
              (null, 'Semua jenis'),
              ('TRUCK_ARRIVAL_NOTE', 'Nota truk'),
              ('PRODUCTION_NOTE', 'Nota produksi'),
            ],
            selected: f.type,
            onSelected: (t) => _apply((
              period: f.period,
              status: f.status,
              type: t,
              reason: f.reason,
            )),
          ),
          const SizedBox(height: NiraSpace.lg),
          _Count(
            count: _loading && _data == null ? null : matching,
            status: f.status,
            reason: f.reason,
          ),
          if (reasons.isNotEmpty) ...[
            const SizedBox(height: NiraSpace.sm),
            Wrap(
              spacing: NiraSpace.sm,
              runSpacing: NiraSpace.sm,
              children: [
                for (final r in reasons)
                  FilterChip(
                    selected: f.reason == r['code'],
                    showCheckmark: true,
                    checkmarkColor: niraGreen,
                    selectedColor: agentSage,
                    backgroundColor: Colors.white,
                    side: BorderSide(
                      color: f.reason == r['code'] ? niraGreen : niraLine,
                    ),
                    label: Text(
                      '${agentReasonLabel(r['code'] as String)} (${r['count']})',
                    ),
                    labelStyle: niraText(
                      NiraType.caption,
                      weight: FontWeight.w600,
                    ),
                    onSelected: (on) => _apply((
                      period: f.period,
                      status: f.status == 'VALIDATED' ? 'HELD' : f.status,
                      type: f.type,
                      reason: on ? r['code'] as String : null,
                    ), remember: true),
                  ),
              ],
            ),
          ],
          const SizedBox(height: NiraSpace.md),
          AnimatedSwitcher(duration: agentMotion(context, 220), child: _list()),
          const SizedBox(height: NiraSpace.lg),
          TanyaPanel(
            key: ValueKey(f.period),
            backend: widget.backend,
            page: 'nota',
            requestContext: () => {'period': _filters.period.json},
            resolveAction: _resolveAction,
            canUndo: _history.isNotEmpty,
            onUndo: _undo,
          ),
        ],
      ),
    );
  }

  Widget _list() {
    if (_error case final error?) {
      return KeyedSubtree(
        key: const ValueKey('error'),
        child: AgentState.fromError(error, _load),
      );
    }
    if (_loading && _items.isEmpty) {
      return const AgentState.loading(
        key: ValueKey('loading'),
        label: 'Memuat nota…',
      );
    }
    if (_items.isEmpty) {
      return const AgentState.empty(
        'Tidak ada nota yang cocok dengan filter ini. Ubah periode atau status untuk melihat nota lain.',
        key: ValueKey('empty'),
      );
    }
    final next = _data?['result']?['nextOffset'];
    return Column(
      key: ValueKey(_filters),
      children: [
        for (final item in _items)
          _NotaTile(item: item, onTap: () => _openDetail(item)),
        if (next != null)
          TextButton(
            onPressed: _more ? null : () => _load(append: true),
            child: Text(_more ? 'Memuat…' : 'Muat nota berikutnya'),
          ),
      ],
    );
  }

  void _openDetail(Json item) => Navigator.of(context).push(
    MaterialPageRoute<void>(
      builder: (_) => NotaDetailPage(
        backend: widget.backend,
        item: item,
        period: _filters.period,
        onNavigate: widget.onNavigate,
        onOpenReview: widget.onOpenReview,
      ),
    ),
  );
}

class _Count extends StatelessWidget {
  const _Count({
    required this.count,
    required this.status,
    required this.reason,
  });

  final int? count;
  final String? status, reason;

  @override
  Widget build(BuildContext context) => Row(
    crossAxisAlignment: CrossAxisAlignment.baseline,
    textBaseline: TextBaseline.alphabetic,
    children: [
      AnimatedSwitcher(
        duration: agentMotion(context, 240),
        transitionBuilder: (child, animation) => FadeTransition(
          opacity: animation,
          child: ScaleTransition(
            scale: Tween(begin: .85, end: 1.0).animate(animation),
            child: child,
          ),
        ),
        child: Text(
          count == null ? '–' : '$count',
          key: ValueKey(count),
          style: niraText(NiraType.hero, weight: FontWeight.w700),
        ),
      ),
      const SizedBox(width: NiraSpace.sm),
      Expanded(
        child: Text(
          [
            'nota',
            if (status != null) agentStatusLabels[status]!.toLowerCase(),
            if (reason != null)
              'karena ${agentReasonLabel(reason!).toLowerCase()}',
          ].join(' '),
          style: niraText(NiraType.body, color: niraLeaf),
        ),
      ),
    ],
  );
}

class _NotaTile extends StatelessWidget {
  const _NotaTile({required this.item, required this.onTap});

  final Json item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final reasons = (item['reasons'] as List? ?? const []).cast<Json>();
    final status = item['status'] as String;
    final validated = status == 'VALIDATED';
    final received = DateTime.tryParse(
      item['received_at'] as String? ?? '',
    )?.toLocal();
    final type = switch (item['document_type']) {
      'TRUCK_ARRIVAL_NOTE' => 'Nota truk',
      'PRODUCTION_NOTE' => 'Nota produksi',
      _ => 'Jenis belum dikenali',
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: NiraSpace.sm),
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(niraRadius),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(niraRadius),
          child: Container(
            padding: const EdgeInsets.all(NiraSpace.md),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(niraRadius),
              border: Border.all(color: niraLine),
            ),
            child: Row(
              children: [
                Container(
                  width: 4,
                  height: 44,
                  decoration: BoxDecoration(
                    color: validated ? niraLeaf : niraGold,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
                const SizedBox(width: NiraSpace.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        reasons.isEmpty
                            ? agentStatusLabels[status] ?? status
                            : agentReasonLabel(reasons.first['code'] as String),
                        style: niraText(NiraType.body, weight: FontWeight.w600),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        '$type, ${received == null ? 'waktu belum tercatat' : formatDateTime(received)}',
                        style: niraText(NiraType.caption, color: niraLeaf),
                      ),
                    ],
                  ),
                ),
                const Icon(Icons.chevron_right_rounded, color: niraLeaf),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
