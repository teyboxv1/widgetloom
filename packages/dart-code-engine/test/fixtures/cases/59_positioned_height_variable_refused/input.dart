import 'package:flutter/material.dart';

Widget bar(double h) {
  return Stack(children: [Positioned(left: 0, top: 0, height: h, child: Container())]);
}
