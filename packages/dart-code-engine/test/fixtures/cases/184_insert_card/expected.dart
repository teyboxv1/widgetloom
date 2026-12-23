import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      const Card(
        child: Padding(padding: EdgeInsets.all(16), child: Text('Card')),
      ),
    ],
  );
}
