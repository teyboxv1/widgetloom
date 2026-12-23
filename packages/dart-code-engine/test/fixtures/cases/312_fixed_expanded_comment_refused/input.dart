import 'package:flutter/material.dart';

Widget view() => Row(children: [const Text('a'), Expanded(/* why */ child: Container(height: 40))]);
