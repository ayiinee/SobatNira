import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../../widgets/page_header.dart';
import 'harga_biaya_page.dart';
import 'settings_catalog_page.dart';
import 'settings_demo.dart';
import 'settings_forms_page.dart';
import 'settings_general_page.dart';
import 'settings_widgets.dart';

const settingsMenuBackground = Color(0xFFE1E8E2);

final _entries = {
  for (final entry in [...factoryEntries, ...productionEntries])
    entry.section: entry,
};

class PengaturanPage extends StatelessWidget {
  const PengaturanPage({
    required this.settings,
    required this.onNavigate,
    this.connectedFactoryName,
    this.connectedRole,
    this.connectedAccountName,
    this.onConnectedEntry,
    this.entryAvailability = const {},
    this.onOpenPekerjaan,
    this.reviewPushSetting,
    this.onSignOut,
    this.catalogLinks = const {},
    super.key,
  });

  final SettingsDemo settings;
  final ValueChanged<NiraTab> onNavigate;
  final String? connectedFactoryName;
  final String? connectedRole;
  final String? connectedAccountName;
  final Map<SettingSection, VoidCallback>? onConnectedEntry;
  final Map<SettingSection, Future<bool>> entryAvailability;
  final VoidCallback? onOpenPekerjaan;
  final Widget? reviewPushSetting;
  final VoidCallback? onSignOut;
  final Map<String, VoidCallback> catalogLinks;

  @override
  Widget build(BuildContext context) =>
      _withAvailableEntries(entryAvailability.entries, const {});

  // Resolve each optional row independently so hidden rows leave no dividers
  // or empty sections. A failed probe still lets users reach the retry action.
  Widget _withAvailableEntries(
    Iterable<MapEntry<SettingSection, Future<bool>>> checks,
    Set<SettingSection> available,
  ) {
    if (checks.isEmpty) return _buildMenu(available);
    final check = checks.first;
    return FutureBuilder<bool>(
      key: ValueKey(check.key),
      future: check.value,
      builder: (context, snapshot) => _withAvailableEntries(
        checks.skip(1),
        snapshot.data == true || snapshot.hasError
            ? {...available, check.key}
            : available,
      ),
    );
  }

  Widget _buildMenu(Set<SettingSection> available) => ListenableBuilder(
    listenable: settings,
    builder: (context, _) {
      final inset = niraPageInset(context);
      Widget? row(SettingSection section) {
        if (entryAvailability.containsKey(section) &&
            !available.contains(section)) {
          return null;
        }
        return _row(context, _entries[section]!);
      }

      return SingleChildScrollView(
        key: const PageStorageKey('pengaturan-scroll'),
        padding: EdgeInsets.only(
          bottom: onSignOut == null ? NiraSpace.lg : NiraSpace.sm,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _header(context),
            const SizedBox(height: NiraSpace.lg),
            ColoredBox(
              color: settingsMenuBackground,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: NiraSpace.sm,
                children: [
                  ?_section('Operasional produksi', inset, [
                    if (onOpenPekerjaan case final open?)
                      _menuRow(
                        'Nota perlu diperbaiki',
                        'Nota belum terbaca jelas atau belum terhubung',
                        'form',
                        open,
                      ),
                    row(SettingSection.facilities),
                    for (final entry in catalogLinks.entries)
                      _menuRow(
                        entry.key,
                        'Kelola daftar ${entry.key.toLowerCase()}',
                        entry.key == 'Pemasok' ? 'people' : 'science',
                        entry.value,
                      ),
                    row(SettingSection.grades),
                    row(SettingSection.prices),
                    row(SettingSection.rules),
                    row(SettingSection.additives),
                    row(SettingSection.forms),
                  ]),
                  ?_section('Pabrik & tim', inset, [
                    row(SettingSection.operators),
                    row(SettingSection.access),
                    row(SettingSection.shifts),
                  ]),
                  ?_section('Akun & notifikasi', inset, [
                    row(SettingSection.whatsapp),
                    reviewPushSetting,
                    row(SettingSection.support),
                  ]),
                  ?_section('Penyimpanan data', inset, [
                    row(SettingSection.retention),
                  ]),
                  if (onSignOut case final signOut?)
                    _sectionBackground(inset, _signOutButton(context, signOut)),
                ],
              ),
            ),
          ],
        ),
      );
    },
  );

  Widget _signOutButton(BuildContext context, VoidCallback signOut) {
    final red = Theme.of(context).colorScheme.error;
    final glow = [Shadow(color: red.withValues(alpha: .22), blurRadius: 3)];
    return OutlinedButton(
      onPressed: () => _confirmSignOut(context, signOut),
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(0, 48),
        foregroundColor: red,
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        elevation: 3,
        shadowColor: const Color(0x33174B35),
        side: const BorderSide(color: niraLine),
        padding: const EdgeInsets.symmetric(
          horizontal: NiraSpace.md,
          vertical: NiraSpace.sm,
        ),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(niraRadius * 1.5),
        ),
      ),
      child: Row(
        children: [
          SizedBox(
            width: 40,
            child: Icon(Icons.logout, size: 20, shadows: glow),
          ),
          const SizedBox(width: NiraSpace.sm),
          Flexible(
            child: Text(
              'Keluar',
              style: niraText(
                NiraType.body,
                weight: FontWeight.w600,
                color: red,
              ).copyWith(shadows: glow),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _confirmSignOut(
    BuildContext context,
    VoidCallback signOut,
  ) async {
    final colors = Theme.of(context).colorScheme;
    const actionShape = RoundedRectangleBorder(
      borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
    );
    const actionSize = Size(0, 48);
    const actionPadding = EdgeInsets.all(NiraSpace.sm);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: niraPaper,
        insetPadding: const EdgeInsets.all(NiraSpace.xl),
        constraints: const BoxConstraints(maxWidth: 360),
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
        ),
        scrollable: true,
        titlePadding: const EdgeInsets.fromLTRB(
          NiraSpace.lg,
          NiraSpace.lg,
          NiraSpace.lg,
          0,
        ),
        title: Text(
          'Keluar dari akun?',
          textAlign: TextAlign.center,
          style: niraText(NiraType.title, weight: FontWeight.bold),
        ),
        contentPadding: const EdgeInsets.fromLTRB(
          NiraSpace.lg,
          NiraSpace.sm,
          NiraSpace.lg,
          NiraSpace.md,
        ),
        content: Text(
          'Anda perlu masuk kembali untuk mengakses SobatNira.',
          textAlign: TextAlign.center,
          style: niraText(NiraType.body, color: niraLeaf),
        ),
        actionsPadding: const EdgeInsets.fromLTRB(
          NiraSpace.lg,
          0,
          NiraSpace.lg,
          NiraSpace.lg,
        ),
        actions: [
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => Navigator.pop(dialogContext, false),
                    style: OutlinedButton.styleFrom(
                      minimumSize: actionSize,
                      padding: actionPadding,
                      shape: actionShape,
                      foregroundColor: niraGreen,
                      backgroundColor: Colors.transparent,
                      side: const BorderSide(color: niraLine, width: 1.5),
                      textStyle: niraText(
                        NiraType.body,
                        weight: FontWeight.bold,
                      ),
                    ),
                    child: const Text('Batal'),
                  ),
                ),
                const SizedBox(width: NiraSpace.sm),
                Expanded(
                  child: FilledButton(
                    onPressed: () => Navigator.pop(dialogContext, true),
                    style: FilledButton.styleFrom(
                      minimumSize: actionSize,
                      padding: actionPadding,
                      shape: actionShape,
                      backgroundColor: colors.error,
                      foregroundColor: colors.onError,
                    ),
                    child: const Text('Keluar'),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
    if (confirmed == true && context.mounted) signOut();
  }

  Widget _header(BuildContext context) {
    final factory = connectedFactoryName ?? settings.factory.name;
    final role = connectedRole ?? 'Pemilik';
    final account = [?connectedAccountName, role].join(' · ');
    final open = _entryAction(context, _entries[SettingSection.identity]!);
    final summary = Padding(
      padding: const EdgeInsets.all(NiraSpace.md),
      child: Row(
        children: [
          const DecoratedBox(
            decoration: BoxDecoration(
              color: Color(0xFFEBF2EB),
              borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
            ),
            child: _SettingIcon('factory'),
          ),
          const SizedBox(width: NiraSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Pabrik aktif',
                  style: niraText(NiraType.caption, color: niraLeaf),
                ),
                Text(
                  factory,
                  style: niraText(NiraType.section, weight: FontWeight.w600),
                ),
                Text(
                  account,
                  style: niraText(NiraType.caption, color: niraLeaf),
                ),
              ],
            ),
          ),
          if (open != null)
            const Icon(Icons.chevron_right, color: niraGreen, size: 20),
        ],
      ),
    );
    return NiraPageHeader(
      title: const Text('Pengaturan'),
      showBack: false,
      gradient: true,
      summary: SettingsPanel(
        padding: EdgeInsets.zero,
        child: open == null
            ? summary
            : Semantics(
                container: true,
                label: 'Identitas pabrik',
                value: '$factory, $account',
                button: true,
                onTap: open,
                excludeSemantics: true,
                child: InkWell(onTap: open, child: summary),
              ),
      ),
    );
  }

  Widget? _section(String title, double inset, List<Widget?> entries) {
    final rows = entries.whereType<Widget>().toList();
    if (rows.isEmpty) return null;
    return _sectionBackground(
      inset,
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SettingsHeading(title, weight: FontWeight.bold),
          const SizedBox(height: NiraSpace.sm),
          SettingsRows(rows: rows, dividerIndent: 60, elevation: 3),
        ],
      ),
    );
  }

  Widget _sectionBackground(double inset, Widget child) => Container(
    padding: EdgeInsets.symmetric(horizontal: inset, vertical: NiraSpace.md),
    color: Colors.white,
    child: child,
  );

  VoidCallback? _entryAction(BuildContext context, SettingEntry entry) {
    final callbacks = onConnectedEntry;
    if (callbacks != null) return callbacks[entry.section];
    if (entry.section == SettingSection.retention ||
        entry.section == SettingSection.whatsapp ||
        entry.section == SettingSection.support) {
      return null;
    }
    return () => _open(context, entry);
  }

  Widget? _row(BuildContext context, SettingEntry entry) {
    final open = _entryAction(context, entry);
    if (open == null) return null;
    return _menuRow(
      entry.title,
      switch (onConnectedEntry == null ? null : entry.section) {
        SettingSection.facilities => 'Wajan yang tercatat di produksi',
        SettingSection.access => 'Lihat anggota dan peran di pabrik ini',
        SettingSection.grades => 'Daftar grade hasil produksi',
        SettingSection.prices => 'Harga dan biaya tercatat per kloter',
        _ => entry.subtitle,
      },
      entry.icon,
      open,
    );
  }

  Widget _menuRow(
    String title,
    String subtitle,
    String icon,
    VoidCallback open,
  ) {
    return Semantics(
      label: title,
      button: true,
      onTap: open,
      excludeSemantics: true,
      child: InkWell(
        onTap: open,
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: NiraSpace.md,
            vertical: NiraSpace.sm,
          ),
          child: Row(
            children: [
              _SettingIcon(icon),
              const SizedBox(width: NiraSpace.sm),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: niraText(NiraType.body, weight: FontWeight.w600),
                    ),
                    const SizedBox(height: NiraSpace.xs),
                    Text(
                      subtitle,
                      style: niraText(NiraType.caption, color: niraLeaf),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right, color: niraGreen, size: 20),
            ],
          ),
        ),
      ),
    );
  }

  void _open(BuildContext context, SettingEntry entry) {
    final page = switch (entry.section) {
      SettingSection.prices => HargaBiayaPage(
        settings: settings,
        onNavigate: onNavigate,
      ),
      SettingSection.identity || SettingSection.rules => SettingsGeneralPage(
        entry: entry,
        settings: settings,
        onNavigate: onNavigate,
      ),
      SettingSection.forms => SettingsFormsPage(
        settings: settings,
        onNavigate: onNavigate,
      ),
      _ => SettingsCatalogPage(
        entry: entry,
        settings: settings,
        onNavigate: onNavigate,
      ),
    };
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => page));
  }
}

class _SettingIcon extends StatelessWidget {
  const _SettingIcon(this.name);
  final String name;

  @override
  Widget build(BuildContext context) {
    final icon = switch (name) {
      'facilities' => Icons.precision_manufacturing,
      'people' => Icons.groups,
      'chat' => Icons.chat,
      'schedule' => Icons.watch_later,
      'security' => Icons.admin_panel_settings,
      'rule' => Icons.fact_check,
      'grade' => Icons.workspace_premium,
      'science' => Icons.science,
      'form' => Icons.assignment,
      'calculator' => Icons.calculate,
      _ => Icons.factory,
    };
    return SizedBox(
      width: 40,
      height: 40,
      child: Center(child: Icon(icon, size: 24, color: niraGreen)),
    );
  }
}
