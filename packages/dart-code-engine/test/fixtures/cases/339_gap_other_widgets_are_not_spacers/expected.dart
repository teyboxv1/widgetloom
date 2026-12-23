import 'package:flutter/material.dart';

Widget list() => Column(
  spacing: 8,
  children: const [
    Text('a'),
    Spacer(),
    Expanded(child: Text('b')),
    Divider(height: 8),
    SizedBox(height: 40, child: Text('c')),
    SizedBox(width: double.infinity),
  ],
);
