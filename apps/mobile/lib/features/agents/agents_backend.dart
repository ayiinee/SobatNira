import 'dart:convert';

import 'package:flutter/services.dart';

import '../pekerjaan/review_api.dart';
import 'agents_demo.dart';
import 'agents_widgets.dart';

/// Everything the owner Agents pages read. Connected mode calls NestJS, which re-checks the
/// owner role and factory scope on every request; demo mode serves synthetic fixtures with
/// the same shapes so the same widgets run offline.
abstract class AgentsBackend {
  String get factoryName;
  String get ownerName;
  bool get demo;

  /// Whether reports read the factory's synthetic data; reads and questions must match exports.
  bool get synthetic;
  Future<Json> capability(String operation, Json arguments);
  Future<Json> ask(Json body);
  Future<Json> reviewDetail(String taskId);
  Future<Uint8List?> photo(String taskId, String assetId);
  Future<Json> lots(String search);
  Future<Json> batches(int offset);
  Future<Json> batchTrace(String batchId);
  Future<Json> gradeBatches(DateTime from, DateTime before, String grade);
  Future<Json> requestExport(DateTime from, DateTime before, String requestId);
  Future<Json> exportStatus(String id);
  Future<Uint8List> exportFile(String id, ReportFileFormat format);

  /// Briefing, findings, breakdowns, trend and simulation inputs for one period (owner only).
  Future<Json> insights(AgentPeriod period);
  Future<List<Json>> targets();
  Future<List<Json>> saveTargets(List<Json> targets);
}

class ConnectedAgentsBackend implements AgentsBackend {
  ConnectedAgentsBackend(
    this.api,
    this.scope, {
    required this.ownerName,
    this.synthetic = false,
  });

  final ReviewApi api;
  final FactoryScope scope;
  @override
  final bool synthetic;
  @override
  final String ownerName;
  @override
  bool get demo => false;
  @override
  String get factoryName => scope.factoryName;

  @override
  Future<Json> capability(String operation, Json arguments) =>
      api.capability(scope, operation, arguments);
  @override
  Future<Json> ask(Json body) => api.askAssistant(scope, body);
  @override
  Future<Json> reviewDetail(String taskId) => api.detail(taskId);
  @override
  Future<Uint8List?> photo(String taskId, String assetId) =>
      api.photo(taskId, assetId, variant: 'preview');
  @override
  Future<Json> lots(String search) =>
      api.lots(scope, offset: 0, search: search, limit: 20);
  @override
  Future<Json> batches(int offset) => api.getProduction(
    [...scope.basePath, 'production', 'batches'],
    query: {'limit': '20', 'offset': '$offset', 'synthetic': '$synthetic'},
  );
  @override
  Future<Json> batchTrace(String batchId) => api.batchTrace(scope, batchId);
  @override
  Future<Json> gradeBatches(DateTime from, DateTime before, String grade) =>
      api.reportDetailPage(
        scope,
        synthetic: synthetic,
        offset: 0,
        from: from,
        before: before,
        selection: {'grade': grade},
      );
  @override
  Future<Json> requestExport(
    DateTime from,
    DateTime before,
    String requestId,
  ) => api.requestReportExport(
    scope,
    from: from,
    before: before,
    synthetic: synthetic,
    requestId: requestId,
  );
  @override
  Future<Json> exportStatus(String id) => api.reportExportStatus(scope, id);
  @override
  Future<Uint8List> exportFile(String id, ReportFileFormat format) =>
      api.reportExportFile(scope, id, format);
  @override
  Future<Json> insights(AgentPeriod period) => api.getProduction(
    [...scope.basePath, 'production', 'insights'],
    query: {
      'from': period.from.toUtc().toIso8601String(),
      'before': period.before.toUtc().toIso8601String(),
      'synthetic': '$synthetic',
    },
  );
  @override
  Future<List<Json>> targets() async {
    final reply = await api.getProduction([
      ...scope.basePath,
      'production',
      'insights',
      'targets',
    ]);
    return (reply['targets'] as List).cast<Json>();
  }

  @override
  Future<List<Json>> saveTargets(List<Json> targets) async {
    final reply = await api.writeProduction(
      [...scope.basePath, 'production', 'insights', 'targets'],
      {'targets': targets},
      expectedStatus: 200,
    );
    return (reply['targets'] as List).cast<Json>();
  }
}

/// Offline presentation mode with synthetic data; never touches a backend.
class DemoAgentsBackend implements AgentsBackend {
  DemoAgentsBackend({this.latency = const Duration(milliseconds: 450)});

  final Duration latency;
  final _exports = <String, int>{};
  @override
  bool get demo => true;
  @override
  bool get synthetic => false;
  @override
  String get factoryName => 'Pabrik Contoh';
  @override
  String get ownerName => 'Pemilik Demo';

  @override
  Future<Json> capability(String operation, Json arguments) =>
      Future.delayed(latency, () => demoCapability(operation, arguments));
  @override
  Future<Json> ask(Json body) async {
    final answers = body['page'] == 'insight'
        ? (await demoInsights())['answers'] as Json
        : null;
    return Future.delayed(latency * 2, () => demoAssistant(body, answers));
  }

  @override
  Future<Json> reviewDetail(String taskId) =>
      Future.delayed(latency, () => demoReviewDetail(taskId));
  @override
  Future<Uint8List?> photo(String taskId, String assetId) async => null;
  @override
  Future<Json> lots(String search) =>
      Future.delayed(latency, () => demoLots(search));
  @override
  Future<Json> batches(int offset) => Future.delayed(
    latency,
    () => {'items': demoBatchRows, 'nextOffset': null},
  );
  @override
  Future<Json> batchTrace(String batchId) =>
      Future.delayed(latency, () => demoBatchTrace(batchId));
  @override
  Future<Json> gradeBatches(DateTime from, DateTime before, String grade) =>
      Future.delayed(latency, () => demoGradeBatches(grade));
  @override
  Future<Json> requestExport(
    DateTime from,
    DateTime before,
    String requestId,
  ) async {
    _exports[requestId] = 0;
    return {'id': requestId, 'status': 'QUEUED'};
  }

  @override
  Future<Json> exportStatus(String id) async {
    final step = (_exports[id] ?? 0) + 1;
    _exports[id] = step;
    return {'id': id, 'status': step < 2 ? 'PROCESSING' : 'READY'};
  }

  @override
  Future<Uint8List> exportFile(String id, ReportFileFormat format) =>
      throw UnsupportedError('Unduhan tersedia setelah masuk ke akun pabrik.');

  static Json? _asset;

  /// The offline insight dataset, built by `apps/api/scripts/insights-demo.cjs` with the server code.
  /// The decoded value is cached, not the future, so no pending load is shared between zones.
  static Future<Json> demoInsights() async => _asset ??=
      jsonDecode(
            await rootBundle.loadString(
              'assets/sobatnira/agents/insights-demo.json',
              cache: false,
            ),
          )
          as Json;

  List<Json>? _targets;

  @override
  Future<Json> insights(AgentPeriod period) async {
    final data = await Future.delayed(latency, demoInsights);
    final report = Json.from(data['report'] as Json);
    if (_targets case final targets?) {
      report['targets'] = demoTargetStatus(report, targets);
    }
    return report;
  }

  @override
  Future<List<Json>> targets() async =>
      _targets ??
      [
        for (final t
            in ((await demoInsights())['report']['targets'] as List)
                .cast<Json>())
          {'metric': t['metric'], 'value': t['value']},
      ];

  @override
  Future<List<Json>> saveTargets(List<Json> targets) async => _targets = [
    for (final t in targets)
      if (t['value'] != null) t,
  ];
}
