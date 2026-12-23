import 'package:flutter/material.dart';

Widget box() {
  return Visibility(visible: false, maintainSize: true, maintainAnimation: true, maintainState: true, child: const Text('b'));
}
