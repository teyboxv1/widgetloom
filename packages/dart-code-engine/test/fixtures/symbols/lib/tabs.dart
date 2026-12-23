import 'package:flutter/material.dart';

import 'detail.dart';
import 'theme.dart';
import 'widgets/item_card.dart';

class HomeTab extends StatelessWidget {
  const HomeTab({super.key});

  @override
  Widget build(BuildContext context) {
    void open() => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const DetailPage()));
    return ListView(
      children: [
        ItemCard(title: 'One', onTap: open),
        ItemCard(title: 'Two', onTap: open),
        Container(color: AppColors.accent, height: 4),
      ],
    );
  }
}

class ProfileTab extends StatelessWidget {
  const ProfileTab({super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return ColoredBox(
      color: scheme.surface,
      child: Text('Me', style: TextStyle(color: Theme.of(context).colorScheme.primary)),
    );
  }
}
