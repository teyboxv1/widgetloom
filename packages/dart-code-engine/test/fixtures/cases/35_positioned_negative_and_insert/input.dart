import 'package:flutter/material.dart';

Widget badge() {
  return Stack(children: [const Icon(Icons.mail), Positioned(right: 8, child: Container(width: 8, height: 8))]);
}
