import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_look.dart';
import 'agents_widgets.dart';
import 'tanya_panel.dart';

const _starters = [
  ('briefing', 'Ringkas kondisi pabrik'),
  ('top_finding', 'Apa yang paling perlu diperhatikan?'),
  ('why_change', 'Kenapa rendemen berubah?'),
  ('best_supplier', 'Pemasok mana yang rendemennya paling tinggi?'),
  ('brix_effect', 'Apakah brix tebu memengaruhi rendemen?'),
  ('wait_effect', 'Apakah tebu yang menunggu lama merugikan?'),
  ('chef_grade', 'Chef mana yang paling banyak menghasilkan grade teratas?'),
];

class _Message {
  _Message.owner(this.text) : owner = true, reply = null, error = null;
  _Message.bot({this.reply, this.error}) : owner = false, text = '';

  final bool owner;
  final String text;
  final Json? reply;
  final Object? error;
}

/// "Tanya AI": a conversation about the factory's records. The server picks what to show and
/// computes every number; the chat keeps the session's questions and answers in order.
class TanyaAiTab extends StatefulWidget {
  const TanyaAiTab({
    required this.backend,
    required this.period,
    required this.onPeriod,
    required this.onAction,
    super.key,
  });

  final AgentsBackend backend;
  final AgentPeriod period;
  final ValueChanged<AgentPeriod> onPeriod;
  final bool Function(Json action) onAction;

  @override
  State<TanyaAiTab> createState() => _TanyaAiTabState();
}

class _TanyaAiTabState extends State<TanyaAiTab>
    with AutomaticKeepAliveClientMixin {
  final _messages = <_Message>[];
  final _question = TextEditingController();
  final _scroll = ScrollController();
  bool _thinking = false;

  @override
  bool get wantKeepAlive => true;

  @override
  void dispose() {
    _question.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _toEnd() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (!_scroll.hasClients) return;
    _scroll.animateTo(
      _scroll.position.maxScrollExtent,
      duration: agentMotion(context, 320),
      curve: Curves.easeOutCubic,
    );
  });

  Future<void> _ask({
    String? preset,
    String? question,
    required String shown,
  }) async {
    if (_thinking) return;
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {
      _messages.add(_Message.owner(shown));
      _thinking = true;
    });
    _toEnd();
    try {
      final reply = await widget.backend.ask({
        'page': 'insight',
        'preset': ?preset,
        'question': ?question,
        'context': {
          'period': widget.period.json,
          'synthetic': widget.backend.synthetic,
        },
        'request_id': ReviewApi.requestUuid(),
      });
      if (mounted) setState(() => _messages.add(_Message.bot(reply: reply)));
    } catch (error) {
      if (mounted) setState(() => _messages.add(_Message.bot(error: error)));
    } finally {
      if (mounted) setState(() => _thinking = false);
      _toEnd();
    }
  }

  void _submit() {
    final text = _question.text.trim();
    if (text.isEmpty) return;
    _question.clear();
    _ask(question: text, shown: text);
  }

  Future<void> _choosePeriod() async {
    final chosen = await showModalBottomSheet<AgentPeriod>(
      context: context,
      backgroundColor: niraPaper,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final p in agentPeriods())
              ListTile(
                title: Text(p.label),
                subtitle: Text(p.dates, style: agentLabel()),
                trailing: p == widget.period
                    ? const Icon(Icons.check_rounded, color: niraGreen)
                    : null,
                onTap: () => Navigator.pop(context, p),
              ),
          ],
        ),
      ),
    );
    if (chosen != null) widget.onPeriod(chosen);
  }

  List<(String, String)> get _followUps {
    final last = _messages.lastWhere(
      (m) => !m.owner,
      orElse: () => _Message.bot(),
    );
    final asked = {for (final m in _messages.where((m) => m.owner)) m.text};
    final fromReply = (last.reply?['suggestions'] as List? ?? const [])
        .cast<Json>()
        .map((s) => (s['preset'] as String, s['label'] as String));
    return [
      for (final s in fromReply.isEmpty ? _starters : fromReply)
        if (!asked.contains(s.$2)) s,
    ].take(4).toList();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final inset = niraPageInset(context);
    return Column(
      children: [
        Expanded(
          child: ListView(
            key: const PageStorageKey('agents-tanya'),
            controller: _scroll,
            padding: EdgeInsets.fromLTRB(
              inset,
              NiraSpace.lg,
              inset,
              NiraSpace.lg,
            ),
            children: [
              const AgentBanner(
                mascot: AgentMascot.laptop,
                title: 'Tanya AI',
                subtitle:
                    'Tanyakan apa saja tentang produksi. Angka dihitung dari catatan resmi pabrik.',
              ),
              const SizedBox(height: NiraSpace.md),
              Align(
                alignment: Alignment.centerLeft,
                child: ActionChip(
                  avatar: const Icon(
                    Icons.calendar_today_outlined,
                    size: 16,
                    color: niraGreen,
                  ),
                  label: Text('Data ${widget.period.label.toLowerCase()}'),
                  labelStyle: niraText(
                    NiraType.caption,
                    weight: FontWeight.w500,
                  ),
                  backgroundColor: Colors.white,
                  side: const BorderSide(color: agentHairline),
                  shape: const StadiumBorder(),
                  onPressed: _choosePeriod,
                ),
              ),
              const SizedBox(height: NiraSpace.lg),
              if (_messages.isEmpty)
                _Empty(
                  onAsk: (p, l) => _ask(preset: p, shown: l),
                ),
              for (final message in _messages)
                Padding(
                  padding: const EdgeInsets.only(bottom: NiraSpace.md),
                  child: message.owner
                      ? _OwnerBubble(message.text)
                      : _BotBubble(
                          message: message,
                          periodLabel: widget.period.label.toLowerCase(),
                          onAction: (action) {
                            if (!widget.onAction(action)) {
                              ScaffoldMessenger.of(context)
                                ..hideCurrentSnackBar()
                                ..showSnackBar(
                                  const SnackBar(
                                    content: Text(
                                      'Tampilan ini belum tersedia.',
                                    ),
                                  ),
                                );
                            }
                          },
                        ),
                ),
              if (_thinking) const _Thinking(),
              if (_messages.isNotEmpty && !_thinking) ...[
                const SizedBox(height: NiraSpace.xs),
                Wrap(
                  spacing: NiraSpace.sm,
                  runSpacing: NiraSpace.sm,
                  children: [
                    for (final (preset, label) in _followUps)
                      AgentSuggestion(
                        label: label,
                        onTap: () => _ask(preset: preset, shown: label),
                      ),
                  ],
                ),
              ],
            ],
          ),
        ),
        Container(
          padding: EdgeInsets.fromLTRB(
            inset,
            NiraSpace.sm,
            inset,
            NiraSpace.sm,
          ),
          decoration: const BoxDecoration(
            color: niraPaper,
            border: Border(top: BorderSide(color: agentHairline)),
          ),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _question,
                  maxLength: 300,
                  minLines: 1,
                  maxLines: 4,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _submit(),
                  decoration: InputDecoration(
                    hintText: 'Tanya tentang rendemen, pemasok, grade…',
                    counterText: '',
                    isDense: true,
                    fillColor: Colors.white,
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 12,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(24),
                      borderSide: const BorderSide(color: agentHairline),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(24),
                      borderSide: const BorderSide(color: agentHairline),
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(24),
                      borderSide: const BorderSide(
                        color: niraGreen,
                        width: 1.5,
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: NiraSpace.sm),
              IconButton.filled(
                tooltip: 'Kirim pertanyaan',
                onPressed: _thinking ? null : _submit,
                style: IconButton.styleFrom(
                  backgroundColor: niraGreen,
                  fixedSize: const Size.square(44),
                ),
                icon: const Icon(
                  Icons.arrow_upward_rounded,
                  color: Colors.white,
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _Empty extends StatelessWidget {
  const _Empty({required this.onAsk});

  final void Function(String preset, String label) onAsk;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Row(
        children: [
          Image.asset(
            AgentMascot.waving.path,
            width: 72,
            height: 80,
            fit: BoxFit.contain,
            excludeFromSemantics: true,
          ),
          const SizedBox(width: NiraSpace.md),
          Expanded(
            child: Text(
              'Halo! Saya bantu membaca data pabrik. Mulai dari salah satu pertanyaan ini, atau ketik sendiri di bawah.',
              style: niraText(NiraType.body, height: 1.5),
            ),
          ),
        ],
      ),
      const SizedBox(height: NiraSpace.lg),
      for (final (preset, label) in _starters)
        Padding(
          padding: const EdgeInsets.only(bottom: NiraSpace.sm),
          child: Material(
            color: Colors.white,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
              side: const BorderSide(color: agentHairline),
            ),
            child: InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: () => onAsk(preset, label),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 12,
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(label, style: niraText(NiraType.body)),
                    ),
                    const Icon(
                      Icons.north_east_rounded,
                      size: 16,
                      color: agentMutedText,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
    ],
  );
}

class _OwnerBubble extends StatelessWidget {
  const _OwnerBubble(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Align(
    alignment: Alignment.centerRight,
    child: ConstrainedBox(
      constraints: BoxConstraints(
        maxWidth: MediaQuery.sizeOf(context).width * .75,
      ),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: const BoxDecoration(
          color: niraGreen,
          borderRadius: BorderRadius.only(
            topLeft: Radius.circular(16),
            topRight: Radius.circular(4),
            bottomLeft: Radius.circular(16),
            bottomRight: Radius.circular(16),
          ),
        ),
        child: Text(text, style: niraText(NiraType.body, color: Colors.white)),
      ),
    ),
  );
}

class _Avatar extends StatelessWidget {
  const _Avatar();

  @override
  Widget build(BuildContext context) => Container(
    width: 36,
    height: 36,
    decoration: const BoxDecoration(color: agentWash, shape: BoxShape.circle),
    padding: const EdgeInsets.all(3),
    child: Image.asset(AgentMascot.smiling.path, excludeFromSemantics: true),
  );
}

class _BotBubble extends StatelessWidget {
  const _BotBubble({
    required this.message,
    required this.periodLabel,
    required this.onAction,
  });

  final _Message message;
  final String periodLabel;
  final ValueChanged<Json> onAction;

  @override
  Widget build(BuildContext context) {
    final reply = message.reply;
    final error = message.error;
    final actions = (reply?['actions'] as List? ?? const [])
        .cast<Json>()
        .where((a) => a['type'] != 'show_source')
        .toList();
    final limits = (reply?['limitations'] as List? ?? const []).cast<String>();
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const _Avatar(),
        const SizedBox(width: NiraSpace.sm),
        Expanded(
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: const BorderRadius.only(
                topLeft: Radius.circular(4),
                topRight: Radius.circular(16),
                bottomLeft: Radius.circular(16),
                bottomRight: Radius.circular(16),
              ),
              border: Border.all(color: agentHairline),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(
                  liveRegion: true,
                  child: Text(
                    error != null
                        ? error is ReviewApiError && error.status == 403
                              ? 'Tanya AI hanya tersedia untuk pemilik pabrik ini.'
                              : 'Saya belum bisa menjawab sekarang. Coba lagi sebentar lagi.'
                        : reply?['answer'] as String? ?? '',
                    style: niraText(NiraType.body, height: 1.5),
                  ),
                ),
                if (reply?['chart'] case final Json chart) ...[
                  const SizedBox(height: NiraSpace.md),
                  AgentAnswerChart(chart),
                ],
                if (limits.isNotEmpty) ...[
                  const SizedBox(height: NiraSpace.md),
                  AgentNotice(limits),
                ],
                if (actions.isNotEmpty) ...[
                  const SizedBox(height: NiraSpace.md),
                  Wrap(
                    spacing: NiraSpace.sm,
                    runSpacing: NiraSpace.sm,
                    children: [
                      for (final action in actions)
                        OutlinedButton(
                          onPressed: () => onAction(action),
                          style: OutlinedButton.styleFrom(
                            minimumSize: const Size(0, 36),
                            side: const BorderSide(color: niraGreen),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(10),
                            ),
                          ),
                          child: Text(action['label'] as String),
                        ),
                    ],
                  ),
                ],
                if (error == null) ...[
                  const SizedBox(height: NiraSpace.sm),
                  Text(
                    reply?['status'] == 'unsupported' ||
                            reply?['status'] == 'fallback'
                        ? 'Coba salah satu pertanyaan di bawah.'
                        : 'Dihitung dari catatan resmi, $periodLabel',
                    style: agentLabel(),
                  ),
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// Live status while the server computes; it stops as soon as the answer arrives.
class _Thinking extends StatefulWidget {
  const _Thinking();

  @override
  State<_Thinking> createState() => _ThinkingState();
}

class _ThinkingState extends State<_Thinking>
    with SingleTickerProviderStateMixin {
  late final _dots = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!MediaQuery.disableAnimationsOf(context) && !_dots.isAnimating) {
      _dots.repeat();
    }
  }

  @override
  void dispose() {
    _dots.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Semantics(
    label: 'SobatNira sedang menghitung',
    child: Row(
      children: [
        const _Avatar(),
        const SizedBox(width: NiraSpace.sm),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: agentHairline),
          ),
          child: AnimatedBuilder(
            animation: _dots,
            builder: (context, _) => Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (var i = 0; i < 3; i++)
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 2),
                    child: Opacity(
                      opacity:
                          .3 +
                          .7 * (1 - ((_dots.value * 3 - i) % 3).clamp(0, 1)),
                      child: Container(
                        width: 6,
                        height: 6,
                        decoration: const BoxDecoration(
                          color: niraGreen,
                          shape: BoxShape.circle,
                        ),
                      ),
                    ),
                  ),
                const SizedBox(width: NiraSpace.sm),
                Text('Menghitung dari catatan pabrik…', style: agentLabel()),
              ],
            ),
          ),
        ),
      ],
    ),
  );
}
