import 'package:flutter/material.dart';
import 'package:engine_fixtures/fixture_tokens.dart';

Widget box() {
  return Container(
    decoration: BoxDecoration(
      color: brandRed,
      border: Border.all(color: FixtureColors.espresso, width: 2),
    ),
  );
}
