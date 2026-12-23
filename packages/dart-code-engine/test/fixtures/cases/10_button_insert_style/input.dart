import 'package:flutter/material.dart';

Widget submit(VoidCallback onPressed) {
  return ElevatedButton(
    onPressed: onPressed,
    child: const Text('Submit'),
  );
}
