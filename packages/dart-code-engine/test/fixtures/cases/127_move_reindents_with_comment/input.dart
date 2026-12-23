import 'package:flutter/material.dart';

Widget page() {
  return Column(
    children: [
      Card(
        child: Column(
          children: [
            const Text('Inside'),
          ],
        ),
      ),
      // The call to action.
      FilledButton(
        onPressed: null,
        child: const Text('Go'),
      ),
    ],
  );
}
