import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';
import 'adaptive_value.dart';
import 'cane_motif.dart';
import 'summary_card.dart';

class ReportSummaryCard extends StatelessWidget {
  const ReportSummaryCard({
    required this.title,
    required this.value,
    required this.factoryName,
    this.period,
    this.periodSemantics,
    this.coverage,
    this.note,
    this.action,
    this.synthetic = false,
    this.compact = false,
    super.key,
  });

  final String title;
  final String value;
  final String factoryName;
  final String? period;
  final String? periodSemantics;
  final String? coverage;
  final String? note;
  final Widget? action;
  final bool synthetic;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final label = niraText(
      NiraType.caption,
      color: Colors.white,
      height: compact ? 1.2 : null,
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(
            compact ? niraRadius : niraRadius - 2,
          ),
          child: DecoratedBox(
            decoration: const BoxDecoration(gradient: niraSummaryGradient),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Stack(
                  children: [
                    const Positioned.fill(
                      child: IgnorePointer(
                        child: ClipRect(
                          child: CustomPaint(painter: CanePatternPainter()),
                        ),
                      ),
                    ),
                    Padding(
                      padding: EdgeInsets.symmetric(
                        vertical: compact ? NiraSpace.sm : NiraSpace.md,
                        horizontal: NiraSpace.lg,
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        spacing: NiraSpace.sm,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              spacing: NiraSpace.xs,
                              children: [
                                Text(
                                  title,
                                  style: niraText(
                                    NiraType.section,
                                    color: Colors.white,
                                    weight: FontWeight.w700,
                                    height: compact ? 1.2 : null,
                                  ),
                                ),
                                NiraValue(
                                  value,
                                  label: title,
                                  style: niraText(
                                    NiraType.metric,
                                    color: niraYellow,
                                    weight: FontWeight.w700,
                                    height: compact ? 1.2 : null,
                                  ),
                                ),
                                if (coverage case final text?)
                                  Text(text, style: label),
                                if (note case final text?)
                                  Text(text, style: label),
                              ],
                            ),
                          ),
                          ?action,
                        ],
                      ),
                    ),
                  ],
                ),
                DecoratedBox(
                  decoration: const BoxDecoration(
                    color: Color(0x60051C17),
                    border: Border(top: BorderSide(color: Colors.white24)),
                  ),
                  child: Padding(
                    padding: compact
                        ? const EdgeInsets.symmetric(
                            horizontal: NiraSpace.lg,
                            vertical: NiraSpace.sm,
                          )
                        : const EdgeInsets.all(NiraSpace.md),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      spacing: NiraSpace.xs,
                      children: [
                        Row(
                          spacing: NiraSpace.xs,
                          children: [
                            const Icon(
                              Icons.factory_outlined,
                              size: 16,
                              color: Colors.white,
                            ),
                            Flexible(child: Text('Nama pabrik', style: label)),
                          ],
                        ),
                        Padding(
                          padding: EdgeInsetsDirectional.only(
                            start: period == null ? 0 : 16 + NiraSpace.xs,
                          ),
                          child: Text(factoryName, style: label),
                        ),
                        if (period case final text?)
                          Row(
                            spacing: NiraSpace.xs,
                            children: [
                              const Icon(
                                Icons.calendar_month_outlined,
                                size: 16,
                                color: Colors.white,
                              ),
                              Flexible(
                                child: Text(
                                  text,
                                  style: label,
                                  semanticsLabel:
                                      'Periode laporan, ${periodSemantics ?? text}',
                                ),
                              ),
                            ],
                          ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        if (synthetic)
          Padding(
            padding: const EdgeInsets.only(top: NiraSpace.sm),
            child: Align(
              alignment: Alignment.centerLeft,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: niraYellow.withValues(alpha: .35),
                  borderRadius: BorderRadius.circular(niraRadius),
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: NiraSpace.sm,
                    vertical: NiraSpace.xs,
                  ),
                  child: Text(
                    'Data contoh',
                    style: niraText(NiraType.body, weight: FontWeight.w700),
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class ReportPeriodButton extends StatelessWidget {
  const ReportPeriodButton({required this.onPressed, super.key});

  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => IconButton.filled(
    tooltip: 'Pilih periode laporan',
    onPressed: onPressed,
    style: IconButton.styleFrom(
      backgroundColor: niraPaper,
      foregroundColor: niraGreen,
      minimumSize: const Size.square(48),
      visualDensity: VisualDensity.standard,
      elevation: 2,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(niraRadius - 2),
      ),
    ),
    icon: const NiraIcon('calendar', 22, color: niraGreen),
  );
}
