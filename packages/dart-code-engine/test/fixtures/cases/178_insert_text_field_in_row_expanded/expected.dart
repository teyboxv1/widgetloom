import 'package:flutter/material.dart';

Widget bar() {
  return Row(
    children: [
      const Icon(Icons.search),
      const Expanded(
        child: TextField(decoration: InputDecoration(labelText: 'Label')),
      ),
    ],
  );
}
