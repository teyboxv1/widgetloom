import 'package:flutter/material.dart';

import '../data/menu.dart';
import '../theme.dart';

class DetailScreen extends StatefulWidget {
  const DetailScreen({super.key, required this.drink, required this.cart});
  final Drink drink;
  final Cart cart;

  @override
  State<DetailScreen> createState() => _DetailScreenState();
}

class _DetailScreenState extends State<DetailScreen> {
  String size = 'M';
  int quantity = 1;

  @override
  Widget build(BuildContext context) {
    final d = widget.drink;
    return Scaffold(
      appBar: AppBar(title: Text('Detail'), centerTitle: true, backgroundColor: BrewColors.foam),
      body: ListView(
        padding: EdgeInsets.all(20),
        children: [
          Container(
            height: 220,
            decoration: BoxDecoration(color: d.color, borderRadius: BorderRadius.circular(24)),
            child: Center(child: Icon(Icons.local_cafe, size: 96, color: Color(0xFFFFFFFF))),
          ),
          SizedBox(height: 20),
          Text(d.name, style: TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: Color(0xFF2F2D2C))),
          SizedBox(height: 6),
          Row(
            children: [
              Icon(Icons.star_rounded, size: 20, color: Color(0xFFFBBE21)),
              SizedBox(width: 4),
              Text('${d.rating}', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
              SizedBox(width: 6),
              Text('(230 reviews)', style: TextStyle(fontSize: 13, color: Color(0xFF9B9B9B))),
            ],
          ),
          Divider(height: 32),
          Text('Description', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
          SizedBox(height: 8),
          Text(
            '${d.blurb}. Pulled from our house blend of Ethiopian and Brazilian beans, roasted every Monday.',
            style: TextStyle(fontSize: 14, height: 1.5, color: Color(0xFF7A7A7A)),
          ),
          SizedBox(height: 20),
          Text('Size', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
          SizedBox(height: 10),
          Row(
            children: [
              for (final s in ['S', 'M', 'L'])
                Expanded(
                  child: Padding(
                    padding: EdgeInsets.symmetric(horizontal: 4),
                    child: OutlinedButton(
                      onPressed: () => setState(() => size = s),
                      style: OutlinedButton.styleFrom(
                        backgroundColor: s == size ? BrewColors.crema : null,
                        side: BorderSide(color: s == size ? BrewColors.caramel : Color(0xFFE3E3E3)),
                      ),
                      child: Text(s, style: TextStyle(color: s == size ? BrewColors.caramel : Color(0xFF2F2D2C))),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Container(
          padding: EdgeInsets.fromLTRB(20, 12, 20, 12),
          decoration: BoxDecoration(color: Color(0xFFFFFFFF), borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
          child: Row(
            children: [
              IconButton.outlined(onPressed: quantity > 1 ? () => setState(() => quantity--) : null, icon: Icon(Icons.remove)),
              SizedBox(width: 36, child: Text('$quantity', textAlign: TextAlign.center, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600))),
              IconButton.outlined(onPressed: () => setState(() => quantity++), icon: Icon(Icons.add)),
              SizedBox(width: 16),
              Expanded(
                child: SizedBox(
                  height: 52,
                  child: FilledButton(
                    style: FilledButton.styleFrom(backgroundColor: BrewColors.caramel),
                    onPressed: () {
                      widget.cart.add(d, size, quantity);
                      Navigator.of(context).pop();
                      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Added $quantity × ${d.name}')));
                    },
                    child: Text('Add to order · \$${(d.price * quantity).toStringAsFixed(2)}', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
