import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      ElevatedButton(onPressed: null, child: const Text('Go')),
      const Text('Title'),
      // The serial field.
      const TextField(),
    ],
  );
}
