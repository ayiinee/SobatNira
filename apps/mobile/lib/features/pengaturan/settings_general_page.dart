import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import 'settings_demo.dart';
import 'settings_widgets.dart';

class SettingsGeneralPage extends StatelessWidget {
  const SettingsGeneralPage({
    required this.entry,
    required this.settings,
    required this.onNavigate,
    super.key,
  });

  final SettingEntry entry;
  final SettingsDemo settings;
  final ValueChanged<NiraTab> onNavigate;

  @override
  Widget build(BuildContext context) => SettingsPageFrame(
    title: entry.title,
    onNavigate: onNavigate,
    children: switch (entry.section) {
      SettingSection.identity => [_identity(context)],
      SettingSection.rules => _rules(context),
      _ => throw ArgumentError.value(entry.section, 'section'),
    },
  );

  Widget _identity(BuildContext context) {
    final factory = settings.factory;
    return SettingsPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: NiraSpace.md,
        children: [
          const SettingsHeading('Data pabrik'),
          SettingsForm(
            fields: [
              SettingsField('Nama pabrik', initial: factory.name),
              SettingsField('Kode pabrik', initial: factory.code),
              SettingsField('Cabang', initial: factory.branch),
              SettingsField(
                'Zona waktu',
                initial: factory.timezone,
                options: const [
                  'Asia/Jakarta',
                  'Asia/Makassar',
                  'Asia/Jayapura',
                ],
              ),
            ],
            onSave: (values) {
              settings.saveFactory((
                name: values['Nama pabrik']!,
                code: values['Kode pabrik']!,
                branch: values['Cabang']!,
                timezone: values['Zona waktu']!,
              ));
              showSettingsSaved(context);
            },
            onCancel: () => Navigator.maybePop(context),
          ),
        ],
      ),
    );
  }

  List<Widget> _rules(BuildContext context) => [
    const SettingsGroup(
      title: 'Pencatatan produksi',
      rowPadding: EdgeInsets.all(NiraSpace.lg),
      rows: [
        SettingsInfoRow(
          icon: Icons.merge_outlined,
          title: 'Campuran antar kloter',
          description:
              'Catat volume dari setiap kloter asal. Alokasi memakai proporsi liter setelah batch penerima tervalidasi.',
        ),
        SettingsInfoRow(
          icon: Icons.repeat,
          title: 'Masak ulang',
          description:
              'Catat berat gula yang dipakai serta batch asal dan penerima. Dampaknya pada kapasitas dan nilai masih perlu dikonfirmasi.',
        ),
        SettingsInfoRow(
          icon: Icons.straighten_outlined,
          title: 'Konversi satuan',
          description:
              'Kolom ISI pada Nota Produksi dicatat dalam kg. Konversinya ke liter kontribusi masih menunggu keputusan.',
        ),
      ],
    ),
    const SizedBox(height: NiraSpace.xl),
    SettingsPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: NiraSpace.md,
        children: [
          const SettingsHeading('Konfigurasi demo'),
          SettingsForm(
            fields: [
              SettingsField(
                'Batas volume batch',
                initial: settings.batchLimit,
                suffix: 'L',
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                validator: validatePositiveDecimal,
              ),
            ],
            onSave: (values) {
              settings.saveBatchLimit(values['Batas volume batch']!);
              showSettingsSaved(context);
            },
            onCancel: () => Navigator.maybePop(context),
          ),
        ],
      ),
    ),
  ];
}
