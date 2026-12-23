import 'package:flutter/material.dart';

Widget card(Widget child) {
  return Container(decoration: const BoxDecoration(borderRadius: BorderRadius.all(Radius.circular(12.0))), child: child);
}
