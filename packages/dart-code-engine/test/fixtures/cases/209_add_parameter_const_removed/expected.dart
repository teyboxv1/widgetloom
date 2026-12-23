import 'package:flutter/material.dart';

class Badge2 extends StatelessWidget {
  const Badge2({super.key, required this.label});
  final String label;

  @override
  Widget build(BuildContext context) {
    return Padding(padding: EdgeInsets.all(4), child: Text(label));
  }
}

Widget screen() => const Badge2(label: 'New');
