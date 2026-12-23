import 'package:flutter/material.dart';

Widget view(List<Widget> items) {
  return ListTile(contentPadding: const EdgeInsets.symmetric(horizontal: 24), title: items.first);
}
