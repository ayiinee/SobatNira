import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';
import 'page_header.dart';

class SettingsPageFrame extends StatelessWidget {
  const SettingsPageFrame({
    required this.title,
    required this.onNavigate,
    required this.children,
    this.subtitle,
    this.bottomAction,
    this.tab = NiraTab.pengaturan,
    this.hideNavigationWhileEditing = false,
    this.keepTitleVisible = false,
    super.key,
  });

  final String title;
  final String? subtitle;
  final ValueChanged<NiraTab> onNavigate;
  final List<Widget> children;
  final Widget? bottomAction;
  final NiraTab tab;
  final bool hideNavigationWhileEditing;
  final bool keepTitleVisible;

  @override
  Widget build(BuildContext context) {
    final fromHome = tab == NiraTab.beranda;
    final gradientHeader = tab == NiraTab.pengaturan;
    final visibleSubtitle = gradientHeader ? null : subtitle;
    final pinHeading =
        keepTitleVisible ||
        (fromHome &&
            MediaQuery.sizeOf(context).height >= 500 &&
            MediaQuery.viewInsetsOf(context).bottom == 0 &&
            MediaQuery.textScalerOf(context).scale(NiraPageHeader.titleSize) <
                36);
    final heading = NiraPageHeader(
      title: Text(title),
      showTitle: !gradientHeader,
      gradient: gradientHeader,
    );
    final content = ListView(
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      padding: EdgeInsets.only(
        top: gradientHeader && !pinHeading ? 0 : NiraSpace.sm,
        bottom: NiraSpace.sm,
      ),
      children: [
        if (!pinHeading) heading,
        if (gradientHeader && !pinHeading) const SizedBox(height: NiraSpace.sm),
        Padding(
          padding: EdgeInsets.symmetric(horizontal: niraPageInset(context)),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (visibleSubtitle != null)
                Padding(
                  padding: const EdgeInsets.only(top: NiraSpace.xs),
                  child: Text(
                    visibleSubtitle,
                    style: niraText(
                      keepTitleVisible ? NiraType.body : NiraType.caption,
                      color: niraLeaf,
                    ),
                  ),
                ),
              SizedBox(
                height:
                    visibleSubtitle == null &&
                        (gradientHeader || keepTitleVisible || fromHome)
                    ? NiraSpace.xs
                    : NiraSpace.lg,
              ),
              ...children,
            ],
          ),
        ),
      ],
    );
    return NiraScaffold(
      tab: tab,
      topGap: gradientHeader ? 0 : (fromHome ? NiraSpace.xs : NiraSpace.md),
      hideNavigationWhileEditing: hideNavigationWhileEditing,
      onNavigate: onNavigate,
      bottomAction: bottomAction,
      body: pinHeading
          ? Column(
              children: [
                if (gradientHeader)
                  heading
                else
                  Padding(
                    padding: EdgeInsets.only(top: fromHome ? 0 : NiraSpace.sm),
                    child: heading,
                  ),
                Expanded(child: content),
              ],
            )
          : content,
    );
  }
}

class SettingsGroup extends StatelessWidget {
  const SettingsGroup({
    required this.title,
    required this.rows,
    this.dividerIndent = NiraSpace.lg,
    this.rowPadding = EdgeInsets.zero,
    super.key,
  });

  final String title;
  final List<Widget> rows;
  final double dividerIndent;
  final EdgeInsetsGeometry rowPadding;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      SettingsHeading(title),
      const SizedBox(height: NiraSpace.sm),
      SettingsRows(
        rows: rows,
        dividerIndent: dividerIndent,
        rowPadding: rowPadding,
      ),
    ],
  );
}

class SettingsHeading extends StatelessWidget {
  const SettingsHeading(this.label, {this.weight = FontWeight.w600, super.key});

  final String label;
  final FontWeight weight;

  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    headingLevel: 2,
    child: Text(label, style: niraText(NiraType.section, weight: weight)),
  );
}

class SettingsRows extends StatelessWidget {
  const SettingsRows({
    required this.rows,
    this.dividerIndent = NiraSpace.lg,
    this.dividerEndIndent = NiraSpace.lg,
    this.rowPadding = EdgeInsets.zero,
    this.elevation = 0,
    super.key,
  });

  final List<Widget> rows;
  final double dividerIndent;
  final double dividerEndIndent;
  final EdgeInsetsGeometry rowPadding;
  final double elevation;

  @override
  Widget build(BuildContext context) => SettingsPanel(
    padding: EdgeInsets.zero,
    elevation: elevation,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (index, row) in rows.indexed) ...[
          if (index > 0)
            Divider(
              height: 1,
              thickness: 1,
              color: niraLine,
              indent: dividerIndent,
              endIndent: dividerEndIndent,
            ),
          Padding(padding: rowPadding, child: row),
        ],
      ],
    ),
  );
}

class SettingsRecordTile extends StatelessWidget {
  const SettingsRecordTile({
    required this.title,
    this.detail,
    this.status,
    this.trailing,
    this.onTap,
    super.key,
  });

  final String title;
  final String? detail;
  final Widget? status;
  final Widget? trailing;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => ListTile(
    internalAddSemanticForOnTap: true,
    contentPadding: const EdgeInsets.symmetric(horizontal: NiraSpace.lg),
    minVerticalPadding: NiraSpace.md,
    horizontalTitleGap: NiraSpace.sm,
    title: Wrap(
      spacing: NiraSpace.sm,
      runSpacing: NiraSpace.xs,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Text(title, style: niraText(NiraType.body, weight: FontWeight.w600)),
        ?status,
      ],
    ),
    subtitle: detail == null || detail!.isEmpty ? null : SettingsNote(detail!),
    trailing:
        trailing ??
        (onTap == null
            ? null
            : const Icon(Icons.chevron_right, color: niraGreen, size: 20)),
    onTap: onTap,
  );
}

class SettingsStatus extends StatelessWidget {
  const SettingsStatus(this.label, {this.active = true, super.key});

  final String label;
  final bool active;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: active
          ? niraGreen.withValues(alpha: .08)
          : niraLine.withValues(alpha: .55),
      borderRadius: BorderRadius.circular(niraRadius),
    ),
    child: Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: NiraSpace.sm,
        vertical: NiraSpace.xs,
      ),
      child: Text(
        label,
        style: niraText(NiraType.caption, weight: FontWeight.w600),
      ),
    ),
  );
}

class SettingsPanel extends StatelessWidget {
  const SettingsPanel({
    required this.child,
    this.padding = const EdgeInsets.all(NiraSpace.lg),
    this.elevation = 0,
    super.key,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final double elevation;

  @override
  Widget build(BuildContext context) => Material(
    color: Colors.white,
    elevation: elevation,
    shadowColor: const Color(0x33174B35),
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.all(Radius.circular(niraRadius * 1.5)),
      side: BorderSide(color: niraLine),
    ),
    clipBehavior: Clip.antiAlias,
    child: Padding(padding: padding, child: child),
  );
}

class SettingsInfoRow extends StatelessWidget {
  const SettingsInfoRow({
    required this.icon,
    required this.title,
    this.description,
    this.status,
    super.key,
  });

  final IconData icon;
  final String title;
  final String? description;
  final Widget? status;

  @override
  Widget build(BuildContext context) => Row(
    crossAxisAlignment: CrossAxisAlignment.center,
    children: [
      ExcludeSemantics(
        child: SizedBox.square(
          dimension: 36,
          child: Icon(icon, color: niraGreen, size: 20),
        ),
      ),
      const SizedBox(width: NiraSpace.md),
      Expanded(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              spacing: NiraSpace.sm,
              runSpacing: NiraSpace.xs,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  title,
                  style: niraText(NiraType.section, weight: FontWeight.w700),
                ),
                ?status,
              ],
            ),
            if (description != null) ...[
              const SizedBox(height: NiraSpace.xs),
              Text(
                description!,
                style: niraText(NiraType.body, color: niraLeaf),
              ),
            ],
          ],
        ),
      ),
    ],
  );
}

class SettingsMessage extends StatelessWidget {
  const SettingsMessage({
    required this.icon,
    required this.message,
    this.title,
    this.pending = false,
    super.key,
  });

  final IconData icon;
  final String message;
  final String? title;
  final bool pending;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(NiraSpace.lg),
    decoration: BoxDecoration(
      color: pending
          ? niraYellow.withValues(alpha: .17)
          : niraGreen.withValues(alpha: .06),
      borderRadius: BorderRadius.circular(niraRadius * 1.5),
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ExcludeSemantics(child: Icon(icon, color: niraGreen, size: 20)),
        const SizedBox(width: NiraSpace.md),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (title != null) ...[
                Text(
                  title!,
                  style: niraText(NiraType.body, weight: FontWeight.w700),
                ),
                const SizedBox(height: NiraSpace.xs),
              ],
              Text(message, style: niraText(NiraType.body)),
            ],
          ),
        ),
      ],
    ),
  );
}

InputDecoration settingsInputDecoration(
  String label, {
  String? hint,
  String? prefix,
  String? suffix,
}) {
  const border = OutlineInputBorder(
    borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
    borderSide: BorderSide(color: niraLeaf),
  );
  return InputDecoration(
    labelText: label,
    hintText: hint,
    prefixText: prefix,
    suffixText: suffix,
    filled: true,
    fillColor: Colors.white,
    helperMaxLines: 3,
    errorMaxLines: 3,
    contentPadding: const EdgeInsets.symmetric(
      horizontal: NiraSpace.md,
      vertical: NiraSpace.lg,
    ),
    enabledBorder: border,
    disabledBorder: border.copyWith(
      borderSide: const BorderSide(color: niraLine),
    ),
    border: border,
    focusedBorder: border.copyWith(
      borderSide: const BorderSide(color: niraGreen, width: 2),
    ),
  );
}

class SettingsNote extends StatelessWidget {
  const SettingsNote(this.message, {super.key});
  final String message;

  @override
  Widget build(BuildContext context) =>
      Text(message, style: niraText(NiraType.caption, color: niraLeaf));
}
