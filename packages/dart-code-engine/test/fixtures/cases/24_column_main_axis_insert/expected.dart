import 'package:flutter/material.dart';

Widget stack() {
  return Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    mainAxisAlignment: MainAxisAlignment.spaceBetween,
    children: const [
      Text('a'),
      Text('b'),
    ],
  );
}
