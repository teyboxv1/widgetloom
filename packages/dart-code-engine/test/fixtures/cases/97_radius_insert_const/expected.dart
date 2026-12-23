import 'package:flutter/material.dart';

Widget card(Widget child) {
  return const DecoratedBox(decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.all(Radius.circular(16))), child: Text('x'));
}
