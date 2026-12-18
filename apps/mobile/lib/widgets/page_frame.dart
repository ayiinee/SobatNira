import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';
import 'page_header.dart';

/// A page frame with optional navigation and the outlined detail header.
class NiraPageScaffold extends StatelessWidget {
  const NiraPageScaffold({
    required this.title,
    required this.body,
    this.actions = const [],
    this.actionsWidth,
    this.onNavigate,
    this.tab = NiraTab.kloter,
    this.detailHeader = false,
    super.key,
  });

  final Widget title, body;
  final List<Widget> actions;
  final double? actionsWidth;
  final ValueChanged<NiraTab>? onNavigate;
  final NiraTab tab;
  final bool detailHeader;

  @override
  Widget build(BuildContext context) {
    const inputBorder = OutlineInputBorder(
      borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
      borderSide: BorderSide(color: niraGreen),
    );
    final content = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        NiraPageHeader(
          title: title,
          showTitle: tab != NiraTab.pengaturan,
          actions: actions,
          actionsWidth: actionsWidth,
          outlinedBack: detailHeader,
          gradient: tab == NiraTab.pengaturan,
        ),
        Expanded(
          child: MediaQuery.removePadding(
            context: context,
            removeTop: true,
            child: body,
          ),
        ),
      ],
    );
    final themedContent = Theme(
      data: Theme.of(context).copyWith(
        inputDecorationTheme: Theme.of(context).inputDecorationTheme.copyWith(
          enabledBorder: inputBorder,
          border: inputBorder,
          errorMaxLines: 3,
          helperMaxLines: 3,
          contentPadding: const EdgeInsets.symmetric(
            horizontal: NiraSpace.md,
            vertical: NiraSpace.lg,
          ),
        ),
      ),
      child: content,
    );
    if (onNavigate case final navigate?) {
      return NiraScaffold(
        tab: tab,
        topGap: tab == NiraTab.pengaturan ? 0 : NiraSpace.md,
        onNavigate: navigate,
        body: themedContent,
      );
    }
    final short =
        MediaQuery.sizeOf(context).height -
            MediaQuery.viewPaddingOf(context).vertical <
        500;
    final topGap = detailHeader ? (short ? NiraSpace.xs : NiraSpace.md) : 0.0;
    return Scaffold(
      backgroundColor: niraPaper,
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: niraMaxContentWidth),
            child: Padding(
              padding: EdgeInsets.only(top: topGap),
              child: themedContent,
            ),
          ),
        ),
      ),
    );
  }
}
