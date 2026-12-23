import 'package:flutter/material.dart';

class Screen extends StatelessWidget {
  const Screen({super.key});

  Widget top() {
    final title = 'Hi';
    return Column(children: [Text(title)]);
  }

  @override
  Widget build(BuildContext context) => Row(children: [top()]);
}
