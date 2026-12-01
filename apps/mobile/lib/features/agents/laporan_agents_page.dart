import 'dart:async';

import 'package:flutter/material.dart';

import '../../sobatnira_ui.dart';
import '../laporan/connected_reports.dart';
import '../laporan/save_report_file.dart';
import '../pekerjaan/review_api.dart';
import 'agents_backend.dart';
import 'agents_widgets.dart';

/// Laporan in the Agents tab: preview the official numbers, prepare a meeting summary and
/// request the official PDF/XLSX through the existing idempotent export.
class LaporanAgentsPage extends StatefulWidget {
  const LaporanAgentsPage({
    required this.backend,
    required this.onNavigate,
    this.initialPeriod,
    super.key,
  });

  final AgentsBackend backend;
  final ValueChanged<NiraTab> onNavigate;
  final AgentPeriod? initialPeriod;

  @override
  State<LaporanAgentsPage> createState() => _LaporanAgentsPageState();
}

class _LaporanAgentsPageState extends State<LaporanAgentsPage> {
  late AgentPeriod _period = widget.initialPeriod ?? AgentPeriod.lastDays(7);
  late Future<Json> _preview = _fetch();
  Json? _summary;
  bool _summarizing = false;
  Object? _summaryError;

  // Export: the request id stays the same while retrying one request (idempotent on the server).
  String? _requestId;
  Json? _job;
  String? _exportError;
  bool _requesting = false;
  Timer? _poll;
  DateTime? _pollUntil;

  Future<Json> _fetch() => widget.backend.capability('get_report_snapshot', {
    ..._period.json,
    'synthetic': widget.backend.synthetic,
  });

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  void _changePeriod(AgentPeriod period) {
    _poll?.cancel();
    setState(() {
      _period = period;
      _preview = _fetch();
      _summary = _summaryError = _job = _requestId = _exportError = null;
    });
  }

  Future<void> _summarize() async {
    final period = _period;
    setState(() {
      _summarizing = true;
      _summaryError = null;
    });
    try {
      final reply = await widget.backend.ask({
        'page': 'report',
        'preset': 'meeting_summary',
        'context': {
          'period': period.json,
          'synthetic': widget.backend.synthetic,
        },
        'request_id': ReviewApi.requestUuid(),
      });
      if (mounted && period == _period) setState(() => _summary = reply);
    } catch (error) {
      if (mounted && period == _period) setState(() => _summaryError = error);
    } finally {
      if (mounted) setState(() => _summarizing = false);
    }
  }

  Future<void> _export() async {
    if (_requesting) return;
    final period = _period;
    _requestId ??= ReviewApi.requestUuid();
    setState(() {
      _requesting = true;
      _exportError = null;
    });
    try {
      final job = await widget.backend.requestExport(
        period.from,
        period.before,
        _requestId!,
      );
      if (!mounted || period != _period) return;
      setState(() => _job = job);
      _pollUntil = DateTime.now().add(const Duration(minutes: 2));
      _schedule();
    } on ReviewApiError catch (error) {
      if (mounted) {
        setState(
          () => _exportError = error.status == 503
              ? 'Ekspor laporan belum diaktifkan di server pabrik ini.'
              : error.message,
        );
      }
    } catch (_) {
      if (mounted) {
        setState(
          () => _exportError =
              'Permintaan laporan belum terkirim. Coba lagi; permintaan yang sama tidak akan dibuat dua kali.',
        );
      }
    } finally {
      if (mounted) setState(() => _requesting = false);
    }
  }

  void _schedule() {
    _poll?.cancel();
    final status = _job?['status'];
    if (status != 'QUEUED' && status != 'PROCESSING') return;
    if (!DateTime.now().isBefore(_pollUntil!)) {
      setState(
        () => _exportError =
            'Laporan masih diproses. Buka halaman ini lagi beberapa saat kemudian.',
      );
      return;
    }
    _poll = Timer(
      Duration(milliseconds: widget.backend.demo ? 900 : 3000),
      () async {
        try {
          final job = await widget.backend.exportStatus(_job!['id'] as String);
          if (!mounted) return;
          setState(() => _job = job);
          if (job['status'] == 'FAILED') {
            _requestId = null; // a new attempt is a new request
          }
          _schedule();
        } catch (_) {
          if (mounted) _schedule();
        }
      },
    );
  }

  Future<void> _download(ReportFileFormat format) async {
    final messenger = ScaffoldMessenger.of(context);
    try {
      final bytes = await widget.backend.exportFile(
        _job!['id'] as String,
        format,
      );
      final saved = await saveReportFile(
        bytes,
        'laporan-produksi-${_period.from.toIso8601String().substring(0, 10)}.${format.name}',
        format.mimeType,
      );
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            saved
                ? 'File ${format.name.toUpperCase()} tersimpan.'
                : 'Penyimpanan dibatalkan.',
          ),
        ),
      );
    } catch (error) {
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            error is UnsupportedError
                ? '${error.message}'
                : 'File belum dapat diunduh. Coba lagi.',
          ),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final inset = niraPageInset(context);
    return AgentPageFrame(
      title: 'Laporan',
      mascot: AgentMascot.report,
      onNavigate: widget.onNavigate,
      body: ListView(
        padding: EdgeInsets.fromLTRB(inset, NiraSpace.sm, inset, NiraSpace.xl),
        children: [
          AgentPeriodBar(value: _period, onChanged: _changePeriod),
          const SizedBox(height: NiraSpace.md),
          FutureBuilder<Json>(
            future: _preview,
            builder: (context, snapshot) {
              if (snapshot.hasError) {
                return AgentState.fromError(
                  snapshot.error!,
                  () => setState(() {
                    _preview = _fetch();
                  }),
                );
              }
              final reply = snapshot.data;
              if (reply == null) {
                return const AgentState.loading(label: 'Menyiapkan pratinjau…');
              }
              return _previewCard(reply);
            },
          ),
          const SizedBox(height: NiraSpace.lg),
          _summaryCard(),
          const SizedBox(height: NiraSpace.lg),
          FutureBuilder<Json>(
            future: _preview,
            builder: (context, snapshot) =>
                _exportCard(empty: snapshot.data?['data_status'] == 'no_data'),
          ),
        ],
      ),
    );
  }

  Widget _previewCard(Json reply) {
    if (reply['data_status'] == 'no_data') {
      return const AgentState.empty(
        'Belum ada produksi resmi pada periode ini. Pilih periode lain sebelum membuat laporan.',
      );
    }
    final result = reply['result'] as Json;
    final totals = result['totals'] as Json? ?? const {};
    final grades = (result['grades'] as List? ?? const []).cast<Json>();
    final figures = [
      ('Gula final', '${reportNumber(totals['finalSugarKg'])} kg'),
      ('Tebu diterima', '${reportNumber(totals['caneNetKg'])} kg'),
      (
        'Kloter dan batch',
        '${totals['lotCount']} kloter, ${totals['batchCount']} batch',
      ),
      ('Nilai produksi', reportMoney(totals['productionValueRupiah'])),
      ('Margin sementara', reportMoney(totals['productionMarginRupiah'])),
    ];
    return NiraOutline(
      Padding(
        padding: const EdgeInsets.all(NiraSpace.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              widget.backend.factoryName,
              style: niraText(NiraType.section, weight: FontWeight.w700),
            ),
            Text(
              _period.dates,
              style: niraText(NiraType.caption, color: niraLeaf),
            ),
            const SizedBox(height: NiraSpace.md),
            for (final (label, value) in figures)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 3),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        label,
                        style: niraText(NiraType.body, color: niraLeaf),
                      ),
                    ),
                    Text(
                      value,
                      style: niraText(NiraType.body, weight: FontWeight.w700),
                    ),
                  ],
                ),
              ),
            if (grades.isNotEmpty) ...[
              const SizedBox(height: NiraSpace.sm),
              Text(
                grades
                    .map(
                      (g) =>
                          'Grade ${g['code']} ${reportNumber(g['weightKg'])} kg',
                    )
                    .join(', '),
                style: niraText(NiraType.caption, color: niraLeaf),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _summaryCard() {
    final summary = _summary;
    return Container(
      padding: const EdgeInsets.all(NiraSpace.lg),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(niraRadius * 1.5),
        border: Border.all(color: niraGreen, width: 1.2),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Ringkasan untuk rapat',
            style: niraText(NiraType.section, weight: FontWeight.w700),
          ),
          const SizedBox(height: NiraSpace.xs),
          Text(
            'Disusun otomatis dari pratinjau di atas. Angka resmi tetap mengikuti laporan yang diekspor.',
            style: niraText(NiraType.caption, color: niraLeaf),
          ),
          const SizedBox(height: NiraSpace.md),
          AnimatedSize(
            duration: agentMotion(context, 260),
            curve: Curves.easeOutCubic,
            alignment: Alignment.topCenter,
            child: summary == null
                ? (_summaryError == null
                      ? const SizedBox(width: double.infinity)
                      : const AgentNotice([
                          'Ringkasan belum bisa disusun. Pratinjau dan ekspor tetap tersedia.',
                        ]))
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Semantics(
                        liveRegion: true,
                        child: SelectableText(
                          summary['answer'] as String? ?? '',
                          style: niraText(NiraType.body, height: 1.5),
                        ),
                      ),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: TextButton.icon(
                          onPressed: () => showAgentSources(
                            context,
                            title: 'Sumber ringkasan',
                            sources: summary['sources'] as List? ?? const [],
                            limitations:
                                summary['limitations'] as List? ?? const [],
                          ),
                          icon: const Icon(Icons.fact_check_outlined, size: 18),
                          label: const Text('Lihat sumber ringkasan'),
                        ),
                      ),
                    ],
                  ),
          ),
          FilledButton.tonalIcon(
            onPressed: _summarizing ? null : _summarize,
            icon: _summarizing
                ? const SizedBox.square(
                    dimension: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.notes_rounded),
            label: Text(
              summary == null ? 'Ringkas untuk rapat' : 'Susun ulang ringkasan',
            ),
          ),
        ],
      ),
    );
  }

  /// [empty]: the preview proved the period has no official production, so an export would be blank.
  Widget _exportCard({required bool empty}) {
    final status = _job?['status'] as String?;
    final busy = _requesting || status == 'QUEUED' || status == 'PROCESSING';
    final (icon, text) = switch (status) {
      'QUEUED' => (Icons.schedule_rounded, 'Laporan dijadwalkan'),
      'PROCESSING' => (Icons.autorenew_rounded, 'Laporan sedang dibuat'),
      'READY' => (Icons.check_circle_rounded, 'Laporan siap diunduh'),
      'FAILED' => (Icons.error_outline_rounded, 'Pembuatan laporan gagal'),
      _ => (Icons.description_outlined, 'Laporan resmi PDF dan XLSX'),
    };
    return Container(
      padding: const EdgeInsets.all(NiraSpace.lg),
      decoration: BoxDecoration(
        color: niraGreen,
        borderRadius: BorderRadius.circular(niraRadius),
        boxShadow: const [niraShadow],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AnimatedSwitcher(
            duration: agentMotion(context, 260),
            child: Row(
              key: ValueKey(status),
              children: [
                Icon(icon, color: niraYellow),
                const SizedBox(width: NiraSpace.sm),
                Expanded(
                  child: Text(
                    text,
                    style: niraText(
                      NiraType.section,
                      color: Colors.white,
                      weight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: NiraSpace.xs),
          Text(
            'Cakupan: ${widget.backend.factoryName}, ${_period.dates}. Laporan memakai snapshot data saat diminta.',
            style: niraText(NiraType.caption, color: Colors.white),
          ),
          if (_exportError case final error?) ...[
            const SizedBox(height: NiraSpace.sm),
            Text(error, style: niraText(NiraType.caption, color: niraYellow)),
          ],
          const SizedBox(height: NiraSpace.md),
          AnimatedSize(
            duration: agentMotion(context, 240),
            child: status == 'READY'
                ? Row(
                    children: [
                      for (final format in ReportFileFormat.values)
                        Expanded(
                          child: Padding(
                            padding: EdgeInsets.only(
                              right: format == ReportFileFormat.pdf
                                  ? NiraSpace.sm
                                  : 0,
                            ),
                            child: FilledButton(
                              style: FilledButton.styleFrom(
                                backgroundColor: Colors.white,
                                foregroundColor: niraGreen,
                              ),
                              onPressed: () => _download(format),
                              child: Text('Unduh ${format.name.toUpperCase()}'),
                            ),
                          ),
                        ),
                    ],
                  )
                : FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: Colors.white,
                      foregroundColor: niraGreen,
                    ),
                    onPressed: busy || empty ? null : _export,
                    child: Text(
                      busy
                          ? 'Sedang diproses…'
                          : empty
                          ? 'Belum ada produksi untuk dilaporkan'
                          : status == 'FAILED'
                          ? 'Buat ulang laporan'
                          : 'Buat Laporan',
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}
