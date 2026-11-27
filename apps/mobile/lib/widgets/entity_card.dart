import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';
import 'kloter_cane_overlay.dart';
import 'summary_card.dart';

class NiraEntityCard extends StatelessWidget {
  const NiraEntityCard({
    required this.title,
    required this.subtitle,
    this.footnote,
    super.key,
  });

  final String title;
  final String subtitle;
  final String? footnote;

  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    clipBehavior: Clip.antiAlias,
    decoration: BoxDecoration(
      gradient: niraSummaryGradient,
      borderRadius: BorderRadius.circular(niraRadius),
    ),
    child: Stack(
      children: [
        const KloterCaneOverlay(),
        Padding(
          padding: const EdgeInsets.all(NiraSpace.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            spacing: NiraSpace.xs,
            children: [
              Text(
                title,
                style: niraText(
                  NiraType.title,
                  color: niraYellow,
                  weight: FontWeight.w700,
                ),
              ),
              Text(
                subtitle,
                style: niraText(NiraType.body, color: Colors.white),
              ),
              if (footnote case final note?)
                Text(
                  note,
                  style: niraText(NiraType.caption, color: Colors.white),
                ),
            ],
          ),
        ),
      ],
    ),
  );
}
