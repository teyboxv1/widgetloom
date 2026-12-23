import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      const TextField(decoration: InputDecoration(labelText: 'Label')),
    ],
  );
}
