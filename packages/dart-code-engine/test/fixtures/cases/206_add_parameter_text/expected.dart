import 'package:flutter/material.dart';

class PromoBanner extends StatelessWidget {
  const PromoBanner({
    super.key,
    required this.title,
  });
  final String title;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: Color(0xFF3E2723),
      padding: EdgeInsets.all(20),
      child: Text(title, style: TextStyle(fontSize: 20)),
    );
  }
}

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        PromoBanner(title: 'Buy one, get one free'),
        Text('Below'),
        PromoBanner(title: 'Buy one, get one free'),
      ],
    );
  }
}
