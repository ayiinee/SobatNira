import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/page_header.dart';
import 'demo_production.dart';

enum KloterPeriod {
  today('Hari ini'),
  week('Minggu ini'),
  month('Bulan ini'),
  year('Tahun ini'),
  custom('Rentang tanggal');

  const KloterPeriod(this.label);
  final String label;
}

class KloterDateFilter {
  const KloterDateFilter(this.period, this.range);

  factory KloterDateFilter.preset(KloterPeriod period, {DateTime? today}) {
    final day = DateUtils.dateOnly(today ?? DemoProduction.today);
    final weekStart = day.subtract(Duration(days: day.weekday - 1));
    final DateTimeRange range = switch (period) {
      KloterPeriod.today => DateTimeRange(start: day, end: day),
      KloterPeriod.week => DateTimeRange(
        start: weekStart,
        end: weekStart.add(const Duration(days: 6)),
      ),
      KloterPeriod.month => DateTimeRange(
        start: DateTime(day.year, day.month),
        end: DateTime(day.year, day.month + 1, 0),
      ),
      KloterPeriod.year => DateTimeRange(
        start: DateTime(day.year),
        end: DateTime(day.year, 12, 31),
      ),
      KloterPeriod.custom => throw ArgumentError.value(period),
    };
    return KloterDateFilter(period, range);
  }

  final KloterPeriod period;
  final DateTimeRange range;

  String get label => '${formatDate(range.start)} - ${formatDate(range.end)}';

  bool contains(DateTime date) {
    final day = DateUtils.dateOnly(date);
    return !day.isBefore(DateUtils.dateOnly(range.start)) &&
        !day.isAfter(DateUtils.dateOnly(range.end));
  }
}

// A null result closes the dialog. An empty selection applies Reset.
typedef KloterFilterResult = ({KloterDateFilter? selection});

Future<KloterFilterResult?> showKloterDateFilter(
  BuildContext context,
  KloterDateFilter? current, {
  DateTime? today,
  bool allowAllDates = true,
}) => showModalBottomSheet<KloterFilterResult>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  showDragHandle: true,
  constraints: const BoxConstraints(maxWidth: niraMaxContentWidth),
  backgroundColor: niraPaper,
  builder: (context) => SafeArea(
    top: false,
    minimum: const EdgeInsets.fromLTRB(
      NiraSpace.lg,
      0,
      NiraSpace.lg,
      NiraSpace.lg,
    ),
    child: _DateFilterSheet(
      current: current,
      today: today ?? DemoProduction.today,
      allowAllDates: allowAllDates,
    ),
  ),
);

class _DateFilterSheet extends StatefulWidget {
  const _DateFilterSheet({
    required this.current,
    required this.today,
    required this.allowAllDates,
  });

  final KloterDateFilter? current;
  final DateTime today;
  final bool allowAllDates;

  @override
  State<_DateFilterSheet> createState() => _DateFilterSheetState();
}

class _DateFilterSheetState extends State<_DateFilterSheet> {
  late KloterPeriod? _period = widget.current?.period;
  late DateTime? _start = widget.current?.range.start;
  late DateTime? _end = widget.current?.range.end;
  late DateTime _month = _monthOf(
    _period == KloterPeriod.custom ? _start! : widget.today,
  );

  static DateTime _monthOf(DateTime date) => DateTime(date.year, date.month);

  void _choosePreset(KloterPeriod? period) {
    final range = period == null
        ? null
        : KloterDateFilter.preset(period, today: widget.today).range;
    setState(() {
      _period = period;
      _start = range?.start;
      _end = range?.end;
      _month = _monthOf(widget.today);
    });
  }

  void _chooseDay(DateTime day) {
    final start = _start;
    setState(() {
      if (_period != KloterPeriod.custom || start == null || _end != null) {
        _period = KloterPeriod.custom;
        _start = day;
        _end = null;
      } else if (day.isBefore(start)) {
        _start = day;
        _end = start;
      } else {
        _end = day;
      }
    });
  }

  void _stepMonth(int offset) {
    setState(() => _month = DateTime(_month.year, _month.month + offset));
  }

  void _apply() {
    final period = _period;
    Navigator.pop<KloterFilterResult>(context, (
      selection: period == null
          ? null
          : KloterDateFilter(period, DateTimeRange(start: _start!, end: _end!)),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final start = _period == KloterPeriod.custom ? _start : null;
    final end = _end;
    final chooseEnd = start != null && end == null;
    final rangeSummary = start == null
        ? null
        : end == null
        ? 'Mulai ${formatDate(start)} · Pilih tanggal akhir'
        : _monthOf(start) != _monthOf(end)
        ? '${formatDate(start)} – ${formatDate(end)}'
        : null;
    final canApply = !chooseEnd && (widget.allowAllDates || _period != null);
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const NiraPageHeader(
          title: Text('Pilih periode'),
          inset: 0,
          leadingIcon: Icons.close_rounded,
          leadingTooltip: 'Tutup pemilihan periode',
        ),
        Flexible(
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: NiraSpace.sm,
              children: [
                LayoutBuilder(
                  builder: (context, constraints) {
                    final threshold =
                        104 * MediaQuery.textScalerOf(context).scale(1);
                    final columns = (constraints.maxWidth / threshold)
                        .floor()
                        .clamp(1, 3);
                    final width =
                        (constraints.maxWidth - (columns - 1) * NiraSpace.xs) /
                        columns;
                    return Wrap(
                      spacing: NiraSpace.xs,
                      runSpacing: NiraSpace.xs,
                      children: [
                        for (final period in [
                          if (widget.allowAllDates) null,
                          KloterPeriod.today,
                          KloterPeriod.week,
                          KloterPeriod.month,
                          KloterPeriod.year,
                        ])
                          SizedBox(
                            width: width,
                            child: Semantics(
                              selected: _period == period,
                              child: OutlinedButton(
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: _period == period
                                      ? Colors.white
                                      : niraGreen,
                                  backgroundColor: _period == period
                                      ? niraGreen
                                      : Colors.white,
                                  side: BorderSide(
                                    color: _period == period
                                        ? niraGreen
                                        : niraLine,
                                  ),
                                  shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(
                                      niraRadius,
                                    ),
                                  ),
                                  minimumSize: const Size(0, 44),
                                  padding: const EdgeInsets.all(NiraSpace.xs),
                                  visualDensity: VisualDensity.standard,
                                ),
                                onPressed: () => _choosePreset(period),
                                child: Text(
                                  period?.label ?? 'Semua tanggal',
                                  textAlign: TextAlign.center,
                                ),
                              ),
                            ),
                          ),
                      ],
                    );
                  },
                ),
                Row(
                  children: [
                    IconButton.outlined(
                      tooltip: 'Bulan sebelumnya',
                      onPressed: () => _stepMonth(-1),
                      icon: const Icon(Icons.chevron_left),
                    ),
                    Expanded(
                      child: Semantics(
                        liveRegion: true,
                        child: Text(
                          formatMonth(_month),
                          textAlign: TextAlign.center,
                          style: niraText(
                            NiraType.body,
                            weight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ),
                    IconButton.outlined(
                      tooltip: 'Bulan berikutnya',
                      onPressed: () => _stepMonth(1),
                      icon: const Icon(Icons.chevron_right),
                    ),
                  ],
                ),
                _KloterRangeCalendar(
                  month: _month,
                  start: _start,
                  end: _end,
                  onDateSelected: _chooseDay,
                ),
              ],
            ),
          ),
        ),
        if (rangeSummary != null)
          Semantics(
            liveRegion: true,
            child: Padding(
              padding: const EdgeInsets.only(top: NiraSpace.xs),
              child: Text(rangeSummary, textAlign: TextAlign.center),
            ),
          ),
        const SizedBox(height: NiraSpace.sm),
        FilledButton(
          style: FilledButton.styleFrom(
            minimumSize: const Size(0, 48),
            visualDensity: VisualDensity.standard,
          ),
          onPressed: canApply ? _apply : null,
          child: const Text('Terapkan periode'),
        ),
      ],
    );
  }
}

class _KloterRangeCalendar extends StatelessWidget {
  const _KloterRangeCalendar({
    required this.month,
    required this.start,
    required this.end,
    required this.onDateSelected,
  });

  final DateTime month;
  final DateTime? start;
  final DateTime? end;
  final ValueChanged<DateTime> onDateSelected;

  static const _weekdays = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

  @override
  Widget build(BuildContext context) {
    final days = DateUtils.getDaysInMonth(month.year, month.month);
    final leading = month.weekday - 1;
    final rows = (days + leading + 6) ~/ 7;
    final cellHeight =
        (MediaQuery.textScalerOf(context).scale(NiraType.caption) * 1.4 + 8)
            .clamp(44.0, double.infinity);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Divider(height: 10, thickness: 1, color: niraLine),
        Row(
          children: [
            for (final day in _weekdays)
              Expanded(
                child: Center(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: NiraSpace.sm),
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        day,
                        style: niraText(
                          NiraType.caption,
                          color: niraLeaf,
                          weight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
        for (var row = 0; row < rows; row++)
          Row(
            children: [
              for (var col = 0; col < 7; col++)
                Expanded(
                  child: _dayCell(
                    row * 7 + col - leading + 1,
                    days,
                    cellHeight,
                  ),
                ),
            ],
          ),
      ],
    );
  }

  Widget _dayCell(int day, int days, double height) {
    if (day < 1 || day > days) return SizedBox(height: height);
    final markerSize = height - 3;
    final date = DateTime(month.year, month.month, day);
    final start = date == this.start;
    final end = date == this.end;
    final selected = start || end;
    final inRange =
        this.start != null &&
        this.end != null &&
        !date.isBefore(this.start!) &&
        !date.isAfter(this.end!);
    return Semantics(
      label: formatDate(date),
      button: true,
      selected: selected,
      onTap: () => onDateSelected(date),
      excludeSemantics: true,
      child: InkWell(
        onTap: () => onDateSelected(date),
        child: SizedBox(
          height: height,
          child: Stack(
            alignment: Alignment.center,
            children: [
              if (inRange && !(start && end))
                Align(
                  alignment: start
                      ? Alignment.centerRight
                      : end
                      ? Alignment.centerLeft
                      : Alignment.center,
                  child: FractionallySizedBox(
                    widthFactor: selected ? .5 : 1,
                    child: Container(
                      height: markerSize,
                      color: const Color(0xFFE5F0E5),
                    ),
                  ),
                ),
              DecoratedBox(
                decoration: BoxDecoration(
                  color: selected ? niraGreen : Colors.transparent,
                  shape: BoxShape.circle,
                ),
                child: SizedBox.square(
                  dimension: markerSize,
                  child: Center(
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        '$day',
                        style: niraText(
                          NiraType.caption,
                          weight: inRange ? FontWeight.w700 : FontWeight.w400,
                          color: selected ? Colors.white : niraGreen,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
