import 'package:flutter/material.dart';

Widget card(Widget body) {
  return Padding(
    // Spacing agreed with design, see DS-142.
    padding: const EdgeInsets.all(12), // outer gutter
    /* the body owns its own scroll */
    child: body,
  );
}
