import 'package:flutter/material.dart';

Widget box() {
  return Container(width: 40, decoration: BoxDecoration(color: const Color(0xFFFFFFFF), boxShadow: [BoxShadow(color: Color(0x33000000), blurRadius: 8, offset: Offset(0, 2))]));
}
