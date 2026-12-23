import 'package:flutter/material.dart';

Widget submit(VoidCallback onPressed) {
  return ElevatedButton(
    onPressed: onPressed,
    style: ElevatedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12)),
    child: const Text('Submit'),
  );
}
