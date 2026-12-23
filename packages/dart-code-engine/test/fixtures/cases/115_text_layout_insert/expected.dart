import 'package:flutter/material.dart';

Widget label(String s) {
  return Text(
    s,
    textAlign: TextAlign.center,
    overflow: TextOverflow.ellipsis,
    maxLines: 2,
  );
}
