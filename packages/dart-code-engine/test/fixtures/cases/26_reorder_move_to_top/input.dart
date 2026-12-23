import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      // The serial field.
      const TextField(),
      ElevatedButton(onPressed: null, child: const Text('Go')),
    ],
  );
}
