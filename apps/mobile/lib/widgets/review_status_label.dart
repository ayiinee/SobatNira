import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';

class ReviewStatusLabel extends StatelessWidget {
  const ReviewStatusLabel({
    required this.pending,
    this.label,
    this.onGoldSurface = false,
    super.key,
  });
  final bool pending;
  final String? label;
  final bool onGoldSurface;

  @override
  Widget build(BuildContext context) {
    final lightBadge = pending && !onGoldSurface;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
      decoration: BoxDecoration(
        color: lightBadge ? const Color(0xFFF1E5C8) : const Color(0x26000000),
        borderRadius: BorderRadius.circular(4),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          ExcludeSemantics(
            child: Icon(
              pending ? Icons.watch_later_rounded : Icons.check_circle_rounded,
              color: lightBadge ? niraGreen : Colors.white,
              size: 12,
            ),
          ),
          const SizedBox(width: NiraSpace.xs),
          Flexible(
            child: Text(
              label ?? (pending ? 'Perlu ditinjau' : 'Tervalidasi'),
              style: niraText(
                NiraType.caption,
                color: lightBadge ? niraGreen : Colors.white,
                weight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
