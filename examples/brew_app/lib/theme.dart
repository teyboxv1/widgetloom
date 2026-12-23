import 'package:flutter/material.dart';

/// Brand colours. Widgets that use these are theme-driven: Widgetloom
/// should show where the value comes from instead of offering a literal edit.
class BrewColors {
  static const espresso = Color(0xFF3E2723);
  static const crema = Color(0xFFF5E6D3);
  static const caramel = Color(0xFFC67C4E);
  static const foam = Color(0xFFFFFBF7);
}

final brewTheme = ThemeData(
  colorScheme: ColorScheme.fromSeed(seedColor: BrewColors.caramel, surface: BrewColors.foam),
  scaffoldBackgroundColor: BrewColors.foam,
  useMaterial3: true,
);
