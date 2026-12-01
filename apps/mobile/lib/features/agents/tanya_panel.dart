import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_charts.dart';
import 'agents_look.dart';
import 'agents_widgets.dart';

/// "Tanya SobatNira": one assistant shared by the four Agents pages.
///
/// The server picks a read-only intent, computes every number and builds the actions; this
/// panel only shows the answer and hands actions to the page, which decides how the view
/// changes. Actions never write data or start an export.
class TanyaPanel extends StatefulWidget {
  const TanyaPanel({
    required this.backend,
    required this.page,
    required this.requestContext,
    required this.onAction,
    this.onUndo,
    this.canUndo = false,
    super.key,
  });

  final AgentsBackend backend;

  /// One of `nota`, `trace`, `analysis`, `report`, `insight`.
  final String page;
  final Json Function() requestContext;

  /// Applies an action to the page; returns false when the page cannot show it.
  final bool Function(Json action) onAction;
  final VoidCallback? onUndo;
  final bool canUndo;

  @override
  State<TanyaPanel> createState() => _TanyaPanelState();
}

class _TanyaPanelState extends State<TanyaPanel> {
  final _question = TextEditingController();
  Json? _reply;
  Object? _error;
  bool _loading = false;
  int _token = 0;
  String? _asked;

  static const _starters = {
    'analysis': [
      ('what_changed', 'Apa yang berubah?'),
      ('biggest_grade_change', 'Grade mana yang memberi perubahan terbesar?'),
    ],
    'nota': [
      ('held_reasons', 'Nota mana yang perlu ditindaklanjuti?'),
      ('why_held', 'Kenapa nota ini tertahan?'),
    ],
    'trace': [
      (
        'biggest_contributor',
        'Kloter mana yang paling banyak menyumbang nira?',
      ),
      ('explain_units', 'Apa beda liter nira dan kg gula?'),
    ],
    'report': [('meeting_summary', 'Ringkas untuk rapat')],
    'insight': [
      ('briefing', 'Ringkas kondisi pabrik'),
      ('top_finding', 'Apa yang paling perlu diperhatikan?'),
      ('best_supplier', 'Pemasok mana yang rendemennya paling tinggi?'),
      ('wait_effect', 'Apakah tebu yang menunggu lama merugikan?'),
    ],
  };

  @override
  void dispose() {
    _question.dispose();
    super.dispose();
  }

  Future<void> _ask({
    String? preset,
    String? question,
    required String shown,
  }) async {
    final token = ++_token;
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {
      _loading = true;
      _error = null;
      _asked = shown;
    });
    try {
      final reply = await widget.backend.ask({
        'page': widget.page,
        'preset': ?preset,
        'question': ?question,
        'context': {
          ...widget.requestContext(),
          'synthetic': widget.backend.synthetic,
        },
        'request_id': ReviewApi.requestUuid(),
      });
      if (!mounted || token != _token) {
        return; // a newer question or a context change won
      }
      setState(() => _reply = reply);
    } catch (error) {
      if (!mounted || token != _token) return;
      setState(() => _error = error);
    } finally {
      if (mounted && token == _token) setState(() => _loading = false);
    }
  }

  void _submit() {
    final text = _question.text.trim();
    if (text.isEmpty) return;
    _question.clear();
    _ask(question: text, shown: text);
  }

  List<(String, String)> get _suggestions {
    final fromReply = _reply?['suggestions'];
    if (fromReply is List && fromReply.isNotEmpty) {
      return [
        for (final s in fromReply.cast<Json>())
          (s['preset'] as String, s['label'] as String),
      ];
    }
    return _starters[widget.page] ?? const [];
  }

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(NiraSpace.lg),
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(12),
      border: Border.all(color: agentHairline),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Image.asset(
              'assets/sobatnira/agents/laporan.png',
              width: 34,
              height: 34,
              excludeFromSemantics: true,
            ),
            const SizedBox(width: NiraSpace.sm),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Tanya SobatNira',
                    style: niraText(NiraType.section, weight: FontWeight.w600),
                  ),
                  Text(
                    'Angka dihitung dari catatan resmi pabrik',
                    style: agentLabel(),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: NiraSpace.md),
        Wrap(
          spacing: NiraSpace.sm,
          runSpacing: NiraSpace.sm,
          children: [
            for (final (preset, label) in _suggestions)
              AgentSuggestion(
                label: label,
                onTap: _loading
                    ? null
                    : () => _ask(preset: preset, shown: label),
              ),
          ],
        ),
        const SizedBox(height: NiraSpace.md),
        TextField(
          controller: _question,
          maxLength: 300,
          textInputAction: TextInputAction.send,
          onSubmitted: (_) => _submit(),
          decoration: InputDecoration(
            hintText: widget.page == 'insight'
                ? 'Contoh: chef mana yang paling banyak grade A?'
                : 'Tanyakan tentang data di halaman ini',
            counterText: '',
            isDense: true,
            suffixIcon: IconButton(
              tooltip: 'Kirim pertanyaan',
              icon: const Icon(Icons.arrow_upward_rounded),
              color: niraGreen,
              onPressed: _loading ? null : _submit,
            ),
          ),
        ),
        AnimatedSize(
          duration: agentMotion(context, 260),
          curve: Curves.easeOutCubic,
          alignment: Alignment.topCenter,
          child: AnimatedSwitcher(
            duration: agentMotion(context, 220),
            switchInCurve: Curves.easeOutCubic,
            transitionBuilder: (child, animation) => FadeTransition(
              opacity: animation,
              child: SlideTransition(
                position: Tween(
                  begin: const Offset(0, .04),
                  end: Offset.zero,
                ).animate(animation),
                child: child,
              ),
            ),
            child: _body(),
          ),
        ),
      ],
    ),
  );

  Widget _body() {
    if (_loading) {
      return Padding(
        key: const ValueKey('loading'),
        padding: const EdgeInsets.only(top: NiraSpace.md),
        child: Row(
          children: [
            const SizedBox.square(
              dimension: 16,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: niraGreen,
              ),
            ),
            const SizedBox(width: NiraSpace.sm),
            Expanded(
              child: Text(
                'Membaca data resmi untuk "$_asked"…',
                style: niraText(NiraType.caption, color: niraLeaf),
              ),
            ),
          ],
        ),
      );
    }
    if (_error case final error?) {
      return Padding(
        key: const ValueKey('error'),
        padding: const EdgeInsets.only(top: NiraSpace.md),
        child: AgentNotice([
          error is ReviewApiError && error.status == 403
              ? 'Asisten hanya tersedia untuk pemilik pabrik ini.'
              : 'Asisten belum bisa menjawab. Data halaman tetap bisa dijelajahi; coba lagi sebentar lagi.',
        ], icon: Icons.cloud_off_rounded),
      );
    }
    final reply = _reply;
    if (reply == null) return const SizedBox.shrink(key: ValueKey('empty'));
    final actions = (reply['actions'] as List? ?? const []).cast<Json>();
    final limits = (reply['limitations'] as List? ?? const []).cast<String>();
    final sources = reply['sources'] as List? ?? const [];
    final status = reply['status'] as String? ?? 'ok';
    return Padding(
      key: ValueKey(reply['request_id'] ?? reply.hashCode),
      padding: const EdgeInsets.only(top: NiraSpace.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('"$_asked"', style: niraText(NiraType.caption, color: niraLeaf)),
          const SizedBox(height: NiraSpace.xs),
          Semantics(
            liveRegion: true,
            child: Text(
              reply['answer'] as String? ?? '',
              style: niraText(NiraType.body, height: 1.5),
            ),
          ),
          if (reply['chart'] case final Json chart) ...[
            const SizedBox(height: NiraSpace.md),
            AgentAnswerChart(chart),
          ],
          if (actions.isNotEmpty) ...[
            const SizedBox(height: NiraSpace.md),
            Wrap(
              spacing: NiraSpace.sm,
              runSpacing: NiraSpace.sm,
              children: [
                for (final action in actions)
                  if (action['type'] == 'show_source')
                    TextButton.icon(
                      onPressed: () => showAgentSources(
                        context,
                        sources: sources,
                        limitations: limits,
                      ),
                      icon: const Icon(Icons.fact_check_outlined, size: 18),
                      label: Text(action['label'] as String),
                    )
                  else
                    OutlinedButton(
                      onPressed: () {
                        if (!widget.onAction(action)) {
                          ScaffoldMessenger.of(context)
                            ..hideCurrentSnackBar()
                            ..showSnackBar(
                              const SnackBar(
                                content: Text(
                                  'Tampilan ini belum tersedia di halaman ini.',
                                ),
                              ),
                            );
                        }
                      },
                      child: Text(action['label'] as String),
                    ),
                if (widget.canUndo && widget.onUndo != null)
                  TextButton.icon(
                    onPressed: widget.onUndo,
                    icon: const Icon(Icons.undo_rounded, size: 18),
                    label: const Text('Batalkan'),
                  ),
              ],
            ),
          ],
          if (limits.isNotEmpty) ...[
            const SizedBox(height: NiraSpace.md),
            AgentNotice(limits),
          ],
          const SizedBox(height: NiraSpace.sm),
          Text(switch (status) {
            'clarify' => 'Perlu pilihan Anda sebelum menjawab.',
            'fallback' ||
            'unsupported' => 'Pilih pertanyaan siap tekan di atas.',
            _ => 'Disusun otomatis dari data resmi pabrik ini.',
          }, style: niraText(NiraType.caption, color: niraLeaf)),
        ],
      ),
    );
  }
}

/// The chart the server attached to an answer, drawn with the workspace charts.
class AgentAnswerChart extends StatelessWidget {
  const AgentAnswerChart(this.chart, {super.key});

  final Json chart;

  String _format(double value) => switch (chart['unit']) {
    'Rp' || 'Rp/kg tebu' => agentRupiah(value),
    'kg' => '${agentNumber(value)} kg',
    'jam' => '${agentNumber(value, 1)} jam',
    _ => agentPercent(value, chart['metric'] == 'rendemen' ? 2 : 1),
  };

  @override
  Widget build(BuildContext context) {
    final points = (chart['points'] as List? ?? const []).cast<Json>();
    final average = agentNum(chart['average']);
    if (chart['kind'] == 'line') {
      return TrendLine(
        points: [
          for (final p in points)
            (label: '${p['label']}', value: agentNum(p['value']) ?? 0),
        ],
        format: _format,
        average: average,
        height: 140,
      );
    }
    return RankBars(
      points: [
        for (final p in points)
          (
            key: '${p['key']}',
            label: '${p['label']}',
            value: agentNum(p['value']) ?? 0,
            text: _format(agentNum(p['value']) ?? 0),
            thin: false,
          ),
      ],
      average: average,
      averageText: average == null
          ? null
          : 'Rata-rata pabrik ${_format(average)}',
      lowerIsBetter: chart['unit'] == 'jam',
    );
  }
}

/// A ready question; long questions wrap instead of being cut.
class AgentSuggestion extends StatelessWidget {
  const AgentSuggestion({required this.label, required this.onTap, super.key});

  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Material(
    color: agentWash,
    borderRadius: BorderRadius.circular(16),
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: Text(
          label,
          style: niraText(NiraType.caption, weight: FontWeight.w500),
        ),
      ),
    ),
  );
}
