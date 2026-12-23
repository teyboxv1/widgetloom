import 'package:flutter/material.dart';

Widget nested() {
  return Column(
    children: [
      Padding(
        padding: const EdgeInsets.all(8),
        child: Row(children: [const Text('a')]),
      ),
    ],
  );
}
