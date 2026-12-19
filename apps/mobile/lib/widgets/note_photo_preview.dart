import 'package:flutter/material.dart';

import '../sobatnira_ui.dart';

class NotePhotoButton extends StatelessWidget {
  const NotePhotoButton({
    required this.onPressed,
    required this.description,
    this.label = 'Lihat foto nota',
    this.thumbnail,
    super.key,
  });

  final VoidCallback onPressed;
  final String label;
  final String description;
  final Widget? thumbnail;

  @override
  Widget build(BuildContext context) => OutlinedButton(
    onPressed: onPressed,
    style: OutlinedButton.styleFrom(
      backgroundColor: Colors.white,
      foregroundColor: niraGreen,
      side: const BorderSide(color: niraGreen),
      minimumSize: const Size(0, 52),
      padding: const EdgeInsets.symmetric(
        horizontal: NiraSpace.md,
        vertical: NiraSpace.sm,
      ),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(niraRadius),
      ),
    ),
    child: Row(
      spacing: NiraSpace.sm,
      children: [
        thumbnail ?? const Icon(Icons.photo_outlined, size: 24),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: niraText(
                  NiraType.body,
                  color: niraGreen,
                  weight: FontWeight.w700,
                ),
              ),
              Text(
                description,
                style: niraText(NiraType.caption, color: niraLeaf),
              ),
            ],
          ),
        ),
        const Icon(Icons.open_in_full, size: 18),
      ],
    ),
  );
}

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
