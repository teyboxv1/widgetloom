import 'package:flutter/material.dart';

Widget list(List<String> names) => Column(
  children: [
    for (final n in names) Text(n),
  ],
);
