import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      Switch(value: false, onChanged: (value) {}),
    ],
  );
}
