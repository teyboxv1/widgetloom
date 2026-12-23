import 'package:flutter/material.dart';

Widget panel(Widget content) {
  return Container(
    color: Colors.white,
    padding: const EdgeInsets.all(16),
    // The content decides its own height.
    child: content,
  );
}
