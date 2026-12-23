import 'package:flutter/material.dart';

final r = BorderRadius.circular(4);
Widget card(Widget child) {
  return ClipRRect(borderRadius: r, child: child);
}
