import 'package:flutter/material.dart';

import '../theme.dart';

abstract class BaseCard extends StatelessWidget {
  const BaseCard({super.key});
}

class ItemCard extends BaseCard {
  const ItemCard({super.key, required this.title, required this.onTap});
  final String title;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => InkWell(
        onTap: onTap,
        child: _Label(title, color: AppColors.ink),
      );
}

class _Label extends StatelessWidget {
  const _Label(this.text, {required this.color});
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Text(text, style: TextStyle(color: color == AppColors.ink ? kBrand : color));
}

class Plain {}
