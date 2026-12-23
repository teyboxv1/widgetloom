import 'package:flutter/material.dart';

Widget box() {
  return Column(
    children: [
      const Text('a'),
      Visibility(visible: false, child: const Text('b')),
    ],
  );
}
