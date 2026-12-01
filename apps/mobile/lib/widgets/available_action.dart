import 'package:flutter/material.dart';

class NiraAvailableAction extends StatelessWidget {
  const NiraAvailableAction({
    required this.available,
    required this.child,
    super.key,
  });

  final Future<bool> available;
  final Widget child;

  @override
  Widget build(BuildContext context) => FutureBuilder<bool>(
    future: available,
    // A temporary failure still lets the destination show its retry action.
    builder: (context, snapshot) => snapshot.data == true || snapshot.hasError
        ? child
        : const SizedBox.shrink(),
  );
}
