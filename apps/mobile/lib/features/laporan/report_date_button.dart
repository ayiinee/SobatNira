import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';

class ReportDateButton extends StatelessWidget {
  const ReportDateButton({required this.onPressed, super.key});
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    label: 'Filter tanggal laporan',
    button: true,
    enabled: onPressed != null,
    onTap: onPressed,
    excludeSemantics: true,
    child: Tooltip(
      message: 'Filter tanggal laporan',
      excludeFromSemantics: true,
      child: Material(
        color: onPressed == null ? niraMuted : niraGreen,
        borderRadius: BorderRadius.circular(niraRadius),
        child: InkWell(
          onTap: onPressed,
          overlayColor: niraGreenOverlay,
          borderRadius: BorderRadius.circular(niraRadius),
          child: const SizedBox.square(
            dimension: 48,
            child: Center(child: NiraIcon('calendar', 26, color: Colors.white)),
          ),
        ),
      ),
    ),
  );
}

class ReportPeriodControl extends StatelessWidget {
  const ReportPeriodControl({
    required this.period,
    required this.onPressed,
    this.label = 'Periode laporan',
    super.key,
  });

  final String period;
  final VoidCallback? onPressed;
  final String label;

  @override
  Widget build(BuildContext context) => NiraOutline(
    ListTile(
      leading: const Icon(Icons.calendar_today_outlined, size: 20),
      title: Text(label, style: niraText(NiraType.caption, color: niraLeaf)),
      subtitle: Text(
        period,
        style: niraText(NiraType.body, weight: FontWeight.w700),
      ),
      trailing: const Icon(Icons.expand_more),
      onTap: onPressed,
    ),
  );
}
