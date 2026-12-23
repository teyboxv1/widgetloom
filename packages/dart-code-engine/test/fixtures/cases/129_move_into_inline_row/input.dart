import 'package:flutter/material.dart';

Widget icons() {
  return Column(
    children: [
      Row(children: [Icon(Icons.add), Icon(Icons.remove)]),
      Icon(Icons.star),
    ],
  );
}
