import 'package:flutter/material.dart';

Widget view() {
  return Column(
    children: [
      const Text('a'),
      if (DateTime.now().hour > 12)
        Container(height: 40, color: Colors.red),
    ],
  );
}
