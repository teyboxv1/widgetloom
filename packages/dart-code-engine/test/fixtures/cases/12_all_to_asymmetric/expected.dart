import 'package:flutter/material.dart';

Widget box(Widget child) {
  return Padding(
    padding: const EdgeInsets.fromLTRB(8, 12, 8, 16),
    child: child,
  );
}
