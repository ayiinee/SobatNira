import 'package:flutter/material.dart';
import '../../sobatnira_ui.dart';
import '../../widgets/period_picker_dialog.dart';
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

class _ReportWeekSwipe extends StatefulWidget {
  const _ReportWeekSwipe({required this.onMove, required this.child});

  final ValueChanged<int> onMove;
  final Widget child;

  @override
  State<_ReportWeekSwipe> createState() => _ReportWeekSwipeState();
}

class _ReportWeekSwipeState extends State<_ReportWeekSwipe> {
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
    },
    child: widget.child,
  );
}

Future<DateTimeRange?> showReportWeekPicker(
  BuildContext context,
  DateTimeRange current,
) => showDialog<DateTimeRange>(
  context: context,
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

  void _selectWeek(DateTime day) => setState(() {
    _week = reportWeek(day);
    _month = DateTime(day.year, day.month);
  });

  void _moveWeek(int offset) =>
      _selectWeek(shiftReportWeek(_week, offset).start);

  @override
  Widget build(BuildContext context) => PeriodPickerDialog(
    startDate: formatDate(_week.start),
    endDate: formatDate(_week.end),
    applyLabel: 'Terima',
    onApply: () => Navigator.pop(context, _week),
    calendar: Column(
      children: [
        Row(
          children: [
            IconButton(
              tooltip: 'Minggu sebelumnya',
              onPressed: () => _moveWeek(-1),
              icon: const Icon(Icons.chevron_left, color: niraGreen),
            ),
            Expanded(
              child: Center(
                child: PopupMenuButton<int>(
                  tooltip: 'Ganti bulan',
                  onSelected: (offset) => setState(
                    () => _month = DateTime(_month.year, _month.month + offset),
                  ),
                  itemBuilder: (_) => const [
                    PopupMenuItem(value: -1, child: Text('Bulan sebelumnya')),
                    PopupMenuItem(value: 1, child: Text('Bulan berikutnya')),
                  ],
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: NiraSpace.md,
                      vertical: NiraSpace.sm,
                    ),
                    child: Text(
                      '${monthName(_month)} ${_month.year}',
                      textAlign: TextAlign.center,
                      style: niraText(NiraType.body, weight: FontWeight.w600),
                    ),
                  ),
                ),
              ),
            ),
            IconButton(
              tooltip: 'Minggu berikutnya',
              onPressed: () => _moveWeek(1),
              icon: const Icon(Icons.chevron_right, color: niraGreen),
            ),
          ],
        ),
        _ReportWeekSwipe(
          onMove: _moveWeek,
          child: KloterRangeCalendar(
            month: _month,
            start: _week.start,
            end: _week.end,
            onDateSelected: _selectWeek,
          ),
        ),
      ],
    ),
  );
}
