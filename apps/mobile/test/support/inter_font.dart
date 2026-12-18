import 'package:flutter/services.dart';

Future<void> loadInterTestFont() async {
  final font = FontLoader('Inter');
  for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
    font.addFont(rootBundle.load('assets/sobatnira/fonts/Inter-$weight.ttf'));
  }
  await font.load();
}
