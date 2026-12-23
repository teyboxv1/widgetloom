import 'package:flutter/material.dart';

Widget mixed(String name) {
  return Column(
    children: [
      const Row(children: [Text('fixed')]),
      Text(name),
    ],
  );
}
