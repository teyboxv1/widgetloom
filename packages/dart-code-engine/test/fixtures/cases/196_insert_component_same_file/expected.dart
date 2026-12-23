import 'package:flutter/material.dart';

class Badge2 extends StatelessWidget {
  const Badge2({super.key, required this.count});

  final int count;

  @override
  Widget build(BuildContext context) => Text('$count');
}

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      const Badge2(count: 1),
    ],
  );
}
