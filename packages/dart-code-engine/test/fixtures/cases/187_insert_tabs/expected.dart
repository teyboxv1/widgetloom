import 'package:flutter/material.dart';

Widget form() {
  return Column(
    children: [
      const Text('Title'),
      const DefaultTabController(
        length: 2,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TabBar(
              tabs: [
                Tab(text: 'Tab 1'),
                Tab(text: 'Tab 2'),
              ],
            ),
            SizedBox(
              height: 200,
              child: TabBarView(
                children: [
                  Center(child: Text('Tab 1')),
                  Center(child: Text('Tab 2')),
                ],
              ),
            ),
          ],
        ),
      ),
    ],
  );
}
