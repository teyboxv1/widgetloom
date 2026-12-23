import 'package:flutter/material.dart';

import 'widgets/item_card.dart';

class DetailPage extends StatelessWidget {
  const DetailPage({super.key});

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.of(context).size.width > 600) {
      return Scaffold(body: ItemCard(title: 'Wide', onTap: () {}));
    }
    return Scaffold(body: ItemCard(title: 'Narrow', onTap: () {}));
  }
}
