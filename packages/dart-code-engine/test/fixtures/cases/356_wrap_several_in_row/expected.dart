import 'package:flutter/material.dart';

Widget menu() => Column(
  crossAxisAlignment: CrossAxisAlignment.start,
  children: [
    const Text('Autumn menu'),
    Row(
      children: [
        // What is in it.
        const Text('Pumpkin spice'),
        const Icon(Icons.star), // favourite
      ],
    ),
    FilledButton(
      onPressed: () {},
      child: const Text('Order'),
    ),
  ],
);
