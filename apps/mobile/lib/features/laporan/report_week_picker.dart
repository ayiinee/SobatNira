import 'package:flutter/material.dart';
import '../../sobatnira_ui.dart';
import '../kloter/demo_production.dart';
import '../kloter/kloter_date_filter.dart';

DateTimeRange reportWeek(DateTime day) {
  final start = DateTime(day.year, day.month, day.day - day.weekday + 1);
  return DateTimeRange(
    start: start,
    end: DateTime(start.year, start.month, start.day + 6),
  );
}

DateTimeRange shiftReportWeek(DateTimeRange week, int offset) => reportWeek(
  DateTime(week.start.year, week.start.month, week.start.day + offset * 7),
);

String reportWeekLabel(DateTimeRange range) =>
    DateUtils.isSameMonth(range.start, range.end)
    ? '${range.start.day}–${formatDate(range.end)}'
    : '${formatDate(range.start)} – ${formatDate(range.end)}';

class ReportWeekNavigator extends StatefulWidget {
  const ReportWeekNavigator({
    required this.range,
    required this.onMove,
    this.onPick,
    super.key,
  });
  final DateTimeRange range;
  final ValueChanged<int> onMove;
  final VoidCallback? onPick;
  @override
  State<ReportWeekNavigator> createState() => _ReportWeekNavigatorState();
}

class _ReportWeekNavigatorState extends State<ReportWeekNavigator> {
  double _drag = 0;
  @override
  Widget build(BuildContext context) => GestureDetector(
    behavior: HitTestBehavior.opaque,
    onHorizontalDragStart: (_) => _drag = 0,
    onHorizontalDragUpdate: (event) => _drag += event.delta.dx,
    onHorizontalDragEnd: (event) {
      final speed = event.primaryVelocity ?? 0;
      if (speed.abs() > 350 || _drag.abs() > 40) {
        widget.onMove((speed.abs() > 350 ? speed : _drag) < 0 ? 1 : -1);
      }
      _drag = 0;
    },
    child: Row(
      children: [
        IconButton(
          tooltip: 'Minggu sebelumnya',
          onPressed: () => widget.onMove(-1),
          icon: const Icon(Icons.chevron_left, color: niraGreen),
        ),
        Expanded(
          child: TextButton(
            onPressed: widget.onPick,
            child: Text(
              reportWeekLabel(widget.range),
              textAlign: TextAlign.center,
              style: niraText(NiraType.caption, weight: FontWeight.w600),
            ),
          ),
        ),
        IconButton(
          tooltip: 'Minggu berikutnya',
          onPressed: () => widget.onMove(1),
          icon: const Icon(Icons.chevron_right, color: niraGreen),
        ),
      ],
    ),
  );
}

Future<DateTimeRange?> showReportWeekPicker(
  BuildContext context,
  DateTimeRange current,
) => showModalBottomSheet<DateTimeRange>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  showDragHandle: true,
  backgroundColor: niraPaper,
  constraints: const BoxConstraints(maxWidth: niraMaxContentWidth),
  builder: (_) => _WeekPicker(current: current),
);

class _WeekPicker extends StatefulWidget {
  const _WeekPicker({required this.current});
  final DateTimeRange current;
  @override
  State<_WeekPicker> createState() => _WeekPickerState();
}

class _WeekPickerState extends State<_WeekPicker> {
  late DateTimeRange _week = reportWeek(widget.current.start);
  late DateTime _month = DateTime(_week.start.year, _week.start.month);
  void _select(DateTimeRange week) => setState(() {
    _week = week;
    _month = DateTime(week.start.year, week.start.month);
  });
  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    child: SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Pilih minggu',
            textAlign: TextAlign.center,
            style: niraText(NiraType.section, weight: FontWeight.w700),
          ),
          ReportWeekNavigator(
            range: _week,
            onMove: (offset) => _select(shiftReportWeek(_week, offset)),
          ),
          Row(
            children: [
              IconButton(
                tooltip: 'Bulan sebelumnya',
                onPressed: () => setState(
                  () => _month = DateTime(_month.year, _month.month - 1),
                ),
                icon: const Icon(Icons.chevron_left),
              ),
              Expanded(
                child: Text(
                  '${monthName(_month)} ${_month.year}',
                  textAlign: TextAlign.center,
                  style: niraText(NiraType.body, weight: FontWeight.w600),
                ),
              ),
              IconButton(
                tooltip: 'Bulan berikutnya',
                onPressed: () => setState(
                  () => _month = DateTime(_month.year, _month.month + 1),
                ),
                icon: const Icon(Icons.chevron_right),
              ),
            ],
          ),
          KloterRangeCalendar(
            month: _month,
            start: _week.start,
            end: _week.end,
            onDateSelected: (day) => setState(() {
              _week = reportWeek(day);
              _month = DateTime(day.year, day.month);
            }),
          ),
          const SizedBox(height: NiraSpace.sm),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 48)),
            onPressed: () => Navigator.pop(context, _week),
            child: const Text('Terapkan minggu'),
          ),
        ],
      ),
    ),
  );
}
