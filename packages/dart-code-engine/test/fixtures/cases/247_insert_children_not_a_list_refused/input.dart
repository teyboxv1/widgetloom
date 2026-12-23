import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(children: names.map(Text.new).toList());
}
