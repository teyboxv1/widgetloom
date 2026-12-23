import 'package:flutter/material.dart';
import 'package:flutter/widget_previews.dart';

import '../data/menu.dart';
import '../theme.dart';
import 'drink_card.dart';

/// Brew's theme for the previewer. `theme:` and `wrapper:` both apply it
/// (checked in S5); `theme:` is the form Flutter documents.
PreviewThemeData brewPreviewTheme() => PreviewThemeData(materialLight: brewTheme, materialDark: brewTheme);

@Preview(group: 'DrinkCard', name: 'Caramel Macchiato', size: Size(380, 120), theme: brewPreviewTheme)
Widget drinkCardMacchiato() => DrinkCard(drink: drinks[0], onTap: () {});

@Preview(group: 'DrinkCard', name: 'Nitro Cold Brew', size: Size(380, 120), theme: brewPreviewTheme)
Widget drinkCardColdBrew() => DrinkCard(drink: drinks[2], onTap: () {});
