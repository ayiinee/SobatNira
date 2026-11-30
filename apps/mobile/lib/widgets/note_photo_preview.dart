import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';

class NotePhotoPreview extends StatelessWidget {
  const NotePhotoPreview({
    required this.thumbnail,
    required this.onOpen,
    this.opening = false,
    super.key,
  });

  static const aspectRatio = 2.4;
  static const intakeAlignment = Alignment(0, -.55);

  final Widget thumbnail;
  final VoidCallback? onOpen;
  final bool opening;

  @override
  Widget build(BuildContext context) => Material(
    color: niraGreen.withValues(alpha: .04),
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.all(Radius.circular(niraRadius)),
      side: BorderSide(color: niraLine),
    ),
    clipBehavior: Clip.antiAlias,
    child: AspectRatio(
      aspectRatio: aspectRatio,
      child: Stack(
        fit: StackFit.expand,
        children: [
          thumbnail,
          Positioned(
            top: NiraSpace.xs,
            right: NiraSpace.xs,
            child: IconButton(
              tooltip: opening ? 'Memuat foto asli…' : 'Perbesar foto',
              onPressed: onOpen,
              style: IconButton.styleFrom(
                fixedSize: const Size.square(48),
                visualDensity: VisualDensity.standard,
                foregroundColor: Colors.white,
                overlayColor: niraGreen.withValues(alpha: .18),
              ),
              icon: CircleAvatar(
                radius: 16,
                backgroundColor: niraGreen,
                foregroundColor: Colors.white,
                child: opening
                    ? const SizedBox.square(
                        dimension: 16,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.open_in_full, size: 18),
              ),
            ),
          ),
        ],
      ),
    ),
  );
}
