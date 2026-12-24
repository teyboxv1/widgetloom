import 'dart:ffi';
import 'dart:io';

/// Makes Windows end every process this one starts (`flutter run`, its Dart
/// VM, Chrome) when this one ends without cleaning up.
///
/// Closing VS Code can end the companion at once, and killing a process on
/// Windows leaves its children running. A job object that this process holds
/// the only handle to is closed by Windows whatever way the process ends.
class ProcessGuard {
  ProcessGuard._(this._job);
  final Pointer<Void> _job;

  /// Null where it isn't needed or Windows refuses; nothing depends on it.
  static ProcessGuard? install() {
    if (!Platform.isWindows) return null;
    try {
      final job = _createJob(nullptr, nullptr);
      if (job == nullptr) return null;
      final guard = ProcessGuard._(job);
      // Children join the job of their parent, so none can start outside it.
      if (guard._endWithParent(true) && _assign(job, _currentProcess()) != 0) return guard;
      _close(job);
    } catch (e) {
      stderr.writeln('[guard] not available: $e');
    }
    return null;
  }

  /// Before a normal exit: what is meant to outlive the app (adb's server, the
  /// Gradle daemon) may stay.
  void release() => _endWithParent(false);

  bool _endWithParent(bool on) {
    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION: 144 bytes on 64-bit Windows, all
    // zero but BasicLimitInformation.LimitFlags at offset 16.
    const size = 144, extendedLimitInformation = 9, killOnJobClose = 0x2000, zeroed = 0x40;
    final info = _alloc(zeroed, size);
    if (info == nullptr) return false;
    try {
      (info + 16).cast<Uint32>().value = on ? killOnJobClose : 0;
      return _setInformation(_job, extendedLimitInformation, info.cast(), size) != 0;
    } finally {
      _free(info);
    }
  }

  static final _kernel = DynamicLibrary.open('kernel32.dll');
  static final _createJob = _kernel.lookupFunction<Pointer<Void> Function(Pointer<Void>, Pointer<Void>),
      Pointer<Void> Function(Pointer<Void>, Pointer<Void>)>('CreateJobObjectW');
  static final _setInformation = _kernel.lookupFunction<Int32 Function(Pointer<Void>, Int32, Pointer<Void>, Uint32),
      int Function(Pointer<Void>, int, Pointer<Void>, int)>('SetInformationJobObject');
  static final _assign = _kernel.lookupFunction<Int32 Function(Pointer<Void>, Pointer<Void>),
      int Function(Pointer<Void>, Pointer<Void>)>('AssignProcessToJobObject');
  static final _currentProcess =
      _kernel.lookupFunction<Pointer<Void> Function(), Pointer<Void> Function()>('GetCurrentProcess');
  static final _close =
      _kernel.lookupFunction<Int32 Function(Pointer<Void>), int Function(Pointer<Void>)>('CloseHandle');
  static final _alloc =
      _kernel.lookupFunction<Pointer<Uint8> Function(Uint32, IntPtr), Pointer<Uint8> Function(int, int)>('LocalAlloc');
  static final _free =
      _kernel.lookupFunction<Pointer<Void> Function(Pointer<Uint8>), Pointer<Void> Function(Pointer<Uint8>)>('LocalFree');
}
