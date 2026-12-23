import 'package:flutter/material.dart';

class PromoBanner extends StatelessWidget {
  const PromoBanner({
    super.key,
    required this.background,
  });
  final Color background;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: background,
      padding: EdgeInsets.all(20),
      child: Text('Buy one, get one free', style: TextStyle(fontSize: 20)),
    );
  }
}

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        PromoBanner(background: Color(0xFF3E2723)),
        Text('Below'),
        PromoBanner(background: Color(0xFF3E2723)),
      ],
    );
  }
}
