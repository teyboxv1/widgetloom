import 'package:flutter/material.dart';

Widget row() => Row(
  children: const [
    Text('a'),
    Column(children: [Text('b'), Text('c')]),
  ],
);
