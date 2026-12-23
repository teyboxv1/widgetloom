import 'package:flutter/material.dart';

import '../data/menu.dart';
import '../widgets/drink_card.dart';
import 'detail_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.cart});
  final Cart cart;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  String category = 'All';

  @override
  Widget build(BuildContext context) {
    final shown = drinks.where((d) => category == 'All' || d.category == category).toList();
    return SafeArea(
      child: ListView(
        padding: EdgeInsets.only(bottom: 24),
        children: [
          // Header: greeting and avatar.
          Padding(
            padding: EdgeInsets.fromLTRB(20, 16, 20, 8),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Good morning', style: TextStyle(fontSize: 14, color: Color(0xFF8D8D8D))),
                      SizedBox(height: 4),
                      Text('What will you brew today?', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: Color(0xFF2F2D2C))),
                    ],
                  ),
                ),
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(color: Color(0xFFF5E6D3), borderRadius: BorderRadius.circular(14)),
                  alignment: Alignment.center,
                  child: Text('AM', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Color(0xFF3E2723))),
                ),
              ],
            ),
          ),
          // Search.
          Padding(
            padding: EdgeInsets.symmetric(horizontal: 20, vertical: 12),
            child: Container(
              height: 48,
              padding: EdgeInsets.symmetric(horizontal: 14),
              decoration: BoxDecoration(color: Color(0xFFF3F1EF), borderRadius: BorderRadius.circular(14)),
              child: Row(
                children: [
                  Icon(Icons.search, color: Color(0xFF9B9B9B)),
                  SizedBox(width: 10),
                  Text('Search coffee', style: TextStyle(fontSize: 14, color: Color(0xFF9B9B9B))),
                ],
              ),
            ),
          ),
          // Promo banner.
          Padding(
            padding: EdgeInsets.symmetric(horizontal: 20, vertical: 8),
            child: Stack(
              children: [
                Container(
                  width: double.infinity,
                  height: 140,
                  padding: EdgeInsets.all(20),
                  decoration: BoxDecoration(color: Color(0xFF3E2723), borderRadius: BorderRadius.circular(20)),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Text('Buy one, get one free', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: Color(0xFFFFFFFF))),
                      SizedBox(height: 6),
                      Text('On every cold brew until Sunday', style: TextStyle(fontSize: 13, color: Color(0xFFD7CCC8))),
                    ],
                  ),
                ),
                Positioned(
                  top: 14,
                  right: 14,
                  child: Container(
                    padding: EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(color: Color(0xFFC67C4E), borderRadius: BorderRadius.circular(8)),
                    child: Text('Promo', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFFFFFFFF))),
                  ),
                ),
              ],
            ),
          ),
          // Categories.
          SizedBox(
            height: 56,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: EdgeInsets.symmetric(horizontal: 20, vertical: 10),
              children: [
                for (final c in categories)
                  Padding(
                    padding: EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(c),
                      selected: c == category,
                      onSelected: (_) => setState(() => category = c),
                    ),
                  ),
              ],
            ),
          ),
          // Section title.
          Padding(
            padding: EdgeInsets.fromLTRB(20, 12, 20, 8),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('Popular now', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: Color(0xFF2F2D2C))),
                Text('See all', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Color(0xFFC67C4E))),
              ],
            ),
          ),
          for (final d in shown)
            DrinkCard(
              drink: d,
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DetailScreen(drink: d, cart: widget.cart))),
            ),
        ],
      ),
    );
  }
}
