import 'package:flutter/material.dart';

Widget chips(List<String> names) {
  return Row(
    children: [
      for (final n in names) Center(
        child: Padding(padding: const EdgeInsets.all(4), child: Text(n)),
      ),
    ],
  );
}
