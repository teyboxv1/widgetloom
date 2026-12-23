import 'package:flutter/material.dart';

Widget tags() {
  return const Wrap(
    children: [
      Text('Tags'),
      Chip(label: Text('Chip')),
    ],
  );
}
