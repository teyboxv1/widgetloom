import 'package:flutter/material.dart';

Widget card(Widget child, double size) {
  return Container(decoration: BoxDecoration(borderRadius: BorderRadius.vertical(top: Radius.circular(size))), child: child);
}
