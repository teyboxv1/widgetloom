import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      RadioGroup<int>(
        groupValue: 0,
        onChanged: (value) {},
        child: const Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Radio(value: 0),
            Text('Option 1'),
            Radio(value: 1),
            Text('Option 2'),
          ],
        ),
      ),
    ],
  );
}
