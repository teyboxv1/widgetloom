import 'package:flutter/material.dart';

Widget row() => Row(
  children: const [
    Icon(Icons.star),
    SizedBox(width: 4),
    Text('4.8'),
    SizedBox(width: 12),
    Text('Reviews'),
    Text('120'),
  ],
);
