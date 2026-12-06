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
    this.leadingIcon = Icons.arrow_back_rounded,
    this.leadingTooltip = 'Kembali',
    super.key,
  });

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
    return Padding(
      padding: EdgeInsets.fromLTRB(gutter, NiraSpace.xs, gutter, NiraSpace.md),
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
                    child: IconButton.outlined(
                      tooltip: leadingTooltip,
                      onPressed: backEnabled
                          ? onBack ?? () => Navigator.maybePop(context)
                          : null,
                      style: IconButton.styleFrom(
                        foregroundColor: niraGreen,
                        side: const BorderSide(color: niraLine),
                        backgroundColor: Colors.white,
                      ),
                      icon: Icon(leadingIcon),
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
                      style: niraText(NiraType.metric, weight: FontWeight.w700),
                      child: title,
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
