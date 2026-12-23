import 'package:flutter/material.dart';

Widget view() => Row(children: [const Text('a'), Expanded(flex: 2, child: Container(height: 40))]);
