import 'demo_production.dart';

const intakeDetailLabels = [
  'Tanggal masuk',
  'Jenis tebu',
  'Pengirim',
  'No. Kendaraan',
  'Operator',
];
const millingDetailLabels = [
  'Tanggal penggilingan',
  'Operator',
  'Kloter sumber',
];
const batchOverviewLabels = ['Nira yang dimasak', 'Hasil timbang'];
const batchProcessLabels = ['Brix tebu acuan', 'Jam turun', 'Bagian kloter'];
const batchCookingSections = [
  (
    'Data pemasakan',
    [
      'Tanggal masak',
      'Tanggal',
      'Sesi',
      'Asal nira',
      'Jenis tebu',
      'Brix tebu acuan',
    ],
  ),
  ('Bahan tambahan', ['Takaran gamping', 'BTP lainnya']),
];

/// Both data sources use the demo's field order. Missing API values stay empty.
List<DemoField> detailFields(List<String> labels, List<DemoField> fields) => [
  for (final label in labels)
    fields.where((field) => field.label == label).firstOrNull ??
        DemoField(label, '—'),
];
