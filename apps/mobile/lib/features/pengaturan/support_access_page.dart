import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/nira_loading.dart';
import '../kloter/demo_production.dart' show formatDateTime;
import '../pekerjaan/review_api.dart';
import 'settings_widgets.dart';

// Interim consent text until the team and legal settle the final wording.
const supportConsent =
    'Tim SobatNira dapat melihat nota, foto nota, laporan produksi, dan margin '
    'pabrik ini tanpa bisa mengubahnya. Setiap akses tercatat di riwayat.';

const _viewed = {
  'notes': 'daftar nota',
  'note': 'isi nota',
  'photo': 'foto nota',
  'production-report': 'laporan produksi',
  'profit-report': 'margin',
};

String _when(Object? value) => switch (DateTime.tryParse('$value')) {
  final time? => formatDateTime(time.toLocal()),
  null => '—',
};

/// Owner only: grant, revoke and answer support access requests, and see who opened what.
class SupportAccessPage extends StatefulWidget {
  const SupportAccessPage({
    required this.api,
    required this.scope,
    required this.onNavigate,
    super.key,
  });

  final ReviewApi api;
  final FactoryScope scope;
  final ValueChanged<NiraTab> onNavigate;

  @override
  State<SupportAccessPage> createState() => _SupportAccessPageState();
}

class _SupportAccessPageState extends State<SupportAccessPage> {
  Json? _state;
  List<Json> _history = const [];
  Object? _loadError;
  String? _error;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final [state, history] = await Future.wait([
        widget.api.supportAccess(widget.scope, ['support-access']),
        widget.api.supportAccess(widget.scope, ['support-access', 'history']),
      ]);
      if (!mounted) return;
      setState(() {
        _state = state;
        _history = (history['items'] as List).cast<Json>();
        _loadError = null;
      });
    } catch (error) {
      if (mounted) setState(() => _loadError = error);
    }
  }

  Future<void> _run(String failure, List<String> path, Json body) async {
    if (_saving) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.supportAccess(widget.scope, path, body: body);
      await _load();
    } on ReviewApiError catch (error) {
      _error = error.status == 409
          ? 'Permintaan ini sudah dijawab atau kedaluwarsa.'
          : failure;
      await _load();
    } catch (_) {
      _error = failure;
    }
    if (mounted) setState(() => _saving = false);
  }

  Future<void> _grant(String duration) => _run(
    'Izin belum tersimpan. Coba lagi.',
    ['support-access'],
    {'duration': duration},
  );

  Future<void> _revoke(String id) async {
    final confirmed = await confirmSettingsChange(
      context,
      'Cabut izin sekarang? Tim SobatNira langsung tidak bisa membuka data pabrik ini.',
    );
    if (!confirmed || !mounted) return;
    await _run('Izin belum tercabut. Coba lagi.', [
      'support-access',
      id,
      'revoke',
    ], const {});
  }

  Future<void> _answer(String request, String? duration) => _run(
    'Jawaban belum tersimpan. Coba lagi.',
    ['support-requests', request, duration == null ? 'reject' : 'approve'],
    {'duration': ?duration},
  );

  @override
  Widget build(BuildContext context) => SettingsPageFrame(
    title: 'Akses support',
    subtitle: 'Izinkan tim SobatNira membantu ${widget.scope.factoryName}.',
    onNavigate: widget.onNavigate,
    keepTitleVisible: true,
    children: [
      ...switch (_state) {
        null => [_loading()],
        final state => _content(state),
      },
      if (_error != null) ...[
        const SizedBox(height: NiraSpace.md),
        Semantics(
          liveRegion: true,
          child: Text(
            _error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
        ),
      ],
    ],
  );

  Widget _loading() => _loadError == null
      ? const NiraLoading(label: 'Memuat akses support…')
      : SettingsLoadError.fromError(
          _loadError!,
          message: 'Akses support gagal dimuat.',
          onRetry: () {
            setState(() => _loadError = null);
            _load();
          },
        );

  List<Widget> _content(Json state) {
    final active = state['active'] as Json?;
    final requests = (state['requests'] as List).cast<Json>();
    return [
      const SettingsNote(supportConsent),
      const SizedBox(height: NiraSpace.md),
      if (active != null)
        SettingsPanel(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Aktif sampai ${_when(active['expiresAt'])}',
                style: niraText(NiraType.body, weight: FontWeight.w700),
              ),
              const SizedBox(height: NiraSpace.sm),
              OutlinedButton(
                onPressed: _saving ? null : () => _revoke('${active['id']}'),
                child: const Text('Cabut'),
              ),
            ],
          ),
        )
      else ...[
        NiraButton('Izinkan 24 jam', _saving ? null : () => _grant('24h')),
        const SizedBox(height: NiraSpace.sm),
        OutlinedButton(
          onPressed: _saving ? null : () => _grant('7d'),
          child: const Text('Izinkan 7 hari'),
        ),
      ],
      if (requests.isNotEmpty) ...[
        const SizedBox(height: NiraSpace.lg),
        Text('Permintaan masuk', style: niraText(NiraType.section)),
        for (final request in requests) _request(request),
      ],
      const SizedBox(height: NiraSpace.lg),
      Text('Riwayat akses', style: niraText(NiraType.section)),
      if (_history.isEmpty)
        const SettingsNote('Belum ada akses.')
      else
        for (final item in _history) _historyRow(item),
    ];
  }

  Widget _request(Json request) {
    final id = '${request['id']}';
    return Padding(
      padding: const EdgeInsets.only(top: NiraSpace.sm),
      child: SettingsPanel(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('${request['reason']}', style: niraText(NiraType.body)),
            Text(
              '${request['requestedBy'] ?? 'Tim SobatNira'} · ${_when(request['createdAt'])}',
              style: niraText(NiraType.caption),
            ),
            const SizedBox(height: NiraSpace.sm),
            Wrap(
              spacing: NiraSpace.sm,
              runSpacing: NiraSpace.sm,
              children: [
                FilledButton(
                  onPressed: _saving ? null : () => _answer(id, '24h'),
                  child: const Text('Setujui 24 jam'),
                ),
                OutlinedButton(
                  onPressed: _saving ? null : () => _answer(id, '7d'),
                  child: const Text('Setujui 7 hari'),
                ),
                TextButton(
                  onPressed: _saving ? null : () => _answer(id, null),
                  child: const Text('Tolak'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _historyRow(Json item) {
    final actor = '${item['actor'] ?? '—'}';
    final title = switch (item['kind']) {
      'VIEWED' => 'Dibuka: ${_viewed[item['detail']] ?? item['detail']}',
      'REQUESTED' => 'Permintaan akses: ${item['detail']}',
      'APPROVED' => 'Permintaan disetujui',
      'REJECTED' => 'Permintaan ditolak',
      'GRANTED' =>
        'Izin diberikan (${item['detail'] == '7d' ? '7 hari' : '24 jam'})',
      'REVOKED' => 'Izin diakhiri',
      final kind => '$kind',
    };
    return ListTile(
      contentPadding: EdgeInsets.zero,
      title: Text(title),
      subtitle: Text('$actor · ${_when(item['at'])}'),
    );
  }
}
