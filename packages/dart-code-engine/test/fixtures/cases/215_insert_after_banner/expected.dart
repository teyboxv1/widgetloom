import 'package:flutter/material.dart';

class Drink {
  const Drink(this.name);
  final String name;
}

class DrinkCard extends StatelessWidget {
  const DrinkCard({super.key, required this.drink, this.onTap});
  final Drink drink;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => ListTile(title: Text(drink.name), onTap: onTap);
}

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key, required this.shown});
  final List<Drink> shown;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: ListView(
        padding: EdgeInsets.only(bottom: 24),
        children: [
          // Header: greeting and avatar.
          Padding(
            padding: EdgeInsets.fromLTRB(20, 16, 20, 8),
            child: Text('Good morning', style: TextStyle(fontSize: 14, color: Color(0xFF8D8D8D))),
          ),
          // Promo banner.
          Container(
            width: double.infinity,
            height: 140,
            padding: EdgeInsets.all(20),
            child: Text('Buy one, get one free'),
          ),
          Text('New text'),
          // Section title.
          Padding(
            padding: EdgeInsets.fromLTRB(20, 12, 20, 8),
            child: Text('Popular now'),
          ),
          for (final d in shown)
            DrinkCard(
              drink: d,
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DrinkCard(drink: d))),
            ),
        ],
      ),
    );
  }
}
