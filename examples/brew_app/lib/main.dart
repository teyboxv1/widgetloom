import 'package:flutter/material.dart';

import 'data/menu.dart';
import 'screens/cart_screen.dart';
import 'screens/home_screen.dart';
import 'screens/profile_screen.dart';
import 'theme.dart';

void main() => runApp(const BrewApp());

/// "Brew": a coffee-ordering app used to exercise Widgetloom on a
/// realistic layout (lists, cards, stacks, chips, a bottom bar).
class BrewApp extends StatefulWidget {
  const BrewApp({super.key});

  @override
  State<BrewApp> createState() => _BrewAppState();
}

class _BrewAppState extends State<BrewApp> {
  final Cart cart = Cart();
  int tab = 0;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Brew',
      debugShowCheckedModeBanner: false,
      theme: brewTheme,
      home: ListenableBuilder(
        listenable: cart,
        builder: (context, _) => Scaffold(
          body: IndexedStack(
            index: tab,
            children: [
              HomeScreen(cart: cart),
              CartScreen(cart: cart),
              const ProfileScreen(),
            ],
          ),
          bottomNavigationBar: NavigationBar(
            selectedIndex: tab,
            onDestinationSelected: (i) => setState(() => tab = i),
            destinations: [
              const NavigationDestination(icon: Icon(Icons.local_cafe_outlined), selectedIcon: Icon(Icons.local_cafe), label: 'Menu'),
              NavigationDestination(
                icon: Badge(
                  isLabelVisible: cart.count > 0,
                  label: Text('${cart.count}'),
                  child: const Icon(Icons.shopping_bag_outlined),
                ),
                label: 'Order',
              ),
              const NavigationDestination(icon: Icon(Icons.person_outline), label: 'Profile'),
            ],
          ),
        ),
      ),
    );
  }
}
