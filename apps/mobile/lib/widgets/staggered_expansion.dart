import 'package:flutter/material.dart';

class NiraStaggeredExpansion extends StatefulWidget {
  const NiraStaggeredExpansion({
    required this.expanded,
    required this.children,
    super.key,
  });
  final bool expanded;
  final List<Widget> children;

  @override
  State<NiraStaggeredExpansion> createState() => _NiraStaggeredExpansionState();
}

class _NiraStaggeredExpansionState extends State<NiraStaggeredExpansion>
    with SingleTickerProviderStateMixin {
  Duration get _duration => Duration(
    milliseconds: 420 + (widget.children.length - 1).clamp(0, 5) * 60,
  );
  late final _animation = AnimationController(
    vsync: this,
    value: widget.expanded ? 1 : 0,
    duration: _duration,
    reverseDuration: const Duration(milliseconds: 360),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _animation.value = widget.expanded ? 1 : 0;
    }
  }

  @override
  void didUpdateWidget(NiraStaggeredExpansion oldWidget) {
    super.didUpdateWidget(oldWidget);
    _animation.duration = _duration;
    if (MediaQuery.disableAnimationsOf(context)) {
      _animation.value = widget.expanded ? 1 : 0;
    } else if (oldWidget.expanded != widget.expanded) {
      widget.expanded ? _animation.forward() : _animation.reverse();
    }
  }

  @override
  void dispose() {
    _animation.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: _animation,
    builder: (context, _) {
      if (_animation.isDismissed && !widget.expanded) {
        return const SizedBox(width: double.infinity);
      }
      final reducedMotion = MediaQuery.disableAnimationsOf(context);
      return IgnorePointer(
        ignoring: !widget.expanded,
        child: ClipRect(
          child: SizeTransition(
            alignment: AlignmentDirectional.topStart,
            sizeFactor: _animation.drive(
              CurveTween(curve: Curves.easeInOutCubic),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const SizedBox(height: 8),
                for (final (index, child) in widget.children.indexed)
                  if (reducedMotion)
                    child
                  else
                    FadeTransition(
                      opacity: _animation.drive(
                        CurveTween(
                          curve: Interval(
                            index.clamp(0, 5) * .08,
                            .55 + index.clamp(0, 5) * .08,
                            curve: Curves.easeOutCubic,
                          ),
                        ),
                      ),
                      child: SlideTransition(
                        position:
                            Tween(
                              begin: const Offset(0, -.08),
                              end: Offset.zero,
                            ).animate(
                              _animation.drive(
                                CurveTween(
                                  curve: Interval(
                                    index.clamp(0, 5) * .08,
                                    .55 + index.clamp(0, 5) * .08,
                                    curve: Curves.easeOutCubic,
                                  ),
                                ),
                              ),
                            ),
                        child: child,
                      ),
                    ),
              ],
            ),
          ),
        ),
      );
    },
  );
}
