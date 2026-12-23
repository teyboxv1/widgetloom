import 'package:flutter/material.dart';

class SubmitRow extends StatelessWidget {
  const SubmitRow({super.key, required this.onSubmit});

  final VoidCallback onSubmit;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(12),
      child: ElevatedButton(
        onPressed: onSubmit,
        child: const Text('Submit'),
      ),
    );
  }
}
