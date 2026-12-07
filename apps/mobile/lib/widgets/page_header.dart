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
    this.leadingIcon = Icons.chevron_left,
    this.leadingTooltip = 'Kembali',
    super.key,
  });

  static const titleSize = 18.0;

  final Widget title;
  final double? inset;
  final List<Widget> actions;
  final double? actionsWidth;
  final VoidCallback? onBack;
  final bool backEnabled;
  final IconData leadingIcon;
  final String leadingTooltip;

  @override
  Widget build(BuildContext context) {
    final gutter = inset ?? niraPageInset(context);
    return Container(
      color: niraPaper,
      padding: EdgeInsets.symmetric(horizontal: gutter),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final sides = (actionsWidth ?? 48.0 * actions.length).clamp(
            48.0,
            constraints.maxWidth < 144 ? 48.0 : constraints.maxWidth / 3,
          );
          return Row(
            children: [
              SizedBox(
                width: sides,
                child: Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: SizedBox.square(
                    dimension: 48,
                    child: IconButton(
                      tooltip: leadingTooltip,
                      onPressed: backEnabled
                          ? onBack ?? () => Navigator.maybePop(context)
                          : null,
                      color: niraGreen,
                      alignment: AlignmentDirectional.centerStart,
                      padding: EdgeInsets.zero,
                      style: ButtonStyle(
                        overlayColor: WidgetStateProperty.resolveWith(
                          (states) =>
                              states.contains(WidgetState.hovered) ||
                                  states.contains(WidgetState.pressed)
                              ? Colors.transparent
                              : null,
                        ),
                      ),
                      icon: Icon(leadingIcon, size: 23),
                    ),
                  ),
                ),
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: NiraSpace.xs),
                  child: Semantics(
                    container: true,
                    header: true,
                    child: DefaultTextStyle(
                      textAlign: TextAlign.center,
                      style: niraText(titleSize, weight: FontWeight.w700),
                      child: Center(child: title),
                    ),
                  ),
                ),
              ),
              SizedBox(
                width: sides,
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
