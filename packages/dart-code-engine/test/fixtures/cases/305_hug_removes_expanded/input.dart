import 'package:flutter/material.dart';

Widget view() => Row(children: [const Text('a'), Expanded(child: SizedBox(width: 10, child: Text('b')))]);
