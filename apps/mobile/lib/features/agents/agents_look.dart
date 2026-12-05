import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../pekerjaan/review_api.dart';
import 'agents_widgets.dart';

/// Insight workspace tokens. Chrome stays green on paper; gold marks the one figure that matters,
/// ochre marks attention, and nothing glows.
const agentMutedText = Color(0xFF6B7F77);
const agentHairline = Color(0x1A174B35);
const agentGood = Color(0xFF3E7C59);
const agentWash = Color(0xFFF1F5F1);

const _figures = [FontFeature.tabularFigures()];

TextStyle agentFigure(
  double size, {
  Color color = niraGreen,
  FontWeight weight = FontWeight.w500,
}) => niraText(
  size,
  color: color,
  weight: weight,
  height: 1.1,
).copyWith(fontFeatures: _figures, letterSpacing: size >= 28 ? -.5 : 0);

TextStyle agentLabel({Color color = agentMutedText}) =>
    niraText(NiraType.caption, color: color).copyWith(fontFeatures: _figures);

double? agentNum(Object? value) => switch (value) {
  final num n => n.toDouble(),
  final String s => double.tryParse(s),
  _ => null,
};

String agentNumber(num value, [int digits = 0]) {
  final fixed = value.abs().toStringAsFixed(digits);
  final [whole, ...rest] = fixed.split('.');
  final grouped = whole.replaceAllMapped(
    RegExp(r'\B(?=(\d{3})+(?!\d))'),
    (_) => '.',
  );
  final sign = value < 0 && double.parse(fixed) != 0 ? '−' : '';
  return '$sign$grouped${rest.isEmpty ? '' : ',${rest.first}'}';
}

/// Rupiah with juta/miliar above a million; [short] writes "jt" and "M" for tight spaces.
String agentRupiah(num value, {bool short = false}) {
  final size = value.abs();
  final sign = value < 0 ? '−' : '';
  if (size >= 1e9) {
    return '${sign}Rp${agentNumber(size / 1e9, 1)}${short ? ' M' : ' miliar'}';
  }
  if (size >= 1e6) {
    return '${sign}Rp${agentNumber(size / 1e6, 1)}${short ? ' jt' : ' juta'}';
  }
  return '${sign}Rp${agentNumber(size)}';
}

String agentPercent(num value, [int digits = 1]) =>
    '${agentNumber(value, digits)}%';

/// "naik 0,4 poin" / "turun Rp12.000"; [higherIsBetter] decides the tone.
({String text, Color color})? agentChange(
  num? now,
  num? before, {
  required String Function(num delta) format,
  bool higherIsBetter = true,
}) {
  if (now == null || before == null) return null;
  final delta = now - before;
  if (delta.abs() < 1e-9) return (text: 'sama', color: agentMutedText);
  final better = (delta > 0) == higherIsBetter;
  return (
    text: '${delta > 0 ? 'naik' : 'turun'} ${format(delta.abs())}',
    color: better ? agentGood : niraOchre,
  );
}

/// Tweens a figure when it changes, so a new period reads as a change and not a swap.
class AgentTweenFigure extends StatelessWidget {
  const AgentTweenFigure({
    required this.value,
    required this.format,
    required this.style,
    super.key,
  });

  final double value;
  final String Function(double value) format;
  final TextStyle style;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(end: value),
    duration: agentMotion(context, 520),
    curve: Curves.easeOutCubic,
    builder: (context, shown, _) => Text(format(shown), style: style),
  );
}

/// The workspace signature: a figure or count backed by records gets a dotted underline;
/// tapping it opens what it was computed from.
class AgentTraceLink extends StatelessWidget {
  const AgentTraceLink(
    this.text, {
    required this.onTap,
    this.style,
    this.semanticsLabel,
    super.key,
  });

  final String text;
  final VoidCallback? onTap;
  final TextStyle? style;
  final String? semanticsLabel;

  @override
  Widget build(BuildContext context) {
    final base = style ?? niraText(NiraType.caption, color: niraLeaf);
    return Semantics(
      button: onTap != null,
      label: semanticsLabel,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(4),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 2),
          child: Text(
            text,
            style: base.copyWith(
              decoration: onTap == null ? null : TextDecoration.underline,
              decorationStyle: TextDecorationStyle.dotted,
              decorationColor: base.color,
              decorationThickness: 1.6,
            ),
          ),
        ),
      ),
    );
  }
}

class AgentSectionTitle extends StatelessWidget {
  const AgentSectionTitle(this.title, {this.trailing, this.note, super.key});

  final String title;
  final String? note;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: NiraSpace.md),
    child: Row(
      crossAxisAlignment: note == null
          ? CrossAxisAlignment.center
          : CrossAxisAlignment.end,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: niraText(NiraType.section, weight: FontWeight.w600),
              ),
              if (note case final note?)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(note, style: agentLabel()),
                ),
            ],
          ),
        ),
        ?trailing,
      ],
    ),
  );
}

/// A quiet surface: white on paper with a hairline. Radius 12 for panels.
class AgentPanel extends StatelessWidget {
  const AgentPanel({
    required this.child,
    this.padding = const EdgeInsets.all(NiraSpace.lg),
    this.color = Colors.white,
    super.key,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    padding: padding,
    decoration: BoxDecoration(
      color: color,
      borderRadius: BorderRadius.circular(12),
      border: Border.all(color: agentHairline),
    ),
    child: child,
  );
}

/// A label, one figure, and what it changed against. No chart inside: it is a number.
class AgentStat extends StatelessWidget {
  const AgentStat({
    required this.label,
    required this.value,
    required this.format,
    this.change,
    super.key,
  });

  final String label;
  final double? value;
  final String Function(double) format;
  final ({String text, Color color})? change;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(label, style: agentLabel(), maxLines: 2),
      const SizedBox(height: 6),
      if (value case final value?)
        AgentTweenFigure(
          value: value,
          format: format,
          style: agentFigure(NiraType.title),
        )
      else
        Text('–', style: agentFigure(NiraType.title, color: agentMutedText)),
      const SizedBox(height: 4),
      Text(
        change?.text ?? 'tanpa pembanding',
        style: agentLabel(color: change?.color ?? agentMutedText),
      ),
    ],
  );
}

Color agentToneColor(String? tone) => switch (tone) {
  'attention' => niraOchre,
  'good' => agentGood,
  _ => agentMutedText,
};

/// One finding: what happened, how much it is worth, why, and where to go next.
class AgentFindingTile extends StatelessWidget {
  const AgentFindingTile({
    required this.finding,
    required this.onAction,
    this.onEvidence,
    this.onSimulate,
    super.key,
  });

  final Json finding;
  final VoidCallback? onAction;
  final VoidCallback? onEvidence;
  final VoidCallback? onSimulate;

  String get _actionLabel => switch ((finding['action'] as Json?)?['type']) {
    'pola' => 'Lihat polanya',
    'lot' => 'Telusuri kloter',
    'target' => 'Atur target',
    _ => 'Buka Pantau Nota',
  };

  @override
  Widget build(BuildContext context) {
    final tone = finding['tone'] as String?;
    final impact = agentNum(finding['impactRupiah']) ?? 0;
    final evidence = (finding['evidence'] as List? ?? const []).length;
    return Semantics(
      container: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: NiraSpace.md),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Container(
                width: 8,
                height: 8,
                decoration: BoxDecoration(
                  color: agentToneColor(tone),
                  shape: BoxShape.circle,
                ),
              ),
            ),
            const SizedBox(width: NiraSpace.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Text(
                          finding['title'] as String? ?? '',
                          style: niraText(
                            NiraType.body,
                            weight: FontWeight.w600,
                          ),
                        ),
                      ),
                      if (impact > 0) ...[
                        const SizedBox(width: NiraSpace.sm),
                        Text(
                          agentRupiah(impact),
                          style: agentFigure(
                            NiraType.body,
                            color: tone == 'good' ? agentGood : niraGreen,
                            weight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    finding['detail'] as String? ?? '',
                    style: niraText(NiraType.caption, color: niraLeaf),
                  ),
                  const SizedBox(height: NiraSpace.sm),
                  Wrap(
                    spacing: NiraSpace.lg,
                    runSpacing: NiraSpace.xs,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      _Link(_actionLabel, onAction),
                      if (onSimulate != null) _Link('Simulasikan', onSimulate),
                      if (evidence > 0 && onEvidence != null)
                        AgentTraceLink(
                          '$evidence kloter',
                          onTap: onEvidence,
                          semanticsLabel: 'Lihat $evidence kloter sumber',
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Link extends StatelessWidget {
  const _Link(this.label, this.onTap);

  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => InkWell(
    onTap: onTap,
    borderRadius: BorderRadius.circular(6),
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Text(
        label,
        style: niraText(NiraType.caption, weight: FontWeight.w600),
      ),
    ),
  );
}

/// A row in the tool list: small mascot, name, one line of what it does.
class AgentToolRow extends StatelessWidget {
  const AgentToolRow({
    required this.mascot,
    required this.title,
    required this.subtitle,
    required this.onTap,
    this.badge,
    super.key,
  });

  final AgentMascot mascot;
  final String title, subtitle;
  final String? badge;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: '$title. $subtitle${badge == null ? '' : '. $badge'}',
    excludeSemantics: true,
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
        child: Row(
          children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: agentWash,
                borderRadius: BorderRadius.circular(10),
              ),
              alignment: Alignment.center,
              child: Image.asset(
                mascot.path,
                width: 36,
                height: 36,
                excludeFromSemantics: true,
              ),
            ),
            const SizedBox(width: NiraSpace.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: niraText(NiraType.body, weight: FontWeight.w600),
                  ),
                  Text(
                    subtitle,
                    style: niraText(NiraType.caption, color: niraLeaf),
                  ),
                ],
              ),
            ),
            if (badge case final badge?)
              Padding(
                padding: const EdgeInsets.only(right: NiraSpace.sm),
                child: Text(badge, style: agentLabel(color: niraOchre)),
              ),
            const Icon(
              Icons.chevron_right_rounded,
              color: agentMutedText,
              size: 20,
            ),
          ],
        ),
      ),
    ),
  );
}

/// Progress toward an owner target; wait hours are better when lower.
class AgentTargetBar extends StatelessWidget {
  const AgentTargetBar({required this.target, super.key});

  final Json target;

  @override
  Widget build(BuildContext context) {
    final current = agentNum(target['current']);
    final goal = agentNum(target['value']) ?? 0;
    final lowerIsBetter = target['metric'] == 'wait_hours';
    final met = target['met'] == true;
    final progress = current == null || goal <= 0
        ? 0.0
        : (lowerIsBetter ? goal / current : current / goal).clamp(0.0, 1.0);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                target['label'] as String? ?? '',
                style: niraText(NiraType.body),
              ),
            ),
            Text(
              '${target['text'] ?? '–'} dari ${target['targetText']}',
              style: agentLabel(color: met ? agentGood : niraOchre),
            ),
          ],
        ),
        const SizedBox(height: 6),
        ClipRRect(
          borderRadius: BorderRadius.circular(3),
          child: TweenAnimationBuilder<double>(
            tween: Tween(end: progress),
            duration: agentMotion(context, 600),
            curve: Curves.easeOutCubic,
            builder: (context, value, _) => LinearProgressIndicator(
              value: value,
              minHeight: 6,
              backgroundColor: agentWash,
              color: met ? agentGood : niraGold,
            ),
          ),
        ),
      ],
    );
  }
}

/// Lots behind a finding or a group, by code; tapping one traces it.
Future<void> showAgentEvidence(
  BuildContext context, {
  required String title,
  required List<String> lotIds,
  required List<Json> lots,
  ValueChanged<Json>? onTrace,
}) {
  final byId = {for (final lot in lots) lot['id']: lot};
  final chosen = [for (final id in lotIds) ?byId[id]];
  return showModalBottomSheet<void>(
    context: context,
    backgroundColor: niraPaper,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (context) => SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * .7,
        ),
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
          children: [
            Text(
              title,
              style: niraText(NiraType.section, weight: FontWeight.w600),
            ),
            const SizedBox(height: 2),
            Text(
              '${chosen.length} kloter dihitung dari nota yang sudah disahkan',
              style: agentLabel(),
            ),
            const SizedBox(height: NiraSpace.md),
            for (final lot in chosen)
              ListTile(
                contentPadding: EdgeInsets.zero,
                dense: true,
                title: Text(
                  '${lot['code']}',
                  style: niraText(NiraType.body, weight: FontWeight.w600),
                ),
                subtitle: Text(
                  [
                    '${lot['supplier']}',
                    if (agentNum(lot['brix']) case final brix?)
                      'brix ${agentNumber(brix, 1)}',
                    if (agentNum(lot['sugarKg']) case final sugar?
                        when (agentNum(lot['caneKg']) ?? 0) > 0)
                      'rendemen ${agentPercent(sugar / agentNum(lot['caneKg'])! * 100, 2)}',
                  ].join(', '),
                  style: agentLabel(),
                ),
                trailing: onTrace == null
                    ? null
                    : const Icon(Icons.chevron_right_rounded, size: 20),
                onTap: onTrace == null
                    ? null
                    : () {
                        Navigator.pop(context);
                        onTrace(lot);
                      },
              ),
          ],
        ),
      ),
    ),
  );
}

/// The periods every Agents tab offers, most recent first.
List<AgentPeriod> agentPeriods() => [
  AgentPeriod.lastDays(7),
  AgentPeriod.lastDays(30),
  AgentPeriod.month(0),
  AgentPeriod.month(-1),
];

/// A tab heading: the factory green with cane drawn on the right, and a mascot that steps out
/// of the card on the left. It names the tab and says what the owner gets from it.
class AgentBanner extends StatelessWidget {
  const AgentBanner({
    required this.mascot,
    required this.title,
    required this.subtitle,
    super.key,
  });

  final AgentMascot mascot;
  final String title, subtitle;

  @override
  Widget build(BuildContext context) => Semantics(
    header: true,
    label: '$title. $subtitle',
    excludeSemantics: true,
    child: SizedBox(
      height: 140,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned.fill(
            top: 20,
            child: Container(
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(16),
                gradient: const LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [Color(0xFF0B231A), Color(0xFF205D42), niraGreen],
                  stops: [0, .6, 1],
                ),
              ),
              child: Stack(
                children: [
                  Positioned.fill(
                    child: Image.asset(
                      'assets/sobatnira/art/hero-texture.jpg',
                      fit: BoxFit.cover,
                      opacity: const AlwaysStoppedAnimation(.14),
                      excludeFromSemantics: true,
                    ),
                  ),
                  Positioned(
                    right: -8,
                    top: 0,
                    bottom: 0,
                    width: 120,
                    child: Image.asset(
                      'assets/sobatnira/art/hero-cane.png',
                      fit: BoxFit.contain,
                      alignment: Alignment.bottomRight,
                      opacity: const AlwaysStoppedAnimation(.22),
                      excludeFromSemantics: true,
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(120, 12, 16, 12),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: niraText(
                            26,
                            color: Colors.white,
                            weight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          subtitle,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: niraText(
                            NiraType.caption,
                            color: const Color(0xE6FFFFFF),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          Positioned(
            left: -4,
            top: 0,
            bottom: 0,
            width: 120,
            child: Image.asset(
              mascot.path,
              fit: BoxFit.contain,
              alignment: Alignment.bottomCenter,
              excludeFromSemantics: true,
            ),
          ),
        ],
      ),
    ),
  );
}
