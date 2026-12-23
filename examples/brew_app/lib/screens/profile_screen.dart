import 'package:flutter/material.dart';

class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: ListView(
        padding: EdgeInsets.all(20),
        children: [
          Row(
            children: [
              CircleAvatar(radius: 32, backgroundColor: Color(0xFFF5E6D3), child: Text('AM', style: TextStyle(fontSize: 20, color: Color(0xFF3E2723)))),
              SizedBox(width: 16),
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Alex Morgan', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
                  Text('Gold member · 1,240 beans', style: TextStyle(fontSize: 13, color: Color(0xFF9B9B9B))),
                ],
              ),
            ],
          ),
          SizedBox(height: 24),
          Container(
            padding: EdgeInsets.all(16),
            decoration: BoxDecoration(color: Color(0xFFC67C4E), borderRadius: BorderRadius.circular(18)),
            child: Row(
              children: [
                Icon(Icons.card_giftcard, color: Color(0xFFFFFFFF)),
                SizedBox(width: 12),
                Expanded(child: Text('260 beans to your next free drink', style: TextStyle(fontSize: 14, color: Color(0xFFFFFFFF)))),
              ],
            ),
          ),
          SizedBox(height: 16),
          for (final item in const [(Icons.receipt_long, 'Order history'), (Icons.location_on_outlined, 'Saved stores'), (Icons.payment, 'Payment methods'), (Icons.settings_outlined, 'Settings')])
            ListTile(leading: Icon(item.$1), title: Text(item.$2), trailing: Icon(Icons.chevron_right), contentPadding: EdgeInsets.zero),
        ],
      ),
    );
  }
}
