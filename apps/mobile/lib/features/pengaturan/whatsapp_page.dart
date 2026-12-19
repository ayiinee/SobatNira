import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/nira_loading.dart';
import '../bantuan/open_support_url.dart';
import '../pekerjaan/review_api.dart';
import 'settings_widgets.dart';

const _newsKinds = {
  'TRUCK_IN': ('Truk masuk', 'Saat nota truk diterima dari operator'),
  'COOKING': ('Mulai dimasak', 'Saat masakan pertama sebuah kloter tercatat'),
  'LOT_DONE': ('Kloter selesai', 'Hasil kloter setelah diselesaikan'),
  'NOTE_OLD': ('Nota lama', 'Nota yang terlalu lama menunggu diperiksa'),
  'CANE_WAITING': ('Tebu lama menunggu', 'Kloter yang belum juga digiling'),
  'NO_REPORT': ('Belum ada laporan', 'Foto produksi belum masuk di sif ini'),
  'SUMMARY': ('Rangkuman sif', 'Stok tebu dan kejadian tiap pergantian sif'),
  'QUOTA': ('Kuota paket', 'Saat kuota nota atau laporan AI mencapai 80% dan 100%'),
  'SUPPORT': ('Akses support', 'Permintaan izin dan pemakaian akses oleh tim SobatNira'),
};
const _defaultQuiet = {'start': '22:30', 'end': '05:30'};

/// Accepts the way people write their number: 0812…, 62812… or +62812….
String? _internationalPhone(String input) {
  final digits = input.replaceAll(RegExp(r'[\s().-]'), '');
  final phone = digits.startsWith('0')
      ? '+62${digits.substring(1)}'
      : digits.startsWith('62')
      ? '+$digits'
      : digits;
  return RegExp(r'^\+[1-9][0-9]{7,14}$').hasMatch(phone) ? phone : null;
}

class WhatsAppPage extends StatefulWidget {
  const WhatsAppPage({
    required this.api,
    required this.scope,
    required this.onNavigate,
    this.openUrl = openSupportUrl,
    super.key,
  });

  final ReviewApi api;
  final FactoryScope scope;
  final ValueChanged<NiraTab> onNavigate;
  final Future<bool> Function(Uri) openUrl;

  @override
  State<WhatsAppPage> createState() => _WhatsAppPageState();
}

class _WhatsAppPageState extends State<WhatsAppPage>
    with WidgetsBindingObserver {
  final _form = GlobalKey<FormState>();
  final _phone = TextEditingController();
  Json? _link;
  Json? _code;
  Object? _loadError;
  String? _error;
  bool _saving = false;

  /// A read that started before a change must not undo that change on screen.
  int _changes = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _phone.dispose();
    super.dispose();
  }

  // The number is connected, or disconnected, in WhatsApp itself.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !_saving) _load();
  }

  Future<void> _load() async {
    final changes = _changes;
    try {
      final link = await widget.api.whatsappLink(widget.scope);
      if (!mounted || changes != _changes) return;
      setState(() {
        _link = link;
        _loadError = null;
        if (link['connected'] == true) _code = null;
      });
    } catch (error) {
      if (mounted && _link == null) setState(() => _loadError = error);
    }
  }

  Future<void> _run(String failure, Future<void> Function() change) async {
    if (_saving) return;
    final before = _link;
    setState(() {
      _changes++;
      _saving = true;
      _error = null;
    });
    try {
      await change();
    } catch (_) {
      _link = before;
      _error = failure;
    }
    if (mounted) setState(() => _saving = false);
  }

  Future<void> _connect() async {
    if (!_form.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    await _run('Kode belum bisa dibuat. Coba lagi sebentar.', () async {
      _code = await widget.api.whatsappLink(
        widget.scope,
        method: 'POST',
        body: {'phone': _internationalPhone(_phone.text)},
      );
    });
    if (mounted && _error == null) await _openWhatsApp();
  }

  Future<void> _openWhatsApp() async {
    final url = _code?['url'] as String?;
    if (url == null) return;
    var opened = false;
    try {
      opened = await widget.openUrl(Uri.parse(url));
    } catch (_) {
      // The message below tells how to go on without the link.
    }
    if (!opened && mounted) {
      setState(
        () => _error =
            'WhatsApp belum terbuka. Salin pesan di atas lalu kirim sendiri.',
      );
    }
  }

  Future<void> _change(Json values) =>
      _run('Perubahan belum tersimpan. Coba lagi.', () async {
        setState(() => _link = {..._link!, ...values});
        _link = await widget.api.whatsappLink(
          widget.scope,
          method: 'PATCH',
          body: values,
        );
      });

  Future<void> _pickTime(Json quiet, String edge, String help) async {
    final parts = (quiet[edge] as String).split(':').map(int.parse).toList();
    final picked = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: parts[0], minute: parts[1]),
      initialEntryMode: TimePickerEntryMode.input,
      helpText: help,
      hourLabelText: 'Jam',
      minuteLabelText: 'Menit',
      errorInvalidText: 'Jam tidak valid',
      cancelText: 'Batal',
      confirmText: 'Simpan',
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(alwaysUse24HourFormat: true),
        child: child!,
      ),
    );
    if (picked == null || !mounted) return;
    String two(int value) => '$value'.padLeft(2, '0');
    final next = {
      'start': quiet['start'],
      'end': quiet['end'],
      edge: '${two(picked.hour)}:${two(picked.minute)}',
    };
    if (next['start'] == next['end']) {
      setState(() => _error = 'Jam mulai dan selesai tidak boleh sama.');
      return;
    }
    await _change({'quiet': next});
  }

  Future<void> _disconnect() async {
    final confirmed = await confirmSettingsChange(
      context,
      'Putuskan nomor ini? Kabar pabrik tidak lagi dikirim ke WhatsApp Anda.',
    );
    if (!confirmed || !mounted) return;
    await _run('Nomor belum terputus. Coba lagi.', () async {
      _link = await widget.api.whatsappLink(widget.scope, method: 'DELETE');
      _code = null;
    });
  }

  @override
  Widget build(BuildContext context) => SettingsPageFrame(
    title: 'WhatsApp saya',
    onNavigate: widget.onNavigate,
    keepTitleVisible: true,
    hideNavigationWhileEditing: true,
    children: [
      ...switch (_link) {
        null => [_loading()],
        final link when link['connected'] == true => _connected(link),
        _ => _disconnected(),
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

  Widget _loading() {
    final error = _loadError;
    if (error == null) {
      return const NiraLoading(label: 'Memuat sambungan WhatsApp…');
    }
    if (error is ReviewApiError &&
        (error.status == 503 || error.missingRoute)) {
      return const SettingsMessage(
        icon: Icons.info_outline,
        message: 'WhatsApp untuk admin dan owner belum diaktifkan.',
      );
    }
    return SettingsLoadError.fromError(
      error,
      message: 'Sambungan WhatsApp gagal dimuat.',
      onRetry: () {
        setState(() => _loadError = null);
        _load();
      },
    );
  }

  List<Widget> _disconnected() => [
    SettingsPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SettingsInfoRow(
            icon: Icons.chat_outlined,
            title: 'Sambungkan nomor',
            description:
                'Terima kabar ${widget.scope.factoryName} lewat WhatsApp.',
          ),
          const SizedBox(height: NiraSpace.lg),
          Form(
            key: _form,
            child: TextFormField(
              controller: _phone,
              enabled: !_saving,
              keyboardType: TextInputType.phone,
              autofillHints: const [AutofillHints.telephoneNumber],
              decoration: settingsInputDecoration(
                'Nomor WhatsApp Anda',
                hint: '0812…',
              ),
              validator: (value) => _internationalPhone(value ?? '') == null
                  ? 'Isi nomor WhatsApp yang benar, misalnya 0812…'
                  : null,
            ),
          ),
          const SizedBox(height: NiraSpace.md),
          NiraButton(
            _code == null ? 'Sambungkan' : 'Buat kode baru',
            _saving ? null : _connect,
          ),
          if (_code == null) ...[
            const SizedBox(height: NiraSpace.md),
            const SettingsNote(
              'WhatsApp akan terbuka dengan pesan yang sudah terisi. Kirim pesan itu dari nomor di atas.',
            ),
          ],
        ],
      ),
    ),
    if (_code case final code?) ...[
      const SizedBox(height: NiraSpace.md),
      _codePanel(code),
    ],
  ];

  Widget _codePanel(Json code) {
    final message = 'SAMBUNG ${code['code']}';
    final hasUrl = code['url'] != null;
    return SettingsPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            hasUrl
                ? 'Kirim pesan ini di WhatsApp'
                : 'Kirim pesan ini ke nomor WhatsApp SobatNira',
            style: niraText(NiraType.body),
          ),
          Row(
            children: [
              Expanded(
                child: SelectableText(
                  message,
                  style: niraText(NiraType.section, weight: FontWeight.w700),
                ),
              ),
              IconButton(
                tooltip: 'Salin pesan',
                icon: const Icon(Icons.copy_outlined, color: niraGreen),
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: message));
                  if (mounted) {
                    showSettingsSaved(context, message: 'Pesan disalin');
                  }
                },
              ),
            ],
          ),
          const SettingsNote(
            'Berlaku 10 menit dan hanya dari nomor yang Anda isi. Setelah terkirim, kembali ke halaman ini.',
          ),
          if (hasUrl)
            TextButton(
              onPressed: _openWhatsApp,
              child: const Text('Buka WhatsApp'),
            ),
        ],
      ),
    );
  }

  List<Widget> _connected(Json link) {
    final muted = (link['muted'] as List).cast<String>();
    final quiet = link['quiet'] as Json?;
    final news = [
      for (final kind in (link['kinds'] as List).cast<String>())
        if (_newsKinds[kind] case (final title, final detail))
          _toggle(
            title,
            detail,
            value: !muted.contains(kind),
            onChanged: (on) => _change({
              'muted': on
                  ? [...muted.where((item) => item != kind)]
                  : [...muted, kind],
            }),
          ),
    ];
    return [
      SettingsPanel(
        child: SettingsInfoRow(
          icon: Icons.chat_outlined,
          title: link['phone'] as String,
          description:
              'Kabar ${widget.scope.factoryName} dikirim ke nomor ini. Tulis pertanyaan di chat SobatNira.',
          status: const SettingsStatus('Tersambung'),
        ),
      ),
      if (news.isNotEmpty) ...[
        const SizedBox(height: NiraSpace.xl),
        SettingsGroup(title: 'Kabar yang dikirim', rows: news),
      ],
      const SizedBox(height: NiraSpace.xl),
      SettingsGroup(
        title: 'Waktu istirahat',
        rows: [
          _toggle(
            'Jam tenang',
            'Kabar ditahan lalu dikirim sesudahnya',
            value: quiet != null,
            onChanged: (on) => _change({'quiet': on ? _defaultQuiet : null}),
          ),
          if (quiet != null)
            for (final (edge, label) in const [
              ('start', 'Mulai'),
              ('end', 'Selesai'),
            ])
              ListTile(
                title: Text(label, style: niraText(NiraType.body)),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      (quiet[edge] as String).replaceFirst(':', '.'),
                      style: niraText(NiraType.body, weight: FontWeight.w600),
                    ),
                    const SizedBox(width: NiraSpace.xs),
                    const Icon(Icons.chevron_right, color: niraGreen, size: 20),
                  ],
                ),
                onTap: _saving
                    ? null
                    : () => _pickTime(quiet, edge, '$label jam tenang'),
              ),
        ],
      ),
      const SizedBox(height: NiraSpace.lg),
      TextButton.icon(
        onPressed: _saving ? null : _disconnect,
        icon: const Icon(Icons.link_off, size: 20),
        label: const Text('Putuskan'),
        style: TextButton.styleFrom(
          foregroundColor: Theme.of(context).colorScheme.error,
          minimumSize: const Size(0, 48),
          alignment: Alignment.centerLeft,
        ),
      ),
    ];
  }

  Widget _toggle(
    String title,
    String detail, {
    required bool value,
    required ValueChanged<bool> onChanged,
  }) => SwitchListTile(
    contentPadding: const EdgeInsets.symmetric(horizontal: NiraSpace.lg),
    title: Text(title, style: niraText(NiraType.body, weight: FontWeight.w600)),
    subtitle: Text(detail, style: niraText(NiraType.caption, color: niraLeaf)),
    value: value,
    onChanged: _saving ? null : onChanged,
  );
}
