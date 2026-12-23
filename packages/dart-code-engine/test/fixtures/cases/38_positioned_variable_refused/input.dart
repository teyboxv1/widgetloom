import 'package:flutter/material.dart';

Widget at(double x) {
  return Stack(children: [Positioned(left: x, top: 0, child: Container())]);
}
