import 'package:flutter/material.dart';

class AppButton extends StatelessWidget {
  const AppButton({super.key, required this.label});

  final String label;

  @override
  Widget build(BuildContext context) =>
      ElevatedButton(onPressed: () {}, child: Text(label));
}

Widget screen() {
  return const AppButton(label: 'Pay');
}
