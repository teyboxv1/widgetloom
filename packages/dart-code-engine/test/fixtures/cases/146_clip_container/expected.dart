import 'package:flutter/material.dart';

Widget box() {
  return Container(decoration: BoxDecoration(borderRadius: BorderRadius.circular(12)), clipBehavior: Clip.antiAlias, child: const Text('x'));
}
