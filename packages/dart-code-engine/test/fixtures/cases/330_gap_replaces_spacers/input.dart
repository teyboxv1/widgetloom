import 'package:flutter/material.dart';

Widget banner() => Column(
  crossAxisAlignment: CrossAxisAlignment.start,
  children: [
    const Text('Autumn menu'),
    const SizedBox(height: 8),
    const Text('Pumpkin spice'),
    const SizedBox(height: 8),
    FilledButton(onPressed: () {}, child: const Text('Order')),
  ],
);
