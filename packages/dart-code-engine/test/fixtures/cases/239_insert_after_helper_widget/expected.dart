import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Text('a'),
      header(),
      Text('New text'),
      Text('b'),
    ],
  );
}

Widget header() => Text('header');
