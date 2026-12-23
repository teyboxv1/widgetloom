import 'package:flutter/material.dart';

Widget view(List<Widget> items) {
  return ListTile(contentPadding: EdgeInsets.zero, title: items.first);
}
