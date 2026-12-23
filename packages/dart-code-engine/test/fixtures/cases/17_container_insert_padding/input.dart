import 'package:flutter/material.dart';

Widget panel(Widget content) {
  return Container(
    color: Colors.white,
    // The content decides its own height.
    child: content,
  );
}
