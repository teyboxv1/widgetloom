import 'package:engine_fixtures/fixture_tokens.dart';
import 'package:flutter/material.dart';

Widget box() {
  return Container(
    width: 10,
    decoration: BoxDecoration(
      boxShadow: [BoxShadow(color: FixtureColors.caramel, blurRadius: 6)],
    ),
  );
}
