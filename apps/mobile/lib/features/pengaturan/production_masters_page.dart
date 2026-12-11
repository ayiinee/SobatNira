import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/nira_loading.dart';
import '../../widgets/page_frame.dart';
import '../kloter/demo_production.dart' show formatDateTime;
import 'settings_widgets.dart';
import '../pekerjaan/review_api.dart';
import '../kloter/sugar_stock_page.dart';

class ProductionMastersPage extends StatefulWidget {
  const ProductionMastersPage({
    super.key,
    required this.api,
    required this.scope,
    required this.kind,
    this.synthetic = false,
    this.onNavigate,
    this.title,
  });
  final ReviewApi api;
  final FactoryScope scope;
  final String kind;
  final bool synthetic;
  final ValueChanged<NiraTab>? onNavigate;
  final String? title;
  @override
  State<ProductionMastersPage> createState() => _MastersState();
}

class _MastersState extends State<ProductionMastersPage> {
  late Future<Json> _data = _load();
  Json? _pending;
  bool _busy = false;
  String? _error;
  List<String> get _path => [...widget.scope.basePath, 'production', 'masters'];
  Future<Json> _load() => widget.api.getProduction(
    _path,
    query: {'history': 'true', 'synthetic': '${widget.synthetic}'},
  );
  Future<void> _save(Json body) async {
    setState(() {
      _busy = true;
      _pending = body;
      _error = null;
    });
    try {
      await widget.api.writeProduction(_path, body);
      _pending = null;
    } on ReviewApiError catch (error) {
      if (error.status == 400 || error.status == 409 || error.status == 403) {
        _pending = null;
      }
      _error = stockErrorText(error);
    } catch (error) {
      _error = stockErrorText(error);
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _data = _load();
        });
      }
    }
  }

  Future<void> _edit(Json? row) async {
    final code = TextEditingController(text: row?['code'] as String?);
    final name = TextEditingController(text: row?['name'] as String?);
    final capacity = TextEditingController(
      text: row?['capacityLiters'] as String?,
    );
    final reason = TextEditingController();
    var active = row?['active'] as bool? ?? true;
    final result = await showDialog<Json>(
      context: context,
      builder: (dialog) => StatefulBuilder(
        builder: (context, update) => AlertDialog(
          title: Text(
            '${row == null ? 'Tambah' : 'Ubah'} '
            '${widget.kind == 'wok' ? 'wajan' : 'grade'}',
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              spacing: NiraSpace.md,
              children: [
                TextField(
                  controller: code,
                  enabled: row == null,
                  decoration: InputDecoration(
                    labelText: widget.kind == 'wok'
                        ? 'Nomor wajan'
                        : 'Kode grade',
                  ),
                ),
                TextField(
                  controller: name,
                  decoration: const InputDecoration(labelText: 'Nama'),
                ),
                if (widget.kind == 'wok')
                  TextField(
                    controller: capacity,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: const InputDecoration(
                      labelText: 'Kapasitas (liter), informasi saja',
                    ),
                  ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Aktif untuk pilihan baru'),
                  value: active,
                  onChanged: (value) => update(() => active = value),
                ),
                TextField(
                  controller: reason,
                  decoration: const InputDecoration(
                    labelText: 'Alasan perubahan',
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialog),
              child: const Text('Batal'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(dialog, {
                'requestId': ReviewApi.requestUuid(),
                'kind': widget.kind,
                'code': code.text.trim(),
                'name': name.text.trim(),
                'version': row?['version'] ?? 0,
                'active': active,
                'reason': reason.text,
                if (widget.kind == 'wok')
                  'capacityLiters': capacity.text.replaceAll(',', '.'),
              }),
              child: const Text('Simpan versi baru'),
            ),
          ],
        ),
      ),
    );
    // Dialog keeps controllers through its closing animation.
    await Future<void>.delayed(const Duration(milliseconds: 300));
    for (final c in [code, name, capacity, reason]) {
      c.dispose();
    }
    if (result != null && mounted) {
      await _save(result);
    }
  }

  @override
  Widget build(BuildContext context) => NiraPageScaffold(
    title: Text(
      widget.title ??
          (widget.kind == 'wok' ? 'Wajan produksi' : 'Grade produksi'),
    ),
    tab: NiraTab.pengaturan,
    onNavigate: widget.onNavigate,
    body: FutureBuilder<Json>(
      future: _data,
      builder: (context, snapshot) {
        if (!snapshot.hasData) {
          return snapshot.hasError
              ? Center(
                  child: SingleChildScrollView(
                    padding: EdgeInsets.symmetric(
                      horizontal: niraPageInset(context),
                    ),
                    child: SettingsLoadError.fromError(
                      snapshot.error,
                      message: 'Daftar master belum bisa dimuat.',
                      onRetry: () => setState(() => _data = _load()),
                    ),
                  ),
                )
              : const NiraLoading(label: 'Memuat master…');
        }
        final rows = (snapshot.requireData['items'] as List)
            .cast<Json>()
            .where((r) => r['kind'] == widget.kind)
            .toList();
        final latest = <String, Json>{};
        for (final r in rows) {
          latest.putIfAbsent(r['code'] as String, () => r);
        }
        final wok = widget.kind == 'wok';
        final usage = (snapshot.requireData['usage'] as List? ?? [])
            .cast<Json>();
        return ListView(
          padding: EdgeInsets.fromLTRB(
            niraPageInset(context),
            NiraSpace.md,
            niraPageInset(context),
            NiraSpace.xl,
          ),
          children: [
            Text(
              [
                widget.scope.factoryName,
                if (widget.synthetic) 'Data sintetis',
              ].join(' · '),
              style: niraText(NiraType.body, color: niraLeaf),
            ),
            const SizedBox(height: NiraSpace.md),
            if (_error case final error?)
              SettingsMessage(
                icon: Icons.error_outline,
                message: error,
                pending: true,
              ),
            if (_pending != null)
              FilledButton(
                onPressed: _busy ? null : () => _save(_pending!),
                child: const Text('Periksa ulang permintaan yang sama'),
              ),
            if (_busy)
              const NiraLoading(label: 'Menyimpan master…', compact: true),
            if (widget.scope.role == 'admin')
              FilledButton.icon(
                onPressed: _busy || _pending != null ? null : () => _edit(null),
                icon: const Icon(Icons.add),
                label: const Text('Tambah master'),
              ),
            const SizedBox(height: NiraSpace.lg),
            SettingsHeading(wok ? 'Daftar wajan' : 'Daftar grade'),
            const SizedBox(height: NiraSpace.sm),
            if (latest.isEmpty)
              SettingsMessage(
                icon: Icons.inbox_outlined,
                message: wok
                    ? 'Belum ada wajan produksi.'
                    : 'Belum ada grade produksi.',
              )
            else
              SettingsRows(
                rows: [
                  for (final row in latest.values)
                    SettingsRecordTile(
                      title: '${row['code']} · ${row['name']}',
                      detail:
                          'Versi ${row['version']}${wok ? ' · ${row['capacityLiters']} L' : ''}',
                      status: SettingsStatus(
                        row['active'] == true ? 'Aktif' : 'Nonaktif',
                        active: row['active'] == true,
                      ),
                      trailing: widget.scope.role == 'admin'
                          ? IconButton(
                              tooltip: 'Ubah master',
                              icon: const Icon(
                                Icons.edit_outlined,
                                size: 20,
                                color: niraGreen,
                              ),
                              onPressed: _busy || _pending != null
                                  ? null
                                  : () => _edit(row),
                            )
                          : null,
                    ),
                ],
              ),
            if (wok) ...[
              const SizedBox(height: NiraSpace.xl),
              const SettingsHeading('Pemakaian wajan'),
              const SizedBox(height: NiraSpace.sm),
              const SettingsNote(
                'Batch fisik sah dihitung sekali. Kapasitas wajan hanya informasi. '
                'Batas minimum dan campuran gula–nira masih menunggu konfirmasi.',
              ),
              const SizedBox(height: NiraSpace.md),
              if (usage.isEmpty)
                const SettingsMessage(
                  icon: Icons.history_outlined,
                  message: 'Belum ada pemakaian tercatat.',
                )
              else
                SettingsRows(
                  rows: [
                    for (final row in usage)
                      SettingsRecordTile(
                        title: 'Wajan ${row['wokNumber']}',
                        trailing: Text(
                          '${row['batchCount']} batch',
                          style: niraText(
                            NiraType.caption,
                            weight: FontWeight.w600,
                          ),
                        ),
                      ),
                  ],
                ),
            ],
            const SizedBox(height: NiraSpace.xl),
            const SettingsHeading('Riwayat versi'),
            const SizedBox(height: NiraSpace.sm),
            const SettingsNote(
              'Perubahan berlaku untuk pilihan baru. Riwayat batch tetap memakai versi sebelumnya.',
            ),
            const SizedBox(height: NiraSpace.md),
            if (rows.isEmpty)
              const SettingsMessage(
                icon: Icons.history_outlined,
                message: 'Belum ada versi yang tercatat.',
              )
            else
              SettingsRows(
                rows: [
                  for (final row in rows)
                    SettingsRecordTile(
                      title: '${row['code']} · versi ${row['version']}',
                      detail: _versionNote(row),
                    ),
                ],
              ),
          ],
        );
      },
    ),
  );

  String _versionNote(Json row) {
    final time = DateTime.tryParse('${row['createdAt']}')?.toLocal();
    return [
      row['name'],
      row['reason'],
      if (time != null) formatDateTime(time),
    ].whereType<String>().where((part) => part.isNotEmpty).join(' · ');
  }
}
