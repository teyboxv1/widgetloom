import 'package:flutter/material.dart';

Widget view(List<Widget> items) {
  return CircleAvatar(radius: 32, child: items.first);
}
