import 'package:flutter/material.dart';

Widget form(bool admin) {
  return Column(
    children: [
      const Text('b'),
      const Text('a'),
      if (admin) const Text('admin'),
    ],
  );
}
