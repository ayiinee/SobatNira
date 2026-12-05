import '../pekerjaan/review_api.dart';

// Synthetic, offline data for presenting the owner Agents tab. Shapes mirror the NestJS
// capability envelope and assistant reply; every number here is illustrative.

DateTime _daysAgo(int days, [int hour = 9]) {
  final now = DateTime.now();
  return DateTime(now.year, now.month, now.day - days, hour);
}

Json demoEnvelope(Json result, {String dataStatus = 'complete'}) => {
  'status': dataStatus == 'partial' ? 'partial' : 'ok',
  'data_status': dataStatus,
  'missing_relations': <String>[],
  'limitations': <String>[],
  'sources': [
    {'lotId': 'demo-lot-a', 'snapshotId': 'demo-snapshot-1'},
  ],
  'result': result,
};

const _layout = {
  'code': 'UNKNOWN_LAYOUT',
  'severity': 'ERROR',
  'message': 'Template nota perlu ditinjau.',
};
const _hasil = {
  'code': 'OUTPUT_ROW_VERIFICATION_REQUIRED',
  'severity': 'ERROR',
  'message': 'HASIL baris 2 belum terbaca.',
  'field_path': 'cane_blocks[0].batches[1].output.hasil_kg',
};
const _kloter = {
  'code': 'KLOTER_MATCH_AMBIGUOUS',
  'severity': 'WARNING',
  'message': 'Ada dua kloter dengan kode mirip.',
};

final _notes = [
  for (final (i, type, status, reasons) in [
    (1, 'PRODUCTION_NOTE', 'MANUAL_REVIEW_REQUIRED', [_hasil]),
    (2, 'TRUCK_ARRIVAL_NOTE', 'MANUAL_REVIEW_REQUIRED', [_layout]),
    (3, 'PRODUCTION_NOTE', 'PENDING_VALIDATION', [_kloter]),
    (4, 'TRUCK_ARRIVAL_NOTE', 'VALIDATED', <Map<String, String>>[]),
    (5, 'PRODUCTION_NOTE', 'VALIDATED', <Map<String, String>>[]),
  ])
    {
      'task_id': 'demo-task-$i',
      'document_id': 'demo-document-$i',
      'revision_id': 'demo-revision-$i',
      'status': status,
      'document_type': type,
      'version': i == 1 ? 2 : 1,
      'processing_status': reasons.isEmpty
          ? 'EXTRACTED'
          : 'MANUAL_REVIEW_REQUIRED',
      'operator_status': i == 3 ? 'CONFIRMED' : 'NOT_REQUESTED',
      'received_at': _daysAgo(i, 7 + i).toUtc().toIso8601String(),
      'sender_name': 'Operator Contoh',
      'media_asset_id': 'demo-asset-$i',
      'reasons': reasons,
    },
];

Json demoCapability(String operation, Json args) => switch (operation) {
  'get_document_attention' => _attention(args),
  'compare_production_periods' => demoEnvelope({
    'first': {
      'totals': _totals('1120'),
      'grades': [
        {'code': 'AP', 'weightKg': '600'},
        {'code': 'BP', 'weightKg': '520'},
      ],
    },
    'second': {
      'totals': _totals('1248'),
      'grades': [
        {'code': 'AP', 'weightKg': '750'},
        {'code': 'BP', 'weightKg': '498'},
      ],
    },
  }),
  'get_production_summary' ||
  'get_grade_distribution' ||
  'get_report_snapshot' => demoEnvelope({
    'totals': _totals('1248'),
    'grades': [
      {'code': 'AP', 'weightKg': '750', 'exactValueRupiah': '15000000'},
      {'code': 'BP', 'weightKg': '498', 'exactValueRupiah': '8466000'},
    ],
  }),
  'get_lot_traceability' => demoEnvelope({
    'id': args['lotId'],
    'code': _lotCode(args['lotId']),
    'status': 'closed',
    'receivedAt': _daysAgo(6).toUtc().toIso8601String(),
    'netWeightGrams': '5240000',
    'caneTypeCode': 'BL',
    'juiceProducedLiters': '2900',
    'intake': {
      'approvedAt': _daysAgo(6, 11).toUtc().toIso8601String(),
      'document': {'documentId': 'demo-document-4', 'revisionNumber': 1},
    },
    'milling': {
      'approvedAt': _daysAgo(5, 14).toUtc().toIso8601String(),
      'document': {'documentId': 'demo-document-5', 'revisionNumber': 2},
    },
  }),
  'get_lot_contribution_summary' => demoEnvelope({
    'items': [
      {'batchId': 'demo-batch-1', 'quantityMl': '90000'},
      {'batchId': 'demo-batch-2', 'quantityMl': '125000'},
    ],
    'unit': 'mL',
    'pageConsumedQuantityMl': '215000',
    'nextOffset': null,
  }),
  _ => demoEnvelope({}, dataStatus: 'no_data'),
};

Json _totals(String sugar) => {
  'lotCount': 6,
  'batchCount': 14,
  'caneNetKg': sugar == '1248' ? '18420' : '17260',
  'finalSugarKg': sugar,
  'productionValueRupiah': sugar == '1248' ? '23466000' : '21840000',
  'totalCostRupiah': '19800000',
  'productionMarginRupiah': sugar == '1248' ? '3666000' : '2040000',
};

String _lotCode(Object? id) =>
    id == 'demo-lot-b' ? 'MJT-B' : (id == 'demo-lot-c' ? 'MJT-C' : 'MJT-A');

Json _attention(Json args) {
  final status = args['status'];
  final code = args['issueCode'];
  final document = args['documentId'];
  final matching = [
    for (final note in _notes)
      if ((status == null ||
              note['status'] == status ||
              (status == 'HELD' && note['status'] != 'VALIDATED')) &&
          (code == null ||
              (note['reasons'] as List).any((r) => r['code'] == code)) &&
          (document == null || note['document_id'] == document))
        note,
  ];
  final byReason = <String, int>{};
  for (final note in _notes.where((n) => n['status'] != 'VALIDATED')) {
    for (final reason in note['reasons'] as List) {
      byReason.update(
        reason['code'] as String,
        (n) => n + 1,
        ifAbsent: () => 1,
      );
    }
  }
  final byStatus = <String, int>{};
  for (final note in _notes) {
    byStatus.update(note['status'] as String, (n) => n + 1, ifAbsent: () => 1);
  }
  return demoEnvelope({
    'matching': matching.length,
    'byStatus': byStatus,
    'byReason': [
      for (final entry in byReason.entries)
        {'code': entry.key, 'count': entry.value},
    ],
    'items': matching,
    'nextOffset': null,
  }, dataStatus: matching.isEmpty ? 'no_data' : 'complete');
}

Json demoReviewDetail(String taskId) {
  final note = _notes.firstWhere(
    (n) => n['task_id'] == taskId,
    orElse: () => _notes.first,
  );
  Json field(Object? value, [String status = 'READ', String? unit]) => {
    'status': status,
    'normalized_value': value,
    'unit': ?unit,
  };
  return {
    ...note,
    'id': taskId,
    'issues': note['reasons'],
    'extraction': {
      'cane_blocks': [
        {
          'cane_label': field('MJT-A'),
          'batches': [
            {
              'row_reference': 'baris 1',
              'pan_number': field(1),
              'output': {
                'grade': field('AP'),
                'hasil_kg': field(250, 'READ', 'kg'),
              },
            },
            {
              'row_reference': 'baris 2',
              'pan_number': field(2),
              'output': {
                'grade': field('AP'),
                'hasil_kg': field(null, 'UNREADABLE', 'kg'),
              },
            },
          ],
        },
      ],
    },
    'revisions': [
      {'version': note['version'], 'created_at': note['received_at']},
    ],
  };
}

final demoBatchRows = [
  for (final (i, code, lot) in [
    (1, 'B-2611-01', 'demo-lot-a'),
    (2, 'B-2611-02', 'demo-lot-a'),
    (3, 'B-2611-03', 'demo-lot-b'),
  ])
    {
      'id': 'demo-batch-$i',
      'code': code,
      'lot_id': lot,
      'wok_number': i,
      'status': 'approved',
      'occurred_at': _daysAgo(i).toUtc().toIso8601String(),
      'physical_weight_kg': ['250', '281', '264'][i - 1],
    },
];

Json demoLots(String search) => {
  'items': [
    for (final (id, code) in [
      ('demo-lot-a', 'MJT-A'),
      ('demo-lot-b', 'MJT-B'),
      ('demo-lot-c', 'MJT-C'),
    ])
      if (search.isEmpty || code.toLowerCase().contains(search.toLowerCase()))
        {
          'id': id,
          'displayCode': code,
          'supplierName': 'Pemasok Contoh',
          'receivedAt': _daysAgo(6).toUtc().toIso8601String(),
        },
  ],
};

Json demoBatchTrace(String batchId) {
  final row = demoBatchRows.firstWhere(
    (b) => b['id'] == batchId,
    orElse: () => demoBatchRows.first,
  );
  final mixed = batchId == 'demo-batch-2';
  return {
    'batchId': row['id'],
    'code': row['code'],
    'status': 'approved',
    'physicalWeightKg': row['physical_weight_kg'],
    'grades': [
      {'code': 'AP', 'weightKg': row['physical_weight_kg']},
    ],
    'juice': [
      {
        'originLotId': 'demo-lot-a',
        'lotCode': 'MJT-A',
        'quantityMl': mixed ? '90000' : '125000',
      },
      if (mixed)
        {
          'originLotId': 'demo-lot-b',
          'lotCode': 'MJT-B',
          'quantityMl': '35000',
        },
    ],
  };
}

Json demoGradeBatches(String grade) => {
  'items': [
    {
      'lotId': 'demo-lot-a',
      'code': 'MJT-A',
      'batches': [
        for (final row in demoBatchRows)
          {
            'id': row['id'],
            'code': row['code'],
            'occurredAt': row['occurred_at'],
            'finalSugarKg': row['physical_weight_kg'],
            'grades': [
              {'code': grade, 'weightKg': row['physical_weight_kg']},
            ],
          },
      ],
    },
  ],
};

const _demoSuggestions = {
  'analysis': [
    {'preset': 'what_changed', 'label': 'Apa yang berubah?'},
    {
      'preset': 'biggest_grade_change',
      'label': 'Grade mana yang memberi perubahan terbesar?',
    },
  ],
  'nota': [
    {
      'preset': 'held_reasons',
      'label': 'Nota mana yang perlu ditindaklanjuti?',
    },
    {'preset': 'why_held', 'label': 'Kenapa nota ini tertahan?'},
  ],
  'trace': [
    {
      'preset': 'biggest_contributor',
      'label': 'Kloter mana yang paling banyak menyumbang nira?',
    },
    {'preset': 'explain_units', 'label': 'Apa beda liter nira dan kg gula?'},
  ],
  'report': [
    {'preset': 'meeting_summary', 'label': 'Ringkas untuk rapat'},
  ],
};

/// Periods of a compare action, as the server builds them: the context's compare period, or the
/// same length right before the selected period.
Json _demoCompare(Json? context) {
  final period = context?['period'] as Json?;
  if (period == null) return <String, dynamic>{};
  final from = DateTime.parse(period['from'] as String),
      before = DateTime.parse(period['before'] as String);
  return {
    'first':
        context?['compare'] ??
        {
          'from': from
              .subtract(before.difference(from))
              .toUtc()
              .toIso8601String(),
          'before': from.toUtc().toIso8601String(),
        },
    'second': period,
  };
}

/// Offline stand-in for the server assistant: same envelope, fixed synthetic answers.
const _targetLabels = {
  'rendemen': 'Rendemen',
  'top_grade_share': 'Porsi grade teratas',
  'margin_per_kg_sugar': 'Margin per kg gula',
  'wait_hours': 'Jeda datang ke giling',
};

/// Target status the server would return, for targets edited offline.
List<Json> demoTargetStatus(Json report, List<Json> targets) {
  final kpis = (report['kpis'] as Json)['current'] as Json;
  String show(String metric, num value) => switch (metric) {
    'margin_per_kg_sugar' => 'Rp${value.round()}',
    'wait_hours' => '${value.toStringAsFixed(1).replaceAll('.', ',')} jam',
    _ => '${value.toStringAsFixed(1).replaceAll('.', ',')}%',
  };
  Json status(Json target) {
    final metric = target['metric'] as String;
    final goal = target['value'] as num;
    final current =
        switch (metric) {
              'rendemen' => kpis['rendemen'],
              'top_grade_share' => kpis['topGradeShare'],
              'margin_per_kg_sugar' => kpis['marginPerKgSugar'],
              _ => kpis['waitHours'],
            }
            as num?;
    return {
      'metric': metric,
      'value': goal,
      'label': _targetLabels[metric],
      'current': current,
      'met': current == null
          ? null
          : metric == 'wait_hours'
          ? current <= goal
          : current >= goal,
      'text': current == null ? null : show(metric, current),
      'targetText': show(metric, goal),
    };
  }

  return [for (final target in targets) status(target)];
}

Json demoAssistant(Json body, [Json? insightAnswers]) {
  final page = body['page'] as String;
  if (page == 'insight') {
    return _demoInsightAnswer(body, insightAnswers ?? const {});
  }
  final question = (body['question'] as String? ?? '').toLowerCase();
  final selection = (body['context'] as Json?)?['selection'] as Json? ?? {};
  final preset =
      body['preset'] as String? ??
      switch (page) {
        'analysis' when question.contains('grade') => 'biggest_grade_change',
        'analysis'
            when RegExp(r'berubah|naik|turun|banding').hasMatch(question) =>
          'what_changed',
        'nota' when RegExp(r'kenapa|mengapa').hasMatch(question) => 'why_held',
        'nota' => 'held_reasons',
        'trace' when RegExp(r'liter|kg|beda').hasMatch(question) =>
          'explain_units',
        'trace' => 'biggest_contributor',
        'report' when RegExp(r'ringkas|rapat').hasMatch(question) =>
          'meeting_summary',
        _ => null,
      };
  Json reply(
    String answer, [
    List<Json> actions = const [],
    String status = 'ok',
  ]) => {
    'status': status,
    'answer': answer,
    'actions': actions,
    'suggestions': _demoSuggestions[page],
    'sources': [
      {'snapshotId': 'demo-snapshot-1'},
    ],
    'limitations': [
      if (page == 'analysis')
        'Selisih dihitung dari angka resmi dan tidak menjelaskan penyebab proses.',
    ],
    'routed': body['preset'] != null ? 'preset' : 'rules',
    'applied': body['context'],
  };
  return switch (preset) {
    'what_changed' || 'biggest_grade_change' => reply(
      'Gula final 1.248 kg dibanding 1.120 kg pada periode pembanding: +128 kg (+11,4%).\n'
      'Perubahan terbesar dari grade AP: +150 kg (dari 600 kg ke 750 kg).'
      '${preset == 'biggest_grade_change' ? '\nGrade BP: -22 kg.' : ''}',
      [
        {
          'type': 'compare_periods',
          'args': _demoCompare(body['context'] as Json?),
          'label': 'Tampilkan perbandingan',
        },
        {
          'type': 'filter_grade',
          'args': {'grade': 'AP'},
          'label': 'Sorot grade AP',
        },
        {
          'type': 'show_source',
          'args': <String, dynamic>{},
          'label': 'Lihat sumber',
        },
      ],
    ),
    'held_reasons' => reply(
      '3 nota belum disahkan pada periode ini.\n'
      'HASIL baris perlu diperiksa: 1 nota.\nTemplate nota belum dikenali: 1 nota.',
      [
        {
          'type': 'filter_status',
          'args': {'status': 'HELD'},
          'label': 'Tampilkan nota tertahan',
        },
        {
          'type': 'filter_reason',
          'args': {'issueCode': 'OUTPUT_ROW_VERIFICATION_REQUIRED'},
          'label': 'Saring: HASIL baris perlu diperiksa',
        },
      ],
    ),
    'why_held' when selection['documentId'] == null => reply(
      'Buka satu nota dulu, lalu tanyakan alasannya.',
      const [],
      'clarify',
    ),
    'why_held' => reply(
      'Status OCR: perlu tinjauan manual. Konfirmasi operator: belum diminta. Pengesahan: perlu tinjauan manual.\n'
      'HASIL baris perlu diperiksa (baris 2): HASIL baris 2 belum terbaca.',
      [
        {
          'type': 'show_source',
          'args': <String, dynamic>{},
          'label': 'Lihat bukti',
        },
      ],
    ),
    'biggest_contributor' when selection['batchId'] == null => reply(
      'Pilih batch atau kloter dulu. Peringkat kontribusi memakai liter nira yang tercatat.',
      const [],
      'clarify',
    ),
    'biggest_contributor' => reply(
      'Nira batch ini berasal dari 2 kloter, total 125 L yang tercatat.\n'
      'Kontribusi terbesar: kloter MJT-A, 90 L (72,0% dari nira batch).\n'
      'Peringkat memakai liter nira yang dikonsumsi, bukan kg gula hasil batch.',
      [
        {
          'type': 'highlight_lot',
          'args': {'lotId': 'demo-lot-a'},
          'label': 'Sorot kloter MJT-A',
        },
        {
          'type': 'open_stage',
          'args': {'stage': 'contribution'},
          'label': 'Buka kontribusi nira',
        },
      ],
    ),
    'explain_units' => reply(
      'Kontribusi nira dihitung dalam liter (L) dari debit nira yang dipakai batch.\n'
      'Hasil batch dihitung dalam kilogram (kg) gula dari HASIL timbang pada nota.\n'
      'Saat satu batch mencampur nira beberapa kloter, liter per kloter menunjukkan asal bahan, bukan bagian kg gulanya.',
    ),
    'meeting_summary' => reply(
      'Ringkasan periode ini:\n• 6 kloter dan 14 batch tercatat.\n• Gula final 1.248 kg dari tebu 18.420 kg.\n'
      '• Grade terbanyak AP: 750 kg.\n• Nilai produksi Rp23.466.000, margin sementara Rp3.666.000.',
    ),
    _ => reply(
      'Pertanyaan ini belum bisa saya jawab dari data halaman ini. Pilih salah satu pertanyaan di bawah.',
      const [],
      'fallback',
    ),
  };
}

const _insightPresets = {
  'briefing': ('BRIEFING', 'Ringkas kondisi pabrik'),
  'top_finding': ('TOP_FINDING', 'Apa yang paling perlu diperhatikan?'),
  'why_change': ('WHY_CHANGE', 'Kenapa rendemen berubah?'),
  'best_supplier': (
    'RENDEMEN__SUPPLIER',
    'Pemasok mana yang rendemennya paling tinggi?',
  ),
  'brix_effect': ('RENDEMEN__BRIX', 'Apakah brix tebu memengaruhi rendemen?'),
  'wait_effect': (
    'RENDEMEN__WAIT',
    'Apakah tebu yang menunggu lama merugikan?',
  ),
  'chef_grade': (
    'TOP_GRADE__CHEF',
    'Chef mana yang paling banyak menghasilkan grade teratas?',
  ),
};

/// Offline answers were computed by the server code for every intent; free text uses the presets.
Json _demoInsightAnswer(Json body, Json answers) {
  final preset = body['preset'] as String?;
  final intent = preset == null ? null : _insightPresets[preset]?.$1;
  final suggestions = [
    for (final MapEntry(:key, :value) in _insightPresets.entries)
      {'preset': key, 'label': value.$2},
  ];
  final answer = intent == null ? null : answers[intent] as Json?;
  if (answer == null) {
    return {
      'status': 'unsupported',
      'answer':
          'Di mode presentasi, pilih salah satu pertanyaan siap tekan. Pertanyaan bebas dijawab setelah masuk ke akun pabrik.',
      'actions': const [],
      'suggestions': suggestions,
      'sources': const [],
      'limitations': const [],
      'data_status': 'complete',
    };
  }
  return {
    'status': 'ok',
    'intent': intent,
    'answer': (answer['lines'] as List).join('\n'),
    if (answer['chart'] != null) 'chart': answer['chart'],
    'actions': answer['actions'],
    'suggestions': suggestions,
    'sources': const [],
    'limitations': answer['limits'],
    'data_status': 'complete',
  };
}
