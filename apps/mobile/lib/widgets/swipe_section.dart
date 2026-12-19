import 'package:flutter/material.dart';

/// Horizontal swipe navigation that keeps the current section's widget state.
class NiraSwipeSection extends StatefulWidget {
  const NiraSwipeSection({
    required this.index,
    required this.count,
    required this.onChanged,
    required this.child,
    super.key,
  });
  final int index, count;
  final ValueChanged<int> onChanged;
  final Widget child;

  @override
  State<NiraSwipeSection> createState() => _NiraSwipeSectionState();
}

class _NiraSwipeSectionState extends State<NiraSwipeSection>
    with SingleTickerProviderStateMixin {
  late final _motion = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 220),
    value: 1,
  );
  double _distance = 0;
  double _direction = 1;

  @override
  void didUpdateWidget(NiraSwipeSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.index != widget.index) {
      _distance = 0;
      _direction = widget.index > oldWidget.index ? 1 : -1;
      if (MediaQuery.disableAnimationsOf(context)) {
        _motion.value = 1;
      } else {
        _motion.forward(from: 0);
      }
    }
  }

  @override
  void dispose() {
    _motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      final width = box.maxWidth.isFinite && box.maxWidth > 0
          ? box.maxWidth
          : 1.0;
      return GestureDetector(
        behavior: HitTestBehavior.opaque,
        onHorizontalDragUpdate: (event) => setState(() {
          _distance = (_distance + event.delta.dx).clamp(
            -width * .3,
            width * .3,
          );
        }),
        onHorizontalDragCancel: () => setState(() => _distance = 0),
        onHorizontalDragEnd: (event) {
          final speed = event.primaryVelocity ?? 0;
          final movement = speed.abs() > 350 ? speed : _distance;
          final change = speed.abs() > 350 || _distance.abs() > 40;
          setState(() => _distance = 0);
          if (!change) return;
          final next = widget.index + (movement < 0 ? 1 : -1);
          if (next >= 0 && next < widget.count) widget.onChanged(next);
        },
        child: ClipRect(
          child: AnimatedBuilder(
            animation: _motion,
            child: widget.child,
            builder: (context, child) => FractionalTranslation(
              translation: Offset(
                _distance / width +
                    _direction *
                        .12 *
                        (1 - Curves.easeOutCubic.transform(_motion.value)),
                0,
              ),
              child: child,
            ),
          ),
        ),
      );
    },
  );
}
