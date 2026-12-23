import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      Slider(value: 0.5, onChanged: (value) {}),
    ],
  );
}
