import 'package:flutter/material.dart';

Widget menu() => Column(
  crossAxisAlignment: CrossAxisAlignment.start,
  children: [
    // What is in it.
    const Text('Pumpkin spice'),
    const Icon(Icons.star), // favourite
  ],
);
