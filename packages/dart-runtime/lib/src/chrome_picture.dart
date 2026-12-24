import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// Chrome's picture of the page, sent whenever it changes, over the debugging
/// port that `flutter run` opens on this computer. An inspector screenshot
/// takes several times as long.
class ChromePicture {
  ChromePicture(this.port, this._onPicture);
  final int port;

  /// JPEG as base64, and the size of the page in logical pixels.
  final void Function(String jpeg, double width, double height) _onPicture;

  WebSocket? _socket;
  Future<bool>? _connecting;
  var _nextId = 1;
  var _running = false;
  var _closed = false;

  /// Whether the pictures come. False when Chrome can't be reached.
  Future<bool> start() async {
    if (_closed || !await (_connecting ??= _connect())) return false;
    if (_running) return true;
    _running = true;
    _send('Page.startScreencast', {'format': 'jpeg', 'quality': 90, 'everyNthFrame': 1});
    return true;
  }

  void stop() {
    if (!_running) return;
    _running = false;
    _send('Page.stopScreencast');
  }

  Future<void> close() async {
    _closed = true;
    stop();
    await _socket?.close().timeout(const Duration(seconds: 1), onTimeout: () {});
  }

  Future<bool> _connect() async {
    final http = HttpClient();
    try {
      final request = await http.getUrl(Uri.parse('http://127.0.0.1:$port/json'));
      final body = await (await request.close()).transform(utf8.decoder).join();
      final page = (jsonDecode(body) as List).cast<Map>().firstWhere((t) => t['type'] == 'page' && '${t['url']}'.startsWith('http'));
      final socket = _socket = await WebSocket.connect(page['webSocketDebuggerUrl'] as String);
      socket.listen(_onMessage, onDone: _lost, onError: (_) => _lost());
      return true;
    } catch (e) {
      stderr.writeln('[picture] Chrome does not send pictures: $e');
      return false;
    } finally {
      http.close();
    }
  }

  void _lost() {
    _running = false;
    _socket = null;
    _connecting = null;
  }

  void _onMessage(Object? data) {
    final message = jsonDecode(data as String) as Map;
    if (message['method'] != 'Page.screencastFrame') return;
    final params = message['params'] as Map;
    // The next one is only sent after this.
    _send('Page.screencastFrameAck', {'sessionId': params['sessionId']});
    final page = params['metadata'] as Map;
    if (_running) _onPicture(params['data'] as String, (page['deviceWidth'] as num).toDouble(), (page['deviceHeight'] as num).toDouble());
  }

  void _send(String method, [Map<String, Object?> params = const {}]) =>
      _socket?.add(jsonEncode({'id': _nextId++, 'method': method, 'params': params}));
}
