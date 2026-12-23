import 'package:flutter/material.dart';

Widget view() {
  return Column(
    children: [
      const Text('a'),
      if (DateTime.now().hour > 12)
        Expanded(child: Container(color: Colors.red)),
    ],
  );
}
