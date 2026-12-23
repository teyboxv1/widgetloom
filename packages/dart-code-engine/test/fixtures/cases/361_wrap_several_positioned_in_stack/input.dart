import 'package:flutter/material.dart';

Widget s() => Stack(
  children: const [
    Text('a'),
    Positioned(left: 4, child: Text('b')),
    Positioned(top: 4, child: Text('c')), // corner
  ],
);
