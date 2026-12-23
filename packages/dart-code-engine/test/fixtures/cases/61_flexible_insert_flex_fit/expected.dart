import 'package:flutter/material.dart';

Widget bar() {
  return Row(
    children: [Flexible(flex: 2, fit: FlexFit.tight, child: Text('a'))],
  );
}
