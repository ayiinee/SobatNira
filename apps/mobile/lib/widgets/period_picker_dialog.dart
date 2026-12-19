import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';

class PeriodPickerDialog extends StatelessWidget {
  const PeriodPickerDialog({
    this.title,
    this.description,
    required this.calendar,
    required this.startDate,
    required this.endDate,
    required this.applyLabel,
    required this.onApply,
    this.controls,
    this.cancelTooltip,
    super.key,
  });

  final String applyLabel;
  final String? title, description;
  final String? startDate, endDate, cancelTooltip;
  final Widget calendar;
  final Widget? controls;
  final VoidCallback? onApply;

  static const _actionStyle = ButtonStyle(
    minimumSize: WidgetStatePropertyAll(Size(0, 44)),
    padding: WidgetStatePropertyAll(
      EdgeInsets.symmetric(horizontal: NiraSpace.sm, vertical: NiraSpace.xs),
    ),
    shape: WidgetStatePropertyAll(
      RoundedRectangleBorder(
        borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => Dialog(
    insetPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 16),
    constraints: const BoxConstraints(maxWidth: 660),
    backgroundColor: Colors.white,
    elevation: 0,
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
    clipBehavior: Clip.antiAlias,
    child: Padding(
      padding: const EdgeInsets.all(NiraSpace.md),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (title case final heading?) ...[
            Row(
              spacing: NiraSpace.sm,
              children: [
                const CircleAvatar(
                  radius: 18,
                  backgroundColor: Color(0xFFE5F0E5),
                  child: Icon(
                    Icons.calendar_month_outlined,
                    size: 19,
                    color: niraGreen,
                  ),
                ),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: NiraSpace.xs,
                    children: [
                      Semantics(
                        header: true,
                        child: Text(
                          heading,
                          style: niraText(
                            NiraType.section,
                            weight: FontWeight.w700,
                          ),
                        ),
                      ),
                      if (description case final text?)
                        Text(
                          text,
                          style: niraText(NiraType.caption, color: niraLeaf),
                        ),
                    ],
                  ),
                ),
              ],
            ),
            const Divider(height: 20, color: niraLine),
          ],
          Flexible(
            child: SingleChildScrollView(
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final canSplit =
                      constraints.maxWidth >=
                      540 * MediaQuery.textScalerOf(context).scale(1);
                  final dates = [
                    _DateDisplay(label: 'Tanggal awal', value: startDate),
                    _DateDisplay(label: 'Tanggal akhir', value: endDate),
                  ];
                  if (canSplit) {
                    return Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      spacing: NiraSpace.md,
                      children: [
                        Expanded(flex: 3, child: calendar),
                        Expanded(
                          flex: 2,
                          child: DecoratedBox(
                            decoration: const BoxDecoration(
                              border: Border(left: BorderSide(color: niraLine)),
                            ),
                            child: Padding(
                              padding: const EdgeInsets.only(
                                left: NiraSpace.md,
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                spacing: NiraSpace.md,
                                children: [...dates, ?controls],
                              ),
                            ),
                          ),
                        ),
                      ],
                    );
                  }
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: NiraSpace.sm,
                    children: [
                      ?controls,
                      calendar,
                      if (constraints.maxWidth >=
                          245 * MediaQuery.textScalerOf(context).scale(1))
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          spacing: NiraSpace.sm,
                          children: [
                            for (final date in dates) Expanded(child: date),
                          ],
                        )
                      else
                        ...dates,
                    ],
                  );
                },
              ),
            ),
          ),
          const Divider(height: 20, color: niraLine),
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(
                  child: Tooltip(
                    message: cancelTooltip ?? 'Tutup kalender',
                    child: OutlinedButton(
                      style: _actionStyle,
                      onPressed: () => Navigator.pop(context),
                      child: const Text('Batal', textAlign: TextAlign.center),
                    ),
                  ),
                ),
                const VerticalDivider(width: 16, thickness: 1, color: niraLine),
                Expanded(
                  child: FilledButton(
                    style: _actionStyle,
                    onPressed: onApply,
                    child: Text(applyLabel, textAlign: TextAlign.center),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}

class _DateDisplay extends StatelessWidget {
  const _DateDisplay({required this.label, this.value});

  final String label;
  final String? value;

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: NiraSpace.xs,
      children: [
        Text(label, style: niraText(NiraType.caption, weight: FontWeight.w600)),
        DecoratedBox(
          decoration: BoxDecoration(
            border: Border.all(color: niraLine),
            borderRadius: BorderRadius.circular(niraRadius),
          ),
          child: Padding(
            padding: const EdgeInsets.all(NiraSpace.sm),
            child: Text(value ?? '—', style: niraText(NiraType.caption)),
          ),
        ),
      ],
    ),
  );
}
