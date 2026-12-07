import 'package:flutter/material.dart';
import 'open_support_url.dart';

import '../../sobatnira_ui.dart';
import '../pengaturan/settings_widgets.dart';

const supportPhone = '6285337236836';

Uri supportWhatsAppUri(String message) =>
    Uri.https('wa.me', '/$supportPhone', {'text': message.trim()});

class BantuanPage extends StatefulWidget {
  const BantuanPage({required this.onNavigate, super.key});
  final ValueChanged<NiraTab> onNavigate;

  @override
  State<BantuanPage> createState() => _BantuanPageState();
}

class _BantuanPageState extends State<BantuanPage> {
  static const _openError = 'WhatsApp belum bisa dibuka. Coba lagi.';
  final _form = GlobalKey<FormState>();
  final _message = TextEditingController();
  bool _opening = false;
  String? _error;

  @override
  void dispose() {
    _message.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_opening || !_form.currentState!.validate()) return;
    setState(() {
      _opening = true;
      _error = null;
    });
    try {
      // Launch immediately from the user's gesture so web popup blockers allow it.
      final opened = await openSupportUrl(supportWhatsAppUri(_message.text));
      if (!opened && mounted) {
        setState(() => _error = _openError);
      }
    } catch (_) {
      if (mounted) {
        setState(() => _error = _openError);
      }
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  @override
  Widget build(BuildContext context) => SettingsPageFrame(
    title: 'Bantuan',
    tab: NiraTab.beranda,
    hideNavigationWhileEditing: true,
    onNavigate: widget.onNavigate,
    children: [
      Text(
        'Sampaikan keluhan atau kendala Anda di sini.',
        style: niraText(
          NiraType.body,
          color: niraLeaf,
          weight: FontWeight.w700,
        ),
      ),
      const SizedBox(height: NiraSpace.sm),
      Form(
        key: _form,
        child: TextFormField(
          controller: _message,
          onTapOutside: (_) => FocusScope.of(context).unfocus(),
          minLines: 5,
          maxLines: 10,
          maxLength: 1500,
          readOnly: _opening,
          keyboardType: TextInputType.multiline,
          textCapitalization: TextCapitalization.sentences,
          style: niraText(NiraType.body),
          decoration: settingsInputDecoration('Tulis pesan').copyWith(
            alignLabelWithHint: true,
            floatingLabelBehavior: FloatingLabelBehavior.never,
          ),
          validator: (value) => value == null || value.trim().isEmpty
              ? 'Tulis pesan terlebih dahulu.'
              : null,
        ),
      ),
      if (_error != null) ...[
        const SizedBox(height: NiraSpace.sm),
        Semantics(
          liveRegion: true,
          child: Text(
            _error!,
            style: niraText(NiraType.body, color: niraOchre),
          ),
        ),
      ],
      const SizedBox(height: NiraSpace.md),
      NiraButton(
        _opening ? 'Membuka WhatsApp…' : 'Kirim via WhatsApp',
        _opening ? null : _submit,
      ),
      const SizedBox(height: NiraSpace.lg),
    ],
  );
}
