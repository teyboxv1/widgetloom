import 'package:flutter/material.dart';

class PromoBanner extends StatelessWidget {
  const PromoBanner({
    super.key,
  });

  static const size = 20.0;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: Color(0xFF3E2723),
      padding: EdgeInsets.all(20),
      child: Text('Buy one, get one free', style: TextStyle(fontSize: 20)),
    );
  }
}

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(children: [PromoBanner(), Text('Below'), PromoBanner()]);
  }
}
