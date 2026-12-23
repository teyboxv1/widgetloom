import 'package:flutter/material.dart';

/// A section title with an optional action on the right ("Popular now · See
/// all"). Not used by the screens yet: it is what the insert palette's
/// Project group offers (Phase 7 S6), with `title` filled with `''`.
class SectionHeader extends StatelessWidget {
  const SectionHeader({super.key, required this.title, this.action, this.onAction});
  final String title;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.symmetric(vertical: 8),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(title, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: Color(0xFF2F2D2C))),
          if (action != null)
            GestureDetector(
              onTap: onAction,
              child: Text(action!, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Color(0xFFC67C4E))),
            ),
        ],
      ),
    );
  }
}
