import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/adaptive_value.dart';
import '../../widgets/kloter_cane_overlay.dart';
import '../../widgets/review_status_label.dart';
import 'demo_production.dart';
import 'kloter_review_notes.dart';

class KloterCard extends StatelessWidget {
  const KloterCard({
    required this.kloter,
    required this.onTap,
    this.reviewStatuses = const [],
    super.key,
  });

  final DemoKloter kloter;
  final VoidCallback onTap;
  final List<String> reviewStatuses;

  @override
  Widget build(BuildContext context) {
    final pending = kloter.status == KloterStatus.review;
    final foreground = pending ? const Color(0xFF123A2C) : Colors.white;
    final titleColor = pending ? foreground : niraYellow;
    final status = kloter.statusLabel;
    const detailWeight = FontWeight.w500;
    return Semantics(
      label: '${kloter.code}, $status',
      button: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
          boxShadow: const [niraShadow],
          borderRadius: BorderRadius.circular(niraRadius),
        ),
        child: Material(
          color: pending ? const Color(0xFFCFA331) : niraGreen,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(niraRadius),
            side: BorderSide(
              color: pending ? niraOchre : const Color(0xFF286348),
              width: 1,
            ),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            overlayColor: niraGreenOverlay,
            child: Stack(
              children: [
                KloterCaneOverlay(pending: pending),
                ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 83),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: NiraSpace.md,
                      vertical: NiraSpace.sm,
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(
                          width: double.infinity,
                          child: Wrap(
                            alignment: WrapAlignment.spaceBetween,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            spacing: NiraSpace.sm,
                            runSpacing: NiraSpace.xs,
                            children: [
                              Text(
                                kloter.code,
                                style: niraText(
                                  NiraType.section,
                                  color: titleColor,
                                  weight: FontWeight.w700,
                                ),
                              ),
                              ReviewStatusLabel(
                                pending: pending,
                                label: status,
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: NiraSpace.xs),
                        if (reviewStatuses.isNotEmpty) ...[
                          Wrap(
                            spacing: NiraSpace.xs,
                            runSpacing: NiraSpace.xs,
                            children: [
                              for (final status in reviewStatuses)
                                NotaReviewStatus(status),
                            ],
                          ),
                          const SizedBox(height: NiraSpace.xs),
                        ],
                        Text(
                          kloter.supplier,
                          style: niraText(
                            NiraType.body,
                            color: foreground,
                            weight: detailWeight,
                          ),
                        ),
                        const SizedBox(height: NiraSpace.xs),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Expanded(
                              child: NiraValue(
                                kloter.weight,
                                label: 'Tebu bersih',
                                style: niraText(
                                  NiraType.body,
                                  color: foreground,
                                  weight: detailWeight,
                                ),
                              ),
                            ),
                            const SizedBox(width: NiraSpace.sm),
                            Expanded(
                              child: Text(
                                formatDate(kloter.date),
                                textAlign: TextAlign.end,
                                style: niraText(
                                  NiraType.caption,
                                  color: foreground,
                                  weight: detailWeight,
                                ),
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
      ),
    );
  }
}
