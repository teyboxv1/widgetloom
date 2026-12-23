import 'package:flutter/material.dart';

class Counter extends StatefulWidget {
  const Counter({super.key, required this.start, required this.label});
  final int start;
  final String label;

  @override
  State<Counter> createState() => _CounterState();
}

class _CounterState extends State<Counter> {
  @override
  Widget build(BuildContext context) {
    return Text(widget.label, style: TextStyle(fontSize: 18));
  }
}

Widget screen() => Counter(start: 1, label: 'Count');
