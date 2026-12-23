import 'package:flutter/material.dart';

Widget header() {
  return Column(
    children: [
      Row(
        children: [
          const Text('Settings'),
          TextButton(onPressed: null, child: const Text('Button')),
        ],
      ),
      const Text('Appearance'),
    ],
  );
}
