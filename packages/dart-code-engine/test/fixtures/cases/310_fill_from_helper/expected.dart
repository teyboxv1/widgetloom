import 'package:flutter/material.dart';

Widget wrap(Widget w) => Center(child: w);
Widget view() => Row(children: [const Text('a'), wrap(Container(width: double.infinity))]);
