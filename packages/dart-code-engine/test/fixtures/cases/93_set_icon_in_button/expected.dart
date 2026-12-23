import 'package:flutter/material.dart';

Widget badge(IconData icon) {
  return FilledButton.icon(onPressed: null, icon: const Icon(Icons.remove), label: const Text('Add'));
}
