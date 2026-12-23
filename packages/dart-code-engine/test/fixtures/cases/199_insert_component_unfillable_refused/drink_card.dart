import 'package:flutter/material.dart';

class Drink {
  const Drink(this.name);
  final String name;
}

class DrinkCard extends StatelessWidget {
  const DrinkCard({super.key, required this.drink, required this.onTap});

  final Drink drink;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Text(drink.name);
}
