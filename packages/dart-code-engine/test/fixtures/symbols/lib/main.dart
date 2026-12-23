import 'package:flutter/material.dart';

import 'settings.dart';
import 'shell.dart';

void main() => runApp(const App());

class App extends StatefulWidget {
  const App({super.key});

  @override
  State<App> createState() => _AppState();
}

class _AppState extends State<App> {
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      home: const Shell(),
      routes: {'/settings': (_) => const SettingsPage()},
    );
  }
}
