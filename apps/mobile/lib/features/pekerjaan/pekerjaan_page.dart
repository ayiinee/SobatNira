import 'dart:async';

import 'package:flutter/material.dart';

import '../../widgets/nira_loading.dart';

import '../../sobatnira_ui.dart';
import '../kloter/demo_production.dart';
import '../kloter/kloter_date_filter.dart';
import '../kloter/kloter_review_notes.dart';
import '../../widgets/settings_page_ui.dart';

import 'review_api.dart';
import 'review_detail_page.dart';

class PekerjaanPage extends StatefulWidget {
  const PekerjaanPage({
    this.api,
    this.factoryId,
    this.onNavigate,
    this.unresolvedNotes,
    this.onOpenTask,
    required this.active,
    super.key,
  });
  final ValueChanged<NiraTab>? onNavigate;
  final ReviewApi? api;
  final String? factoryId;
  final bool active;
  final KloterReviewNotes? unresolvedNotes;
  final Future<void> Function(String taskId)? onOpenTask;

  @override
  State<PekerjaanPage> createState() => _PekerjaanPageState();
}

class _PekerjaanPageState extends State<PekerjaanPage>
    with WidgetsBindingObserver {
  final _pageHeight = NiraPageHeight();
  final _email = TextEditingController();
  final _password = TextEditingController();
  ReviewApi? _session;
  Future<List<Json>>? _tasks;
  late String _status = widget.unresolvedNotes == null
      ? 'PENDING_VALIDATION'
      : 'ALL';
  String? _documentType;
  KloterDateFilter? _received;
  int _page = 1;
  bool _signingIn = false;
  String? _error;
  Timer? _notifications;
  int _unread = 0;

  ReviewApi? get _api => widget.api ?? _session;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load(refreshUnresolved: true);
    _scheduleNotifications();
  }

  @override
  void didUpdateWidget(PekerjaanPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active != widget.active) _scheduleNotifications();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _scheduleNotifications();
  }

  void _scheduleNotifications() {
    _notifications?.cancel();
    final state = WidgetsBinding.instance.lifecycleState;
    if (widget.unresolvedNotes != null ||
        !widget.active ||
        _api == null ||
        (state != null && state != AppLifecycleState.resumed)) {
      return;
    }
    unawaited(_loadNotifications());
    _notifications = Timer.periodic(
      const Duration(seconds: 30),
      (_) => _loadNotifications(),
    );
  }

  Future<void> _loadNotifications() async {
    final api = _api;
    if (api == null) return;
    try {
      final count = await api.unreadNotifications(factoryId: widget.factoryId);
      if (mounted && identical(_api, api) && _unread != count) {
        setState(() => _unread = count);
      }
    } catch (_) {
      // The review queue is independent of the notification request.
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _notifications?.cancel();
    _email.dispose();
    _password.dispose();
    _session?.close();
    super.dispose();
  }

  void _load({bool refreshUnresolved = false}) {
    final range = _received?.range;
    final end = range?.end;
    final reviews = widget.unresolvedNotes;
    final request = reviews != null
        ? _unresolvedPage(
            reviews,
            status: _status,
            documentType: _documentType,
            received: _received,
            page: _page,
            refresh: refreshUnresolved,
          )
        : _api?.list(
            _status,
            _page,
            factoryId: widget.factoryId,
            documentType: _documentType,
            receivedFrom: range?.start,
            receivedBefore: end == null
                ? null
                : DateTime(end.year, end.month, end.day + 1),
          );
    // The request can finish before the next frame subscribes to it.
    request?.ignore();
    _tasks = request;
  }

  Future<List<Json>> _unresolvedPage(
    KloterReviewNotes reviews, {
    required String status,
    required String? documentType,
    required KloterDateFilter? received,
    required int page,
    required bool refresh,
  }) async {
    // Shared review state also rebuilds Beranda and Kloter. Defer its
    // notifications until the current route has finished building.
    await Future<void>.value();
    if (refresh ||
        !reviews.initialized ||
        reviews.loading ||
        reviews.error != null) {
      await reviews.refresh();
    }
    if (reviews.error case final failure?) throw failure;
    return reviews.unresolved
        .where((note) {
          return (status == 'ALL' || note.status == status) &&
              (documentType == null || note.type == documentType) &&
              (received == null ||
                  (note.received != null && received.contains(note.received!)));
        })
        .skip((page - 1) * 20)
        .take(20)
        .map((note) => note.task)
        .toList();
  }

  Future<void> _pickReceived() async {
    final result = await showKloterDateFilter(
      context,
      _received,
      today: DateTime.now(),
    );
    if (!mounted || result == null) return;
    setState(() {
      _received = result.selection;
      _page = 1;
      _load();
    });
  }

  String? _receivedLabel(Object? value) {
    final date = value is String ? DateTime.tryParse(value)?.toLocal() : null;
    if (date == null) return null;
    final hour = date.hour.toString().padLeft(2, '0');
    final minute = date.minute.toString().padLeft(2, '0');
    return 'Diterima ${formatDate(date)} · $hour:$minute';
  }

  Future<void> _signIn() async {
    if (_email.text.trim().isEmpty || _password.text.isEmpty) {
      setState(() => _error = 'Isi email dan kata sandi.');
      return;
    }
    setState(() {
      _signingIn = true;
      _error = null;
    });
    try {
      final session = await ReviewApi.signIn(
        _email.text.trim(),
        _password.text,
      );
      if (!mounted) {
        session.close();
        return;
      }
      _password.clear();
      setState(() {
        _session = session;
        _load();
      });
      _scheduleNotifications();
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Gagal masuk. Periksa akun dan koneksi.');
      }
    } finally {
      if (mounted) setState(() => _signingIn = false);
    }
  }

  void _signOut() {
    _notifications?.cancel();
    _session?.close();
    setState(() {
      _session = null;
      _tasks = null;
      _page = 1;
      _unread = 0;
    });
  }

  Future<void> _open(Json task) async {
    if (widget.onOpenTask case final open?) {
      await open(task['id'] as String);
    } else {
      await Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => ReviewDetailPage(
            api: _api!,
            taskId: task['id'] as String,
            onNavigate: widget.onNavigate,
          ),
        ),
      );
    }
    if (mounted) {
      setState(_load);
      if (widget.unresolvedNotes == null) unawaited(_loadNotifications());
    }
  }

  @override
  Widget build(BuildContext context) => ListView(
    padding: EdgeInsets.fromLTRB(
      niraPageInset(context),
      NiraSpace.sm,
      niraPageInset(context),
      NiraSpace.lg,
    ),
    children: [
      if (_session != null)
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(onPressed: _signOut, child: const Text('Keluar')),
        ),
      if (_api == null)
        ..._login()
      else ...[
        if (_unread > 0)
          Card(
            margin: const EdgeInsets.only(bottom: NiraSpace.md),
            color: niraGreen.withValues(alpha: .075),
            elevation: 0,
            child: ListTile(
              leading: const Icon(
                Icons.notifications_outlined,
                color: niraGreen,
              ),
              trailing: const Icon(Icons.chevron_right, color: niraLeaf),
              title: Text('$_unread laporan baru'),
              onTap: () => setState(() {
                _status = 'PENDING_VALIDATION';
                _documentType = null;
                _received = null;
                _page = 1;
                _load();
              }),
            ),
          ),
        SettingsPanel(child: _filters()),
        const SizedBox(height: NiraSpace.xl),
        NiraPagedFutureBuilder<List<Json>>(
          future: _tasks,
          page: _page,
          dataset: (_api, widget.factoryId, _status, _documentType, _received),
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const NiraLoading(label: 'Memuat pekerjaan…');
            }
            if (snapshot.hasError) {
              final error = snapshot.error;
              return _queueMessage(
                icon: Icons.error_outline,
                message: error is ReviewApiError
                    ? error.message
                    : 'Gagal memuat antrean.',
                action: TextButton(
                  onPressed:
                      error is ReviewApiError &&
                          error.status == 401 &&
                          _session != null
                      ? _signOut
                      : () => setState(_load),
                  child: const Text('Coba lagi'),
                ),
              );
            }
            final tasks = snapshot.data ?? [];
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                NiraPageBody(
                  height: _pageHeight,
                  firstPage: _page == 1,
                  child: tasks.isEmpty
                      ? _queueMessage(
                          icon: Icons.inbox_outlined,
                          message: _status == 'ALL'
                              ? 'Belum ada nota yang perlu diperbaiki.'
                              : 'Belum ada nota yang sesuai pada status '
                                    '“${reviewTaskStatus(_status)}”.',
                          action: _documentType == null && _received == null
                              ? null
                              : TextButton(
                                  onPressed: () => setState(() {
                                    _documentType = null;
                                    _received = null;
                                    _page = 1;
                                    _load();
                                  }),
                                  child: const Text(
                                    'Hapus filter jenis dan tanggal',
                                  ),
                                ),
                        )
                      : SettingsGroup(
                          title: 'Antrean nota',
                          rows: [for (final task in tasks) _taskRow(task)],
                        ),
                ),
                if (_page > 1 || tasks.length == 20) ...[
                  const SizedBox(height: NiraSpace.md),
                  NiraPagination(
                    page: _page,
                    onPrevious: _page > 1
                        ? () => setState(() {
                            _page--;
                            _load();
                          })
                        : null,
                    onNext: tasks.length == 20
                        ? () => setState(() {
                            _page++;
                            _load();
                          })
                        : null,
                  ),
                ],
              ],
            );
          },
        ),
      ],
    ],
  );

  Widget _filters() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    spacing: NiraSpace.md,
    children: [
      DropdownButtonFormField<String>(
        key: ValueKey(_status),
        initialValue: _status,
        isExpanded: true,
        decoration: settingsInputDecoration('Status nota'),
        items: [
          if (widget.unresolvedNotes != null)
            const DropdownMenuItem(value: 'ALL', child: Text('Semua status')),
          const DropdownMenuItem(
            value: 'PENDING_VALIDATION',
            child: Text('Menunggu validasi'),
          ),
          if (widget.unresolvedNotes == null)
            const DropdownMenuItem(
              value: 'VALIDATED',
              child: Text('Tervalidasi'),
            ),
          const DropdownMenuItem(
            value: 'RETURNED_FOR_CORRECTION',
            child: Text('Dikembalikan'),
          ),
          const DropdownMenuItem(
            value: 'MANUAL_REVIEW_REQUIRED',
            child: Text('Perlu tinjauan manual'),
          ),
        ],
        onChanged: (value) => setState(() {
          _status = value!;
          _page = 1;
          _load();
        }),
      ),
      ExpansionTile(
        key: const PageStorageKey('pekerjaan-filter-nota'),
        internalAddSemanticForOnTap: true,
        tilePadding: EdgeInsets.zero,
        childrenPadding: const EdgeInsets.only(
          top: NiraSpace.sm,
          bottom: NiraSpace.xs,
        ),
        shape: const Border(),
        collapsedShape: const Border(),
        clipBehavior: Clip.hardEdge,
        expansionAnimationStyle: MediaQuery.disableAnimationsOf(context)
            ? AnimationStyle.noAnimation
            : const AnimationStyle(
                duration: Duration(milliseconds: 200),
                reverseDuration: Duration(milliseconds: 180),
                curve: Curves.easeInOutCubic,
                reverseCurve: Curves.easeInOutCubic,
              ),
        title: Text(
          _documentType == null && _received == null
              ? 'Filter nota'
              : 'Filter nota aktif',
          style: niraText(NiraType.body, color: niraGreen),
        ),
        expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DropdownButtonFormField<String>(
            initialValue: _documentType,
            key: ValueKey(_documentType),
            isExpanded: true,
            decoration: settingsInputDecoration('Jenis nota'),
            items: const [
              DropdownMenuItem(value: null, child: Text('Semua jenis nota')),
              DropdownMenuItem(
                value: 'TRUCK_ARRIVAL_NOTE',
                child: Text('Nota Kedatangan Truk'),
              ),
              DropdownMenuItem(
                value: 'PRODUCTION_NOTE',
                child: Text('Nota Produksi'),
              ),
              DropdownMenuItem(value: 'UNKNOWN', child: Text('Belum dikenali')),
            ],
            onChanged: (value) => setState(() {
              _documentType = value;
              _page = 1;
              _load();
            }),
          ),
          const SizedBox(height: NiraSpace.sm),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(
              minimumSize: const Size(0, 48),
              padding: const EdgeInsets.symmetric(horizontal: NiraSpace.md),
              backgroundColor: Colors.white,
              side: const BorderSide(color: niraLine),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(niraRadius),
              ),
            ),
            onPressed: _pickReceived,
            icon: const Icon(Icons.calendar_today_outlined, size: 18),
            label: Text(switch (_received?.range) {
              final range? =>
                '${formatDate(range.start)} – ${formatDate(range.end)}',
              null => 'Filter tanggal penerimaan',
            }, textAlign: TextAlign.center),
          ),
        ],
      ),
    ],
  );

  Widget _taskRow(Json task) => SettingsRecordTile(
    title: documentType(task['document_type']),
    detail: [
      '${task['sender_name']} · Revisi ${task['version']} · ${task['issue_count']} temuan',
      ?_receivedLabel(task['received_at']),
    ].join('\n'),
    status: switch (task['status']) {
      final String status => SettingsStatus(
        reviewTaskStatus(status),
        active: status == 'VALIDATED',
      ),
      _ => null,
    },
    onTap: () => _open(task),
  );

  Widget _queueMessage({
    required IconData icon,
    required String message,
    Widget? action,
  }) => Semantics(
    liveRegion: true,
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: NiraSpace.xl),
      child: Column(
        spacing: NiraSpace.sm,
        children: [
          Icon(icon, color: niraLeaf),
          Text(message, textAlign: TextAlign.center),
          ?action,
        ],
      ),
    ),
  );

  List<Widget> _login() {
    if (supabaseProject.isEmpty || supabasePublicKey.isEmpty) {
      return [
        const Text('Akses Pekerjaan belum dikonfigurasi untuk build ini.'),
      ];
    }
    return [
      TextField(
        controller: _email,
        keyboardType: TextInputType.emailAddress,
        decoration: const InputDecoration(labelText: 'Email'),
      ),
      const SizedBox(height: NiraSpace.md),
      TextField(
        controller: _password,
        obscureText: true,
        decoration: const InputDecoration(labelText: 'Kata sandi'),
        onSubmitted: (_) {
          if (!_signingIn) _signIn();
        },
      ),
      if (_error != null) Text(_error!),
      const SizedBox(height: 12),
      FilledButton(
        onPressed: _signingIn ? null : _signIn,
        child: Text(_signingIn ? 'Memproses…' : 'Masuk'),
      ),
    ];
  }
}
