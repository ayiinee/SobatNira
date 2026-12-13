import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/nira_loading.dart';
import '../pekerjaan/review_api.dart';
import 'settings_demo.dart';
import 'settings_widgets.dart';

class ConnectedSettingsPage extends StatefulWidget {
  const ConnectedSettingsPage({
    required this.entry,
    required this.api,
    required this.scope,
    required this.onNavigate,
    super.key,
  });

  final SettingEntry entry;
  final ReviewApi api;
  final FactoryScope scope;
  final ValueChanged<NiraTab> onNavigate;

  @override
  State<ConnectedSettingsPage> createState() => _ConnectedSettingsPageState();
}

class _ConnectedSettingsPageState extends State<ConnectedSettingsPage> {
  late Future<List<Widget>> _content = _load();
  bool _saving = false;

  Future<void> _save(
    Future<Json> Function() action,
    String Function(Json) notice,
  ) async {
    if (_saving) return;
    _saving = true;
    try {
      final result = await action();
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(notice(result))));
      setState(() => _content = _load());
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              error is ReviewApiError
                  ? error.detail ?? error.message
                  : 'Pengaturan gagal disimpan.',
            ),
          ),
        );
        setState(() => _content = _load());
      }
    } finally {
      _saving = false;
    }
  }

  Future<void> _profile(Json factory) async {
    if (_saving) return;
    final values = await showSettingsEditor(
      context,
      title: 'Edit profil pabrik',
      fields: [
        SettingsField(
          'Kode pabrik',
          initial: factory['displayCode'] as String? ?? '',
          optional: true,
        ),
        SettingsField(
          'Cabang',
          initial: factory['branchName'] as String? ?? '',
          optional: true,
        ),
        SettingsField(
          'WhatsApp bantuan',
          initial: factory['supportPhone'] as String? ?? '',
          optional: true,
          keyboardType: TextInputType.phone,
          hint: '+62…',
          validator: (value) => RegExp(r'^\+[1-9][0-9]{7,14}$').hasMatch(value)
              ? null
              : 'Pakai format internasional, misalnya +62…',
        ),
      ],
    );
    if (values == null || !mounted) return;
    String? optional(String key) {
      final value = values[key]!.trim();
      return value.isEmpty ? null : value;
    }

    await _save(
      () => widget.api.writeProduction(widget.scope.basePath, {
        'version': factory['version'],
        'displayCode': optional('Kode pabrik'),
        'branchName': optional('Cabang'),
        'supportPhone': optional('WhatsApp bantuan'),
      }, id: 'profile'),
      (_) => 'Profil pabrik diperbarui.',
    );
  }

  Future<void> _inviteAdmin() async {
    if (_saving) return;
    final values = await showSettingsEditor(
      context,
      title: 'Tambahkan admin pabrik',
      saveLabel: 'Undang admin',
      fields: [
        SettingsField(
          'Email admin',
          keyboardType: TextInputType.emailAddress,
          validator: (value) =>
              RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(value)
              ? null
              : 'Periksa email admin.',
        ),
      ],
      confirmation: (value) =>
          'Berikan akses admin pabrik ini kepada ${value['Email admin']}?',
    );
    if (values == null || !mounted) return;
    await _save(
      () => widget.api.writeProduction(
        [...widget.scope.basePath, 'memberships', 'admin'],
        {'email': values['Email admin']},
      ),
      (result) => result['inviteSent'] == true
          ? 'Undangan admin dikirim.'
          : 'Akun mendapat akses admin pabrik.',
    );
  }

  Future<void> _setAdminActive(Json member, bool active) async {
    if (_saving) return;
    final confirmed = await confirmSettingsChange(
      context,
      active
          ? 'Aktifkan kembali akses admin ini?'
          : 'Nonaktifkan akses admin ini pada pabrik ini?',
    );
    if (!confirmed || !mounted) return;
    await _save(
      () => widget.api.writeProduction(
        [...widget.scope.basePath, 'memberships'],
        {'isActive': active},
        id: member['userId'] as String,
      ),
      (_) => active ? 'Akses admin diaktifkan.' : 'Akses admin dinonaktifkan.',
    );
  }

  Future<void> _holdRetention() async {
    if (_saving) return;
    final values = await showSettingsEditor(
      context,
      title: 'Tunda penghapusan',
      saveLabel: 'Tunda penghapusan',
      fields: const [
        SettingsField('Alasan penundaan'),
        SettingsField(
          'Berlaku untuk',
          initial: 'Pabrik ini',
          options: ['Pabrik ini', 'Seluruh perusahaan'],
        ),
      ],
      confirmation: (data) => data['Berlaku untuk'] == 'Seluruh perusahaan'
          ? 'Tunda penghapusan data untuk seluruh perusahaan?'
          : 'Tunda penghapusan data untuk seluruh pabrik ini?',
    );
    if (!mounted || values == null) return;
    await _save(
      () => widget.api.writeProduction(
        [...widget.scope.basePath, 'retention', 'holds'],
        {
          'caseReference': values['Alasan penundaan']!.trim(),
          if (values['Berlaku untuk'] == 'Seluruh perusahaan')
            'scope': 'tenant',
        },
      ),
      (_) => 'Penghapusan ditunda.',
    );
  }

  Future<void> _releaseRetention(Json hold) async {
    if (_saving) return;
    final confirmed = await confirmSettingsChange(
      context,
      'Akhiri penundaan? Data akan kembali mengikuti jadwal penghapusan.',
    );
    if (!confirmed || !mounted) return;
    await _save(
      () => widget.api.writeProduction([
        ...widget.scope.basePath,
        'retention',
        'holds',
        hold['id'] as String,
        'release',
      ], {}),
      (_) => 'Penundaan penghapusan berakhir.',
    );
  }

  Future<List<Widget>> _load() async {
    final scope = widget.scope;
    final api = widget.api;
    switch (widget.entry.section) {
      case SettingSection.retention:
        final path = [...scope.basePath, 'retention'];
        final data = await api.getProduction(path);
        final result = await api.getProduction([...path, 'holds']);
        final schedule = data['reportSchedule'] as Json;
        final holds = (result['holds'] as List).cast<Json>();
        return [
          _group([
            SettingsInfoRow(
              icon: Icons.schedule_outlined,
              title: 'Waktu unduh laporan',
              description:
                  '${(schedule['expiresAfterHours'] as int) ~/ 24} hari setelah laporan siap',
            ),
            const SettingsInfoRow(
              icon: Icons.description_outlined,
              title: 'Setelah masa unduh berakhir',
              description:
                  'Kamu bisa membuat laporan baru dari data produksi yang tersedia. Hasilnya mengikuti data saat laporan baru dibuat.',
            ),
            const SettingsInfoRow(
              icon: Icons.shield_outlined,
              title: 'Nota dan foto bukti',
              description:
                  'Nota, foto bukti yang terhubung, dan catatan produksi tetap tersimpan. Buka Kloter untuk mencari riwayat produksi.',
            ),
          ]),
          const SizedBox(height: NiraSpace.lg),
          ExpansionTile(
            tilePadding: EdgeInsets.zero,
            title: Text(
              'Penundaan untuk pemeriksaan',
              style: niraText(NiraType.section, weight: FontWeight.w700),
            ),
            children: [
              const Text(
                'Gunakan jika data masih diperlukan untuk pemeriksaan atau penyelesaian masalah. Penundaan menahan penghapusan file. Batas waktu unduh laporan tetap berlaku.',
              ),
              const SizedBox(height: NiraSpace.md),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(48, 48),
                ),
                onPressed: _holdRetention,
                icon: const Icon(Icons.pause_circle_outline, size: 20),
                label: const Text('Tunda penghapusan'),
              ),
              if (holds.isNotEmpty) ...[
                const SizedBox(height: NiraSpace.lg),
                _group([
                  for (final hold in holds)
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SettingsInfoRow(
                          icon: Icons.pause_circle_outline,
                          title: hold['caseReference'] as String,
                          description: hold['scope'] == 'tenant'
                              ? 'Seluruh perusahaan'
                              : hold['documentId'] as String? ??
                                    'Seluruh pabrik',
                        ),
                        if (hold['canRelease'] == true)
                          TextButton(
                            style: TextButton.styleFrom(
                              minimumSize: const Size(48, 48),
                            ),
                            onPressed: () => _releaseRetention(hold),
                            child: const Text('Akhiri penundaan'),
                          ),
                      ],
                    ),
                ]),
              ],
              if (holds.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: NiraSpace.md),
                  child: Text('Belum ada penundaan penghapusan.'),
                ),
            ],
          ),
          const SizedBox(height: NiraSpace.xl * 3),
        ];
      case SettingSection.identity:
        final factory = await api.getProduction(scope.basePath);
        return [
          _factoryCard(factory['name'] as String),
          const SizedBox(height: NiraSpace.md),
          _group([
            SettingsInfoRow(
              icon: Icons.apartment_outlined,
              title: 'Tenant',
              description: scope.tenantName,
            ),
            SettingsInfoRow(
              icon: Icons.verified_user_outlined,
              title: 'Peran Anda',
              description: _role(factory['role']),
            ),
            for (final (key, title, icon) in const [
              ('displayCode', 'Kode pabrik', Icons.tag),
              ('branchName', 'Cabang', Icons.place_outlined),
              ('supportPhone', 'WhatsApp bantuan', Icons.support_agent),
            ])
              if (factory[key] case final String value)
                SettingsInfoRow(icon: icon, title: title, description: value),
          ]),
          if (factory['role'] == 'owner' && factory['version'] is int) ...[
            const SizedBox(height: NiraSpace.lg),
            OutlinedButton.icon(
              onPressed: () => _profile(factory),
              icon: const Icon(Icons.edit_outlined),
              label: const Text('Edit profil pabrik'),
            ),
          ],
        ];
      case SettingSection.access:
        if (scope.role != 'owner') throw const ReviewApiError(403);
        final data = await api.getProduction([
          ...scope.basePath,
          'memberships',
        ]);
        final members = (data['memberships'] as List).cast<Json>();
        return [
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48)),
            onPressed: _inviteAdmin,
            icon: const Icon(Icons.person_add_outlined, size: 20),
            label: const Text('Tambahkan admin'),
          ),
          const SizedBox(height: NiraSpace.xl),
          Semantics(
            container: true,
            headingLevel: 2,
            child: Text(
              'Anggota pabrik',
              style: niraText(NiraType.section, weight: FontWeight.w700),
            ),
          ),
          const SizedBox(height: NiraSpace.md),
          if (members.isEmpty)
            const SettingsMessage(
              icon: Icons.people_outline,
              message: 'Belum ada anggota tercatat.',
            )
          else
            _group([
              for (final member in members)
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SettingsInfoRow(
                      icon: Icons.person_outline,
                      title: _role(member['role']),
                      description:
                          member['email'] as String? ??
                          'ID akun ${member['userId'] as String}',
                      status: _status(member['isActive'] as bool),
                    ),
                    if (member['role'] == 'admin') ...[
                      const SizedBox(height: NiraSpace.sm),
                      Padding(
                        padding: const EdgeInsets.only(left: 36 + NiraSpace.md),
                        child: TextButton(
                          style: TextButton.styleFrom(
                            minimumSize: const Size(48, 44),
                          ),
                          onPressed: () => _setAdminActive(
                            member,
                            member['isActive'] != true,
                          ),
                          child: Text(
                            member['isActive'] == true
                                ? 'Nonaktifkan admin'
                                : 'Aktifkan admin',
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
            ]),
        ];
      case SettingSection.shifts:
      case SettingSection.rules:
      case SettingSection.additives:
      case SettingSection.operators:
      case SettingSection.whatsapp:
      case SettingSection.support:
      case SettingSection.facilities:
      case SettingSection.grades:
      case SettingSection.forms:
      case SettingSection.prices:
        throw StateError(
          'Bagian pengaturan ini tidak memakai halaman tersebut.',
        );
    }
  }

  Widget _group(List<Widget> rows) => SettingsPanel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < rows.length; index++) ...[
          if (index > 0) const Divider(height: NiraSpace.xl, color: niraLine),
          rows[index],
        ],
      ],
    ),
  );

  Widget _factoryCard(String name) => DecoratedBox(
    decoration: BoxDecoration(
      color: niraGreen,
      borderRadius: BorderRadius.circular(niraRadius * 1.5),
    ),
    child: Padding(
      padding: const EdgeInsets.all(NiraSpace.lg),
      child: Row(
        children: [
          const ExcludeSemantics(
            child: Icon(Icons.factory_outlined, color: niraYellow, size: 32),
          ),
          const SizedBox(width: NiraSpace.lg),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Nama pabrik',
                  style: niraText(NiraType.body, color: Colors.white),
                ),
                const SizedBox(height: NiraSpace.xs),
                Text(
                  name,
                  style: niraText(
                    NiraType.metric,
                    color: Colors.white,
                    weight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    ),
  );

  Widget _status(bool active) => DecoratedBox(
    decoration: BoxDecoration(
      color: active
          ? niraGreen.withValues(alpha: .09)
          : niraLine.withValues(alpha: .55),
      borderRadius: BorderRadius.circular(niraRadius),
    ),
    child: Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: NiraSpace.sm,
        vertical: NiraSpace.xs,
      ),
      child: Text(
        active ? 'Aktif' : 'Nonaktif',
        style: niraText(NiraType.caption, weight: FontWeight.w700),
      ),
    ),
  );

  String _role(Object? role) => switch (role) {
    'owner' => 'Pemilik',
    'admin' => 'Admin',
    _ => throw const FormatException('Peran akun tidak dikenali.'),
  };

  @override
  Widget build(BuildContext context) => FutureBuilder<List<Widget>>(
    future: _content,
    builder: (context, snapshot) {
      return SettingsPageFrame(
        title: widget.entry.title,
        keepTitleVisible: widget.entry.section != SettingSection.retention,
        subtitle: widget.entry.section == SettingSection.identity
            ? null
            : widget.scope.factoryName,
        onNavigate: widget.onNavigate,
        children: [
          if (snapshot.connectionState != ConnectionState.done)
            const NiraLoading(label: 'Memuat pengaturan…')
          else if (snapshot.hasError)
            SettingsLoadError.fromError(
              snapshot.error,
              message: 'Data pengaturan belum bisa dimuat.',
              onRetry: () => setState(() {
                _content = _load();
              }),
            )
          else
            ...snapshot.requireData,
        ],
      );
    },
  );
}
