import 'package:flutter/material.dart';
import '../../sobatnira_ui.dart';
import '../../widgets/nira_loading.dart';
import '../pekerjaan/review_api.dart';
import 'connected_lot_pager.dart';

Widget? lotListStatus(ConnectedLotPager pager) {
  if (!pager.initialized || pager.loading) {
    return pager.items.isEmpty
        ? const NiraLoading(label: 'Memuat kloter…')
        : const LinearProgressIndicator();
  }
  final error = pager.error;
  if (error == null) return null;
  return Column(
    mainAxisSize: MainAxisSize.min,
    children: [
      Text(
        error is ReviewApiError ? error.message : 'Daftar kloter gagal dimuat.',
        textAlign: TextAlign.center,
        style: niraText(NiraType.body, color: niraLeaf),
      ),
      TextButton(
        onPressed: pager.refresh,
        child: const Text('Coba lagi daftar kloter'),
      ),
    ],
  );
}

class LotPageFooter extends StatelessWidget {
  const LotPageFooter(this.pager, {super.key});
  final ConnectedLotPager pager;
  @override
  Widget build(BuildContext context) {
    if (pager.loading || pager.error != null || !pager.hasMore) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: NiraSpace.sm),
      child: Column(
        children: [
          if (pager.moreError != null)
            const Text('Halaman berikutnya gagal dimuat.'),
          if (pager.loadingMore)
            const NiraLoading(label: 'Memuat kloter berikutnya…', compact: true)
          else
            TextButton(
              onPressed: pager.loadMore,
              child: Text(
                pager.moreError == null
                    ? 'Muat kloter berikutnya'
                    : 'Coba lagi halaman berikutnya',
              ),
            ),
        ],
      ),
    );
  }
}
