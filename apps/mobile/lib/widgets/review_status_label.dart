import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';

class ReviewStatusLabel extends StatelessWidget {
  const ReviewStatusLabel({
    required bool this.pending,
    this.label,
    this.onGreenSurface = false,
    super.key,
  });

  const ReviewStatusLabel.neutral({required String this.label, super.key})
    : pending = null,
      onGreenSurface = false;

  final bool? pending;
  final String? label;
  final bool onGreenSurface;

  @override
  Widget build(BuildContext context) {
    final (background, foreground, icon) = switch (pending) {
      null => (
        const Color(0xFFE5E8E4),
        const Color(0xFF394C41),
        Icons.remove_circle_outline_rounded,
      ),
      true => (
        onGreenSurface ? const Color(0xFF103B29) : const Color(0xFFB08B2A),
        Colors.white,
        Icons.watch_later_rounded,
      ),
      false => (
        const Color(0xFF103B29),
        Colors.white,
        Icons.check_circle_rounded,
      ),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(4),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          ExcludeSemantics(child: Icon(icon, color: foreground, size: 12)),
          const SizedBox(width: NiraSpace.xs),
          Flexible(
            child: Text(
              label ?? (pending == true ? 'Perlu ditinjau' : 'Tervalidasi'),
              style: niraText(
                NiraType.caption,
                color: foreground,
                weight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
