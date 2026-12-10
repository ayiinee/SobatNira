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
    this.showBack = true,
    this.outlinedBack = false,
    this.leadingIcon,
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
  final bool showBack;
  final bool outlinedBack;
  final IconData? leadingIcon;
  final String leadingTooltip;

  @override
  Widget build(BuildContext context) {
    final gutter = inset ?? niraPageInset(context);
    final back = backEnabled
        ? onBack ?? () => Navigator.maybePop(context)
        : null;
    final header = Container(
      color: niraPaper,
      padding: outlinedBack
          ? EdgeInsets.fromLTRB(gutter, NiraSpace.xs, gutter, NiraSpace.md)
          : EdgeInsets.symmetric(horizontal: gutter),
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
                child: showBack
                    ? Align(
                        alignment: AlignmentDirectional.centerStart,
                        child: SizedBox.square(
                          dimension: 48,
                          child: outlinedBack
                              ? IconButton.outlined(
                                  tooltip: leadingTooltip,
                                  onPressed: back,
                                  style: IconButton.styleFrom(
                                    foregroundColor: niraGreen,
                                    side: const BorderSide(color: niraLine),
                                    backgroundColor: Colors.white,
                                  ),
                                  icon: Icon(
                                    leadingIcon ?? Icons.arrow_back_rounded,
                                  ),
                                )
                              : IconButton(
                                  tooltip: leadingTooltip,
                                  onPressed: back,
                                  color: niraGreen,
                                  alignment: AlignmentDirectional.centerStart,
                                  padding: EdgeInsets.zero,
                                  icon: Icon(
                                    leadingIcon ?? Icons.chevron_left,
                                    size: 23,
                                  ),
                                ),
                        ),
                      )
                    : null,
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: NiraSpace.xs),
                  child: Semantics(
                    container: true,
                    header: true,
                    child: DefaultTextStyle(
                      textAlign: TextAlign.center,
                      style: niraText(
                        outlinedBack ? NiraType.metric : titleSize,
                        weight: FontWeight.w700,
                      ),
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
    if (!outlinedBack) return header;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        header,
        const SizedBox(
          height: 6,
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Color(0x1C0B231A), Color(0x000B231A)],
              ),
            ),
          ),
        ),
      ],
    );
  }
}
