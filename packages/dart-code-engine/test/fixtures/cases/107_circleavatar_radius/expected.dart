import 'package:flutter/material.dart';

Widget view(List<Widget> items) {
  return CircleAvatar(radius: 40, child: items.first);
}
