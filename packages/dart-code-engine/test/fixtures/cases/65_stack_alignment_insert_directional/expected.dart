import 'package:flutter/material.dart';

Widget layered() {
  return Stack(
    alignment: AlignmentDirectional.center,
    children: [Container(), Text('x')],
  );
}
