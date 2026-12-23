import 'package:flutter/material.dart';

Widget submit(VoidCallback onPressed) {
  return ElevatedButton(
    onPressed: onPressed,
    style: ElevatedButton.styleFrom(
      backgroundColor: const Color(0xFF00897B),
      padding: const EdgeInsets.all(8),
    ),
    child: const Text('Submit'),
  );
}
