import 'package:flutter/material.dart';

Widget card(Widget child) {
  return Container(decoration: BoxDecoration(color: Colors.brown, borderRadius: BorderRadius.circular(10)), padding: const EdgeInsets.all(8), child: child);
}
