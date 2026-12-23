import 'package:flutter/material.dart';

Widget banner() => Column(
  crossAxisAlignment: CrossAxisAlignment.start,
  spacing: 8,
  children: [
    const Text('Autumn menu'),
    const Text('Pumpkin spice'),
    FilledButton(onPressed: () {}, child: const Text('Order')),
  ],
);
