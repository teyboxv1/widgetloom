import 'package:flutter/material.dart';

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Text('Hello'),
        Padding(
          padding: EdgeInsets.all(20),
          child: Container(
            color: Color(0xFF3E2723),
            child: Text('Buy one, get one free'),
          ),
        ),
      ],
    );
  }
}
