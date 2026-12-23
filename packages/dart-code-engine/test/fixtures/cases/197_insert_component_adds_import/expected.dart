import 'package:flutter/material.dart';

import 'section_header.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      const SectionHeader(title: 'Title'),
    ],
  );
}
