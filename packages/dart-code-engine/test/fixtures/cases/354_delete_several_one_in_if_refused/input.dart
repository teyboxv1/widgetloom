import 'package:flutter/material.dart';

Widget list(bool more) => Column(
  children: [
    const Text('a'),
    if (more) const Text('b'),
  ],
);
