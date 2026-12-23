import 'package:flutter/material.dart';

Widget view() => Row(children: [const Text('a'), Flexible(child: Container(width: double.infinity))]);
