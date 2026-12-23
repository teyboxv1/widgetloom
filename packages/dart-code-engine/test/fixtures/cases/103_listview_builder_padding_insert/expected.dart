import 'package:flutter/material.dart';

Widget view(List<Widget> items) {
  return ListView.builder(itemCount: items.length, padding: const EdgeInsets.all(12), itemBuilder: (c, i) => items[i]);
}
