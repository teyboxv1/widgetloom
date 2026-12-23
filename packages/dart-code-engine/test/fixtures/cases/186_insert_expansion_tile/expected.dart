import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      const ExpansionTile(
        title: Text('Section'),
        children: [ListTile(title: Text('Item'))],
      ),
    ],
  );
}
