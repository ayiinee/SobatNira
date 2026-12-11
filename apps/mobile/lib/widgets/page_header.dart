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
    this.gradient = false,
    this.summary,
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
  final bool gradient;
  final Widget? summary;
  final IconData? leadingIcon;
  final String leadingTooltip;

  @override
  Widget build(BuildContext context) {
    final gutter = inset ?? niraPageInset(context);
    final back = backEnabled
        ? onBack ?? () => Navigator.maybePop(context)
        : null;
    final header = Container(
      color: gradient ? null : niraPaper,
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
                child: showBack
                    ? Align(
                        alignment: AlignmentDirectional.centerStart,
                        child: SizedBox.square(
                          dimension: 48,
                          child: IconButton(
                            tooltip: leadingTooltip,
                            onPressed: back,
                            color: gradient ? niraPaper : niraGreen,
                            alignment: gradient
                                ? Alignment.center
                                : AlignmentDirectional.centerStart,
                            padding: EdgeInsets.zero,
                            style: gradient
                                ? null
                                : ButtonStyle(
                                    overlayColor:
                                        WidgetStateProperty.resolveWith(
                                          (states) =>
                                              states.contains(
                                                    WidgetState.hovered,
                                                  ) ||
                                                  states.contains(
                                                    WidgetState.pressed,
                                                  )
                                              ? Colors.transparent
                                              : null,
                                        ),
                                  ),
                            icon: Icon(
                              leadingIcon ??
                                  (gradient
                                      ? Icons.arrow_back_rounded
                                      : Icons.chevron_left),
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
                        gradient ? NiraType.title : titleSize,
                        color: gradient ? niraPaper : niraGreen,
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
    if (gradient) {
      return Stack(
        children: [
          Positioned.fill(
            bottom: summary == null ? 0 : NiraSpace.xl,
            child: const DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.vertical(
                  bottom: Radius.circular(36),
                ),
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [Color(0xFF102E24), niraGreen],
                ),
              ),
            ),
          ),
          Padding(
            padding: EdgeInsets.only(
              top: showBack ? NiraSpace.sm : NiraSpace.xl,
              bottom: summary == null ? NiraSpace.lg : 0,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                header,
                if (summary case final card?) ...[
                  const SizedBox(height: NiraSpace.lg),
                  Padding(
                    padding: EdgeInsets.symmetric(horizontal: gutter),
                    child: card,
                  ),
                ],
              ],
            ),
          ),
        ],
      );
    }
    return header;
  }
}
