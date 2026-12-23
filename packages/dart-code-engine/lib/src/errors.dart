/// Typed refusal / failure reasons. Every refusal leaves the file untouched.
abstract final class ErrorCode {
  static const invalidRequest = 'invalidRequest';
  static const invalidOperation = 'invalidOperation';
  static const fileNotFound = 'fileNotFound';
  static const outsideWorkspace = 'outsideWorkspace';
  static const generatedFile = 'generatedFile';
  static const staleSource = 'staleSource';
  static const noWidgetAtLocation = 'noWidgetAtLocation';
  static const unresolvedWidget = 'unresolvedWidget';
  static const unsupportedWidget = 'unsupportedWidget';
  static const unsupportedOperation = 'unsupportedOperation';
  static const nonLiteralValue = 'nonLiteralValue';
  static const themeDerivedValue = 'themeDerivedValue';
  static const constContext = 'constContext';
  static const syntaxErrorAtTarget = 'syntaxErrorAtTarget';
  static const validationFailed = 'validationFailed';
}

class EngineException implements Exception {
  const EngineException(this.code, this.message);

  final String code;
  final String message;

  Map<String, Object?> toJson() => {'code': code, 'message': message};

  @override
  String toString() => 'EngineException($code): $message';
}

/// The refusal for a change Dart would not accept. [message] is Dart's own.
String wouldBreak(String message, [String? file]) => RegExp(r'\bconst', caseSensitive: false).hasMatch(message)
    ? 'This part of the code is marked `const`, and the changed widget can\'t be. Remove the `const` around it in the code, then try again.'
    : 'The change would break ${file ?? 'the code'}, so nothing was written. Dart says: "$message" Make it in the code instead.';
