import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Text('a'),
      header(),
      for (final n in names) header(),
      Text('b'),
    ],
  );
}

Widget header() => Text('header');
