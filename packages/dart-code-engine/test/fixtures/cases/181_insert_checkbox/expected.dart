import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      Checkbox(value: false, onChanged: (value) {}),
    ],
  );
}
