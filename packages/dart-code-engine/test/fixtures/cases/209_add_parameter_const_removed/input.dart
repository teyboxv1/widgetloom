import 'package:flutter/material.dart';

class Badge2 extends StatelessWidget {
  const Badge2({super.key});

  @override
  Widget build(BuildContext context) {
    return const Padding(padding: EdgeInsets.all(4), child: Text('New'));
  }
}

Widget screen() => const Badge2();
