import 'package:flutter/material.dart';

class Drink {
  const Drink({required this.name, required this.blurb, required this.price, required this.rating, required this.color, required this.category});
  final String name;
  final String blurb;
  final double price;
  final double rating;
  final Color color;
  final String category;
}

const categories = ['All', 'Espresso', 'Latte', 'Cold brew', 'Tea'];

const drinks = [
  Drink(name: 'Caramel Macchiato', blurb: 'Espresso, steamed milk, caramel drizzle', price: 4.80, rating: 4.8, color: Color(0xFFC67C4E), category: 'Latte'),
  Drink(name: 'Flat White', blurb: 'Double ristretto, velvety microfoam', price: 4.20, rating: 4.7, color: Color(0xFF8D6E63), category: 'Espresso'),
  Drink(name: 'Nitro Cold Brew', blurb: 'Slow-steeped 18 hours, nitrogen infused', price: 5.10, rating: 4.6, color: Color(0xFF4E342E), category: 'Cold brew'),
  Drink(name: 'Matcha Latte', blurb: 'Ceremonial matcha, oat milk', price: 4.90, rating: 4.5, color: Color(0xFF7CB342), category: 'Tea'),
];

class CartLine {
  CartLine(this.drink, this.size, this.quantity);
  final Drink drink;
  final String size;
  int quantity;
  double get total => drink.price * quantity * (size == 'L' ? 1.2 : size == 'S' ? 0.85 : 1);
}

class Cart extends ChangeNotifier {
  final List<CartLine> lines = [];
  int get count => lines.fold(0, (n, l) => n + l.quantity);
  double get subtotal => lines.fold(0, (s, l) => s + l.total);

  void add(Drink drink, String size, int quantity) {
    lines.add(CartLine(drink, size, quantity));
    notifyListeners();
  }

  void remove(CartLine line) {
    lines.remove(line);
    notifyListeners();
  }
}
