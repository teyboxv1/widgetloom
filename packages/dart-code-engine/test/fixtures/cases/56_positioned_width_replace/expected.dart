import 'package:flutter/material.dart';

Widget card() {
  return Stack(
    children: [
      Positioned(
        left: 16,
        top: 16,
        width: 72,
        child: Container(height: 48, color: Colors.teal),
      ),
    ],
  );
}
