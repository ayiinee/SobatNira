import 'package:flutter/material.dart';

import '../../widgets/nira_loading.dart';

import '../../sobatnira_ui.dart';
import '../kloter/production_lot_editor.dart';
import 'review_api.dart';

/// Letters and digits only, so "K-243", "K 243" and "k243" name the same kloter.
String kloterKey(Object? code) =>
    '${code ?? ''}'.toUpperCase().replaceAll(RegExp(r'[^0-9A-Z]'), '');

final _litersFormat = RegExp(r'^(0|[1-9]\d*)(\.\d+)?$');

/// A whole or decimal number of litres without rounding noise, as the API expects it.
String litersText(num? value) => value == null
    ? ''
    : value.toStringAsFixed(3).replaceFirst(RegExp(r'\.?0+$'), '');

class IntakeLotDialog extends StatefulWidget {
  const IntakeLotDialog({
    required this.api,
    required this.taskId,
    this.millingLabel,
    this.excludedLots = const {},
    this.suggestion,
    this.noteCode,
    this.newLot,
    this.scope,
    this.millingDay,
    this.suggestedLiters,
    super.key,
  });
  final ReviewApi api;
  final String taskId;
  final String? millingLabel;
  final Set<String> excludedLots;

  /// A kloter whose code matches the note (`kloter_links[].lot`), shown first and preselected.
  final Json? suggestion;

  /// The kloter code written on the note; a listed lot with the same code is preselected.
  final String? noteCode;

  /// Values read from a truck note for "Buat kloter dari nota"; needs [scope].
  final Json? newLot;
  final FactoryScope? scope;

  /// Production date on the note; the milling time starts there.
  final DateTime? millingDay;

  /// Litres counted from ISI on the note; the admin can change them.
  final num? suggestedLiters;

  @override
  State<IntakeLotDialog> createState() => _IntakeLotDialogState();
}

class _IntakeLotDialogState extends State<IntakeLotDialog> {
  final _pageHeight = NiraPageHeight();
  final _offsets = [0];
  late Future<Json> _page = _fetch(0);
  Json? _selected;
  late String _liters = litersText(widget.suggestedLiters);
  DateTime? _occurred;

  bool get _milling => widget.millingLabel != null;

  Json? get _suggested {
    final lot = widget.suggestion;
    if (lot == null || widget.excludedLots.contains(lot['id'])) return null;
    return {
      'id': lot['id'],
      'displayCode': lot['code'],
      'supplierName': lot['supplier'],
      'supplierId': lot['supplier_id'],
      'receivedAt': lot['received_at'],
    };
  }

  @override
  void initState() {
    super.initState();
    final suggested = _suggested;
    if (suggested != null) _choose(suggested);
  }

  Future<Json> _fetch(int offset) async {
    final page = await widget.api.intakeLots(
      widget.taskId,
      offset,
      milling: _milling,
    );
    final code = kloterKey(widget.noteCode);
    if (mounted && _selected == null && code.isNotEmpty) {
      final match = (page['items'] as List).cast<Json>().where(
        (lot) =>
            !widget.excludedLots.contains(lot['id']) &&
            kloterKey(lot['displayCode']) == code,
      );
      if (match.length == 1) setState(() => _choose(match.single));
    }
    return page;
  }

  void _choose(Json lot) {
    _selected = lot;
    if (!_milling) return;
    // Milling cannot precede the receipt: start at the note's day or the receipt, whichever is later.
    final received = DateTime.parse(lot['receivedAt'] as String).toLocal();
    final day = widget.millingDay;
    final start = day == null
        ? received
        : DateTime(day.year, day.month, day.day, 6);
    _occurred = start.isBefore(received) ? received : start;
  }

  bool get _canSubmit =>
      _selected != null &&
      (!_milling || (_litersFormat.hasMatch(_liters) && _occurred != null));

  void _submit() {
    final selected = _selected!;
    Navigator.pop(
      context,
      _milling
          ? {
              'lot_id': selected['id'],
              'cane_label': widget.millingLabel,
              'occurred_at': _occurred!.toUtc().toIso8601String(),
              'juice_produced_liters': _liters,
            }
          : selected,
    );
  }

  void _loadPage({int? next, bool previous = false}) {
    setState(() {
      if (previous) _offsets.removeLast();
      if (next != null) _offsets.add(next);
      _selected = null;
      final suggested = _suggested;
      if (suggested != null) _choose(suggested);
      _page = _fetch(_offsets.last);
    });
  }

  Future<void> _pickOccurred() async {
    final current = _occurred ?? DateTime.now();
    final day = await showDatePicker(
      context: context,
      initialDate: current,
      firstDate: DateTime(2000),
      lastDate: DateTime(2100),
    );
    if (!mounted || day == null) return;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(current),
    );
    if (mounted && time != null) {
      setState(
        () => _occurred = DateTime(
          day.year,
          day.month,
          day.day,
          time.hour,
          time.minute,
        ),
      );
    }
  }

  Future<void> _createFromNote() async {
    final scope = widget.scope!;
    final initial = {...?widget.newLot};
    final name = '${initial['supplierName'] ?? ''}'.trim().toLowerCase();
    initial.remove('supplierName');
    if (name.isNotEmpty) {
      // Preselect only an exact supplier name; anything else is chosen by the admin.
      try {
        final found = await widget.api.catalog(
          scope,
          ProductionCatalog.suppliers,
          search: name,
          active: true,
        );
        final exact = (found['items'] as List? ?? []).cast<Json>().where(
          (item) => '${item['name']}'.trim().toLowerCase() == name,
        );
        if (exact.length == 1) {
          initial['supplierId'] = exact.single['id'];
          initial['supplierName'] = exact.single['name'];
        }
      } on Object {
        // The admin can still pick the supplier in the editor.
      }
    }
    if (!mounted) return;
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => ProductionLotEditor(
          api: widget.api,
          scope: scope,
          initial: initial,
        ),
      ),
    );
    if (mounted && saved == true) _loadPage();
  }

  String _when(DateTime time) {
    final labels = MaterialLocalizations.of(context);
    return '${labels.formatFullDate(time)} · ${labels.formatTimeOfDay(TimeOfDay.fromDateTime(time))}';
  }

  Widget _lotTile(Json lot, {bool suggested = false}) {
    final chosen = _selected?['id'] == lot['id'];
    return ListTile(
      selected: chosen,
      leading: Icon(
        chosen ? Icons.radio_button_checked : Icons.radio_button_unchecked,
      ),
      title: Text('${lot['displayCode'] ?? lot['id']}'),
      subtitle: Text(
        [
          if (suggested) 'Disarankan: kode sama dengan nota',
          '${lot['supplierName']}',
          _when(DateTime.parse(lot['receivedAt'] as String).toLocal()),
        ].join('\n'),
      ),
      onTap: () => setState(() => _choose(lot)),
    );
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(
      _milling
          ? 'Penggilingan ${widget.millingLabel}'
          : 'Pilih kloter penerimaan',
    ),
    content: SizedBox(
      width: 480,
      child: NiraPagedFutureBuilder<Json>(
        future: _page,
        page: _offsets.length,
        dataset: (widget.taskId, widget.millingLabel),
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const NiraLoading(label: 'Memuat kloter…');
          }
          if (!snapshot.hasData) {
            final error = snapshot.error;
            return Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  error is ReviewApiError
                      ? error.message
                      : 'Daftar kloter gagal dimuat.',
                ),
                TextButton(
                  onPressed: () => _loadPage(),
                  child: const Text('Coba lagi'),
                ),
              ],
            );
          }
          final page = snapshot.requireData;
          final suggested = _suggested;
          final code = kloterKey(widget.noteCode);
          final lots = (page['items'] as List)
              .cast<Json>()
              .where(
                (lot) =>
                    !widget.excludedLots.contains(lot['id']) &&
                    lot['id'] != suggested?['id'],
              )
              .toList();
          final next = page['next_offset'] as int?;
          return SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                NiraPageBody(
                  height: _pageHeight,
                  firstPage: _offsets.length == 1,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (suggested != null)
                        _lotTile(suggested, suggested: true),
                      if (lots.isEmpty && suggested == null)
                        Text(
                          _milling
                              ? 'Tidak ada kloter penggilingan pada halaman ini.'
                              : 'Belum ada kloter siap menerima nota di pabrik ini.',
                        ),
                      for (final lot in lots)
                        _lotTile(
                          lot,
                          suggested:
                              code.isNotEmpty &&
                              kloterKey(lot['displayCode']) == code,
                        ),
                      if (!_milling &&
                          widget.scope != null &&
                          widget.newLot != null)
                        Align(
                          alignment: Alignment.centerLeft,
                          child: TextButton.icon(
                            onPressed: _createFromNote,
                            icon: const Icon(Icons.add),
                            label: const Text('Buat kloter dari nota'),
                          ),
                        ),
                      if (_milling &&
                          (lots.isNotEmpty || suggested != null)) ...[
                        TextFormField(
                          initialValue: _liters,
                          onChanged: (value) => setState(
                            () => _liters = value.trim().replaceAll(',', '.'),
                          ),
                          keyboardType: const TextInputType.numberWithOptions(
                            decimal: true,
                          ),
                          decoration: const InputDecoration(
                            labelText: 'Total nira hasil giling (L)',
                          ),
                        ),
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: const Text('Waktu penggilingan'),
                          subtitle: Text(
                            _occurred == null
                                ? 'Pilih kloter dulu'
                                : _when(_occurred!),
                          ),
                          trailing: const Icon(Icons.calendar_today_outlined),
                          onTap: _selected == null ? null : _pickOccurred,
                        ),
                      ],
                    ],
                  ),
                ),
                if (_offsets.length > 1 || next != null)
                  NiraPagination(
                    page: _offsets.length,
                    onPrevious: _offsets.length > 1
                        ? () => _loadPage(previous: true)
                        : null,
                    onNext: next == null ? null : () => _loadPage(next: next),
                  ),
              ],
            ),
          );
        },
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('Batal'),
      ),
      FilledButton(
        onPressed: _canSubmit ? _submit : null,
        child: Text(
          _milling ? 'Gunakan data penggilingan' : 'Sahkan dan catat stok',
        ),
      ),
    ],
  );
}

/// Juice from rows cooked after the kloter was booked. Returns the litres, '' when skipped, null when cancelled.
class JuiceTopUpDialog extends StatefulWidget {
  const JuiceTopUpDialog({
    required this.label,
    required this.recorded,
    required this.added,
    super.key,
  });
  final String label;
  final num recorded;
  final num added;

  @override
  State<JuiceTopUpDialog> createState() => _JuiceTopUpDialogState();
}

class _JuiceTopUpDialogState extends State<JuiceTopUpDialog> {
  late String _liters = litersText(widget.added);

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text('Tambahan nira ${widget.label}'),
    content: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          'Sudah tercatat ${litersText(widget.recorded)} L. '
          'ISI pada nota menunjukkan nira yang lebih banyak.',
        ),
        TextFormField(
          initialValue: _liters,
          onChanged: (value) =>
              setState(() => _liters = value.trim().replaceAll(',', '.')),
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: const InputDecoration(labelText: 'Tambahan nira (L)'),
        ),
      ],
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('Batal'),
      ),
      TextButton(
        onPressed: () => Navigator.pop(context, ''),
        child: const Text('Lewati'),
      ),
      FilledButton(
        onPressed: _litersFormat.hasMatch(_liters) && double.parse(_liters) > 0
            ? () => Navigator.pop(context, _liters)
            : null,
        child: const Text('Tambahkan'),
      ),
    ],
  );
}
