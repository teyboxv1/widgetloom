import 'package:flutter/material.dart';

Widget view(List<Widget> items) {
  return ListView.builder(itemCount: items.length, itemBuilder: (c, i) => items[i]);
}
