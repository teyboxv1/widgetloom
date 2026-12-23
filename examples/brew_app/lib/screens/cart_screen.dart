import 'package:flutter/material.dart';

import '../data/menu.dart';
import '../theme.dart';

class CartScreen extends StatelessWidget {
  const CartScreen({super.key, required this.cart});
  final Cart cart;

  @override
  Widget build(BuildContext context) {
    const delivery = 1.50;
    return SafeArea(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: EdgeInsets.fromLTRB(20, 16, 20, 12),
            child: Text('Your order', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: Color(0xFF2F2D2C))),
          ),
          Expanded(
            child: cart.lines.isEmpty
                ? Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.shopping_bag_outlined, size: 64, color: Color(0xFFBDBDBD)),
                        SizedBox(height: 12),
                        Text('Nothing here yet', style: TextStyle(fontSize: 16, color: Color(0xFF9B9B9B))),
                      ],
                    ),
                  )
                : ListView(
                    padding: EdgeInsets.symmetric(horizontal: 20),
                    children: [
                      for (final line in cart.lines)
                        Container(
                          margin: EdgeInsets.only(bottom: 10),
                          padding: EdgeInsets.all(12),
                          decoration: BoxDecoration(color: Color(0xFFFFFFFF), borderRadius: BorderRadius.circular(16)),
                          child: Row(
                            children: [
                              Container(
                                width: 48,
                                height: 48,
                                decoration: BoxDecoration(color: line.drink.color, borderRadius: BorderRadius.circular(12)),
                                child: Icon(Icons.local_cafe, color: Color(0xFFFFFFFF)),
                              ),
                              SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(line.drink.name, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                                    Text('Size ${line.size} · × ${line.quantity}', style: TextStyle(fontSize: 12, color: Color(0xFF9B9B9B))),
                                  ],
                                ),
                              ),
                              Text('\$${line.total.toStringAsFixed(2)}', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                              IconButton(onPressed: () => cart.remove(line), icon: Icon(Icons.close, size: 18)),
                            ],
                          ),
                        ),
                    ],
                  ),
          ),
          // Summary.
          Container(
            padding: EdgeInsets.all(20),
            decoration: BoxDecoration(color: BrewColors.crema, borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
            child: Column(
              children: [
                _row('Subtotal', cart.subtotal),
                SizedBox(height: 6),
                _row('Delivery', cart.lines.isEmpty ? 0 : delivery),
                Divider(height: 24),
                _row('Total', cart.subtotal + (cart.lines.isEmpty ? 0 : delivery), bold: true),
                SizedBox(height: 16),
                SizedBox(
                  height: 52,
                  width: double.infinity,
                  child: FilledButton(
                    style: FilledButton.styleFrom(backgroundColor: BrewColors.espresso),
                    onPressed: cart.lines.isEmpty ? null : () {},
                    child: Text('Checkout', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _row(String label, double value, {bool bold = false}) => Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: TextStyle(fontSize: bold ? 17 : 14, fontWeight: bold ? FontWeight.w700 : FontWeight.w400)),
          Text('\$${value.toStringAsFixed(2)}', style: TextStyle(fontSize: bold ? 17 : 14, fontWeight: bold ? FontWeight.w700 : FontWeight.w500)),
        ],
      );
}
