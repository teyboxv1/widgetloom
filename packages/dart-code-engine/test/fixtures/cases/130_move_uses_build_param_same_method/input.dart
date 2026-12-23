import 'package:flutter/material.dart';

class Tile extends StatelessWidget {
  const Tile({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Row(children: [Text('a', style: Theme.of(context).textTheme.bodySmall)]),
        const Text('b'),
      ],
    );
  }
}
