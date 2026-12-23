import 'package:flutter/material.dart';

class PriceTile extends StatelessWidget {
  const PriceTile(this.label, {super.key, required this.price, required this.selected, required this.note, required this.onTap, required this.onChanged});

  final String label;
  final double price;
  final bool selected;
  final String? note;
  final VoidCallback onTap;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) => Text(label);
}
