import 'package:flutter/material.dart';

const kDefaultPadding = EdgeInsets.all(16);

Widget section(Widget child) {
  return Padding(
    padding: kDefaultPadding,
    child: child,
  );
}
