import 'package:flutter/material.dart';

Widget submit(VoidCallback onPressed) {
  return ElevatedButton(
    onPressed: onPressed,
    style: ElevatedButton.styleFrom(
      backgroundColor: Colors.indigo,
      padding: const EdgeInsets.all(14),
    ),
    child: const Text('Submit'),
  );
}
