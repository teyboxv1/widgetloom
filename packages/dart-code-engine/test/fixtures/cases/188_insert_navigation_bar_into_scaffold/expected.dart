import 'package:flutter/material.dart';

Widget page() {
  return Scaffold(
    appBar: AppBar(title: const Text('Home')),
    body: const Center(child: Text('Body')),
    bottomNavigationBar: NavigationBar(
      selectedIndex: 0,
      onDestinationSelected: (index) {},
      destinations: const [
        NavigationDestination(icon: Icon(Icons.home), label: 'Home'),
        NavigationDestination(icon: Icon(Icons.settings), label: 'Settings'),
      ],
    ),
  );
}
