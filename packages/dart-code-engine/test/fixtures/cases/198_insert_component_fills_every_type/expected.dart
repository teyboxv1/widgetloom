import 'package:flutter/material.dart';

import 'price_tile.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      PriceTile(
        'Label',
        price: 1,
        selected: false,
        note: null,
        onTap: () {},
        onChanged: (value) {},
      ),
    ],
  );
}
