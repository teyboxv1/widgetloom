import 'package:flutter/material.dart';

Widget login() {
  return Column(
    children: [
      const Text('Sign in'),
      Padding(
        padding: const EdgeInsets.all(8),
        child: ElevatedButton(onPressed: null, child: const Text('Go')),
      ),
      const Text('Help'),
      SizedBox(height: 16),
    ],
  );
}
