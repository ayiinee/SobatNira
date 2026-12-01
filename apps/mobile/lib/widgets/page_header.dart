import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';

class NiraPageHeader extends StatelessWidget {
  const NiraPageHeader({
    required this.title,
    this.inset,
    this.actions = const [],
    this.actionsWidth,
    this.onBack,
    this.backEnabled = true,
    super.key,
  });

  final Widget title;
  final double? inset;
  final List<Widget> actions;
  final double? actionsWidth;
  final VoidCallback? onBack;
  final bool backEnabled;

  @override
  Widget build(BuildContext context) {
    final gutter = inset ?? niraPageInset(context);
    return Padding(
      padding: EdgeInsets.symmetric(horizontal: gutter),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final trailingWidth = (actionsWidth ?? 48.0 * actions.length).clamp(
            48.0,
            constraints.maxWidth < 144 ? 48.0 : constraints.maxWidth / 3,
          );
          return Row(
            children: [
              SizedBox.square(
                dimension: 48,
                child: IconButton(
                  tooltip: 'Kembali',
                  onPressed: backEnabled
                      ? onBack ?? () => Navigator.maybePop(context)
                      : null,
                  style: IconButton.styleFrom(
                    foregroundColor: niraGreen,
                    alignment: AlignmentDirectional.centerStart,
                    padding: EdgeInsets.zero,
                  ),
                  icon: const Icon(Icons.chevron_left, size: 23),
                ),
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: NiraSpace.md),
                  child: Semantics(
                    container: true,
                    header: true,
                    child: DefaultTextStyle(
                      style: niraText(NiraType.title, weight: FontWeight.w700),
                      child: title,
                    ),
                  ),
                ),
              ),
              if (actions.isNotEmpty)
                SizedBox(
                  width: trailingWidth,
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      for (final action in actions) Flexible(child: action),
                    ],
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}
