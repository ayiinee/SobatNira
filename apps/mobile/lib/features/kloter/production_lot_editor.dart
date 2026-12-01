import 'package:flutter/material.dart';

import '../../widgets/nira_loading.dart';

import '../../widgets/page_frame.dart';
import '../../sobatnira_ui.dart';

import '../pekerjaan/review_api.dart';
import 'demo_production.dart' show formatDateTime;
import 'production_catalog_page.dart';

class ProductionLotEditor extends StatefulWidget {
  const ProductionLotEditor({
    super.key,
    required this.api,
    required this.scope,
    this.onNavigate,
    this.lot,
    this.initial,
  });
  final ValueChanged<NiraTab>? onNavigate;
  final ReviewApi api;
  final FactoryScope scope;
  final Json? lot;

  /// Starting values for a new kloter, such as those read from a truck note.
  final Json? initial;

  @override
  State<ProductionLotEditor> createState() => _ProductionLotEditorState();
}

class _ProductionLotEditorState extends State<ProductionLotEditor> {
  late final Json? _start = widget.lot ?? widget.initial;
  late final _code = TextEditingController(
    text: _start?['displayCode'] as String?,
  );
  late String? _supplierId = _start?['supplierId'] as String?;
  late String? _supplierName = _start?['supplierName'] as String?;
  late DateTime _receivedAt = _start?['receivedAt'] == null
      ? DateTime.now()
      : DateTime.parse(_start!['receivedAt'] as String).toLocal();
  bool _saving = false;
  String? _error;
  bool get _official => widget.lot?['intake'] != null;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _supplier() async {
    final chosen = await Navigator.of(context).push<Json>(
      MaterialPageRoute(
        builder: (_) => ProductionCatalogPage(
          api: widget.api,
          scope: widget.scope,
          kind: ProductionCatalog.suppliers,
          selectSupplier: true,
        ),
      ),
    );
    if (mounted && chosen != null) {
      setState(() {
        _supplierId = chosen['id'] as String;
        _supplierName = chosen['name'] as String;
      });
    }
  }

  Future<void> _pickTime() async {
    final day = await showDatePicker(
      context: context,
      initialDate: _receivedAt,
      firstDate: DateTime(1),
      lastDate: DateTime(9999, 12, 31),
    );
    if (!mounted || day == null) return;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(_receivedAt),
    );
    if (mounted && time != null) {
      setState(
        () => _receivedAt = DateTime(
          day.year,
          day.month,
          day.day,
          time.hour,
          time.minute,
        ),
      );
    }
  }

  Future<void> _save() async {
    if (_saving) return;
    if (_supplierId == null) {
      setState(() => _error = 'Pilih pemasok aktif.');
      return;
    }
    final previous = widget.lot;
    final code = _code.text.trim();
    final values = <String, dynamic>{
      if (previous == null || code != (previous['displayCode'] ?? ''))
        'displayCode': code.isEmpty ? null : code,
      if (!_official &&
          (previous == null || _supplierId != previous['supplierId']))
        'supplierId': _supplierId,
      if (!_official &&
          (previous == null ||
              !_receivedAt.isAtSameMomentAs(
                DateTime.parse(previous['receivedAt'] as String),
              )))
        'receivedAt': DateTime.fromMillisecondsSinceEpoch(
          _receivedAt.millisecondsSinceEpoch,
          isUtc: true,
        ).toIso8601String(),
    };
    if (values.isEmpty) {
      Navigator.pop(context, false);
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.saveLot(
        widget.scope,
        values,
        id: previous?['id'] as String?,
      );
      if (mounted) Navigator.pop(context, true);
    } catch (error) {
      if (mounted) {
        setState(
          () => _error = error is ReviewApiError
              ? switch (error.status) {
                  409 =>
                    'Penerimaan kloter sudah disahkan. Muat ulang detail dan gunakan koreksi nota untuk data penerimaan.',
                  400 || 404 =>
                    'Pemasok atau kloter tidak tersedia. Muat ulang detail atau pilih pemasok aktif kembali.',
                  _ => error.message,
                }
              : 'Penyimpanan belum terkonfirmasi. Kembali dan muat ulang daftar sebelum mencoba lagi.',
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !_saving,
      child: NiraPageScaffold(
        onNavigate: widget.onNavigate == null
            ? null
            : (tab) {
                if (!_saving) widget.onNavigate!(tab);
              },
        title: Text(widget.lot == null ? 'Tambah kloter' : 'Edit kloter'),
        body: SafeArea(
          child: ListView(
            padding: EdgeInsets.fromLTRB(
              niraPageInset(context),
              NiraSpace.md,
              niraPageInset(context),
              NiraSpace.xl,
            ),
            children: [
              Text(
                widget.scope.factoryName,
                style: niraText(NiraType.body, color: niraLeaf),
              ),
              const SizedBox(height: NiraSpace.lg),
              NiraOutline(
                Column(
                  children: [
                    ListTile(
                      title: const Text('Pemasok'),
                      subtitle: Text(_supplierName ?? 'Pilih pemasok aktif'),
                      trailing: _official
                          ? const Icon(Icons.lock_outline)
                          : const Icon(Icons.chevron_right),
                      onTap: _official || _saving ? null : _supplier,
                    ),
                    const Divider(
                      height: 1,
                      indent: NiraSpace.md,
                      endIndent: NiraSpace.md,
                    ),
                    ListTile(
                      title: const Text('Waktu penerimaan'),
                      subtitle: Text(
                        '${formatDateTime(_receivedAt)} (waktu perangkat)',
                      ),
                      trailing: Icon(
                        _official
                            ? Icons.lock_outline
                            : Icons.calendar_today_outlined,
                      ),
                      onTap: _official || _saving ? null : _pickTime,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: NiraSpace.lg),
              TextField(
                controller: _code,
                enabled: !_saving,
                maxLength: 100,
                decoration: const InputDecoration(
                  labelText: 'Kode kloter (opsional)',
                ),
              ),
              if (_official)
                const Text(
                  'Penerimaan sudah disahkan. Perubahan pemasok dan waktu memerlukan koreksi nota.',
                ),
              if (_saving)
                const NiraLoading(label: 'Menyimpan kloter…', compact: true),
              if (_error != null) Text(_error!),
              const SizedBox(height: NiraSpace.lg),
              FilledButton(
                onPressed: _saving ? null : _save,
                child: const Text('Simpan kloter'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
