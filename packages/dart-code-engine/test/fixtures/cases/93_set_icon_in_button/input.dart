import 'package:flutter/material.dart';

Widget badge(IconData icon) {
  return FilledButton.icon(onPressed: null, icon: const Icon(Icons.add), label: const Text('Add'));
}
