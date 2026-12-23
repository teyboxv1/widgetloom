import 'package:flutter/material.dart';

Widget badge() {
  return Stack(
    children: [
      const SizedBox(width: 200, height: 120),
      Positioned(
        left: 40,
        top: 24.0,
        child: Container(width: 48, height: 48, color: Colors.teal),
      ),
    ],
  );
}
