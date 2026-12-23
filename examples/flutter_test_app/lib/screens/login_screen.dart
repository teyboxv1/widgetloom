import 'package:flutter/material.dart';

/// Sprint 0 fixture: a login-style screen with a source-mapped button.
class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _serialController = TextEditingController();
  int _submitCount = 0;

  @override
  void dispose() {
    _serialController.dispose();
    super.dispose();
  }

  // Business logic that Widgetloom must never touch.
  void _submit() {
    setState(() => _submitCount++);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Inspection Form')),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 24),
          Text(
            'Serial number',
            style: TextStyle(fontSize: 14, color: Colors.grey.shade700),
          ),
          Row(
            children: [
              Expanded(
                child: TextField(controller: _serialController),
              ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.all(12),
            child: ElevatedButton(
              onPressed: _submit, // keep this callback
              child: Text('Submit ($_submitCount)'),
            ),
          ),
          Expanded(
            child: ListView.builder(
              itemCount: 3,
              itemBuilder: (context, index) => ListTile(
                title: Text('Recent item #$index'),
              ),
            ),
          ),
          SizedBox(
            height: 140,
            child: Stack(
              children: [
                Container(color: const Color(0xFFE0F2F1)),
                Positioned(
                  left: 16,
                  top: 16,
                  child: Container(width: 64, height: 64, color: Colors.teal),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
