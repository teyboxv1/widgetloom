import 'package:flutter/material.dart';

import 'screens/login_screen.dart';

void main() {
  runApp(const WidgetloomTestApp());
}

class WidgetloomTestApp extends StatelessWidget {
  const WidgetloomTestApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Widgetloom Test App',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorSchemeSeed: Colors.indigo),
      home: const LoginScreen(),
    );
  }
}
