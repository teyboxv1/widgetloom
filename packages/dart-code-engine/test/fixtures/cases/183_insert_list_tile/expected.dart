import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      ListTile(
        leading: const Icon(Icons.circle),
        title: const Text('Title'),
        subtitle: const Text('Subtitle'),
        onTap: () {},
      ),
    ],
  );
}
