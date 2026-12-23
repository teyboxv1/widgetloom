import 'package:flutter/material.dart';

Widget menu() => Column(
  crossAxisAlignment: CrossAxisAlignment.start,
  children: [
    const Text('Autumn menu'),
    FilledButton(
      onPressed: () {},
      child: const Text('Order'),
    ),
  ],
);
