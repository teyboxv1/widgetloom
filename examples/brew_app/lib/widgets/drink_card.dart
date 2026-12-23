import 'package:flutter/material.dart';

import '../data/menu.dart';

/// One row of the menu. Repeated per drink, so Widgetloom should treat
/// its widgets as repeated (one source location, several instances).
class DrinkCard extends StatelessWidget {
  const DrinkCard({super.key, required this.drink, required this.onTap});
  final Drink drink;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.symmetric(horizontal: 20, vertical: 6),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(18),
        child: Container(
          padding: EdgeInsets.all(12),
          decoration: BoxDecoration(color: Color(0xFFFFFFFF), borderRadius: BorderRadius.circular(18)),
          child: Row(
            children: [
              Container(
                width: 72,
                height: 72,
                decoration: BoxDecoration(color: drink.color, borderRadius: BorderRadius.circular(14)),
                child: Icon(Icons.local_cafe, color: Color(0xFFFFFFFF), size: 32),
              ),
              SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(drink.name, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: Color(0xFF2F2D2C))),
                    SizedBox(height: 4),
                    Text(drink.blurb, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: Color(0xFF9B9B9B))),
                    SizedBox(height: 8),
                    Row(
                      children: [
                        Icon(Icons.star_rounded, size: 16, color: Color(0xFFFBBE21)),
                        SizedBox(width: 4),
                        Text('${drink.rating}', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                      ],
                    ),
                  ],
                ),
              ),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text('\$${drink.price.toStringAsFixed(2)}', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Color(0xFF2F2D2C))),
                  SizedBox(height: 10),
                  Container(
                    width: 32,
                    height: 32,
                    decoration: BoxDecoration(color: Color(0xFFC67C4E), borderRadius: BorderRadius.circular(10)),
                    child: Icon(Icons.add, size: 18, color: Color(0xFFFFFFFF)),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
