import 'package:flutter/material.dart';

Widget page() {
  return Scaffold(
    appBar: AppBar(title: const Text('Home')),
    body: const Center(child: Text('Body')),
    floatingActionButton: FloatingActionButton(
      onPressed: () {},
      child: const Icon(Icons.add),
    ),
  );
}
