// ═══════════════════════════════════════════════
// ERROR AND ALARM CODES
// ═══════════════════════════════════════════════
// The codes are those of errors.h and alarms.h in the grblHAL core and its SD card plugin. The core is GPL, so the
// texts are our own and not copied from it
const CODE_ERRORS = {
  1: 'A G-code word has to start with a letter',
  2: 'The number after a letter is missing or not valid',
  3: 'The controller does not know this $ command, or was built without it',
  4: 'The value can\'t be negative',
  5: 'Homing is turned off in the settings',
  6: 'The step pulse is too short, it has to be at least 2 microseconds',
  7: 'Stored settings or offsets could not be read, so their defaults may be in use',
  8: 'This $ command only works while the machine is idle',
  9: 'G-code is locked during an alarm or a jog',
  10: 'Soft limits need homing to be turned on',
  11: 'The line is too long and was not executed',
  12: 'This setting needs a higher step rate than the controller can make',
  13: 'The safety door is open',
  14: 'The startup line or build info is too long and was not stored',
  15: 'The target is outside the machine\'s travel, so the move was ignored',
  16: 'The jog command is not valid',
  17: 'Laser mode needs a spindle output with PWM',
  18: 'The controller was reset',
  19: 'The value has to be more than zero',
  20: 'The controller does not support this G-code, or it is not valid',
  21: 'Two G-codes on the line are from the same group and can\'t be combined',
  22: 'No feed rate has been set',
  23: 'The G-code needs a whole number',
  24: 'Two G-codes on the line both need the axis words',
  25: 'The same letter is on the line twice',
  26: 'The G-code needs an axis word, and the line has none',
  27: 'The line number is not valid',
  28: 'The G-code needs a value that is missing',
  29: 'The controller does not have this work coordinate system',
  30: 'G53 only works with G0 and G1',
  31: 'The line has axis words that no G-code uses',
  32: 'The arc needs an end point in its plane',
  33: 'The target of the move is not valid. For an arc, its end point does not fit its center',
  34: 'The radius of the arc is not valid',
  35: 'The arc needs its center (I, J or K) in its plane',
  36: 'The line has words that no G-code uses',
  37: 'G43.1 can only be used on the tool length axis',
  38: 'The tool number is too high, or the tool is not defined',
  39: 'A value is out of range',
  40: 'Not allowed while a tool change is pending',
  41: 'The spindle has to run for this move',
  42: 'The cycle needs the ZX plane (G18)',
  43: 'The feed rate is too high',
  44: 'The spindle speed is out of range',
  45: 'A limit switch is on, so only homing is allowed',
  46: 'Home the machine first',
  47: 'The tool change failed, or the current tool is not known. M61 sets the current tool',
  48: 'Two values on the line conflict',
  49: 'The self-test at power on failed. The controller needs a hard reset',
  50: 'The emergency stop is active',
  51: 'A motor driver reports a fault',
  52: 'The value of the setting is out of range',
  53: 'The setting is not available on this controller',
  54: 'The retract position is below the bottom of the hole',
  55: 'Two auto squared axes can\'t home at the same time',
  56: 'The work coordinate system is locked',
  57: 'There is a % where the program can\'t have one',
  58: 'The controller does not have this input or output',
  60: 'The SD card could not be mounted',
  61: 'The file could not be read',
  62: 'The folder could not be listed',
  63: 'The folder was not found',
  64: 'The SD card is not mounted',
  65: 'The file system is not mounted',
  66: 'The file system is read-only',
  70: 'Bluetooth could not be started',
  71: 'The expression has an unknown operation',
  72: 'The expression divides by zero',
  73: 'A value in the expression is too large or too small',
  74: 'A value in the expression does not fit its operation',
  75: 'The expression is not valid',
  76: 'The expression has no valid result',
  77: 'Log in to the controller first',
  78: 'Access denied',
  79: 'Not allowed while a critical alarm is active',
  80: 'O-words such as IF and WHILE only work in a macro on the SD card',
  81: 'An O-word such as IF or WHILE is unknown or not valid',
  82: 'IF, WHILE and other O-words are nested too deep',
  83: 'Not enough memory for the O-words such as IF and WHILE',
  84: 'The file could not be opened',
  85: 'The file system could not be formatted',
  86: 'This input or output can\'t be used for that',
  87: 'Not allowed with a tool in the spindle',
  88: 'There is no tool in the spindle',
  89: 'The file could not be deleted',
  90: 'Cutter compensation is already on',
  91: 'Not allowed while cutter compensation is on',
  92: 'Cutter compensation is not possible for this move',
  93: 'The comment is not valid, for example because a bracket is missing',
  253: 'The program or macro stopped with its own error',
};

const CODE_ALARMS = {
  1: 'A limit switch was hit. The position is probably lost, so home the machine again',
  2: 'The move would leave the machine\'s travel. The position is kept',
  3: 'Reset or emergency stop during a move. The position is probably lost, so home the machine again',
  4: 'The probe was not in the expected state before probing. It may already be triggered',
  5: 'The probe did not make contact within its travel',
  6: 'Homing was stopped by a reset',
  7: 'The safety door was opened during homing',
  8: 'The limit switch stayed on after homing pulled off. Increase the pull-off distance or check the wiring',
  9: 'Homing did not find the limit switch. Check the switch, its wiring, and the travel and pull-off settings',
  10: 'The emergency stop is active. Release it, then reset',
  11: 'Home the machine to continue',
  12: 'A limit switch is on. Clear it to continue',
  13: 'The probe was hit outside probing. Clear it to continue',
  14: 'The spindle did not reach its speed in time',
  15: 'Homing did not find the second limit switch of an auto squared axis. Check the switch, its wiring, and the travel and pull-off settings',
  16: 'The self-test at power on failed',
  17: 'A motor driver reports a fault',
  18: 'The homing settings are not valid',
  19: 'A Modbus device, such as the spindle drive, did not answer or gave an error',
  20: 'The I/O expander does not answer',
  21: 'The settings memory (EEPROM) failed',
  22: 'A buffer in the controller overflowed',
};

// Puts the meaning behind each code in a text: "error:22" becomes "error:22 (No feed rate has been set)".
// A code that is not in the lists, such as one of a plugin, stays as it is
function codeExplain(text) {
  return text.replace(/\b(error|alarm):(\d+)\b/gi, (code, kind, n) => {
    const meaning = (kind.toLowerCase() === 'error' ? CODE_ERRORS : CODE_ALARMS)[n];
    return meaning ? `${code} (${meaning})` : code;
  });
}

// On connecting to a controller that is already in alarm, only the status report has the code
let codeAlarm = '';            // the alarm code that the console has shown

function codeOnAlarm(raw) {
  codeAlarm = raw.slice(6);
  log('alarm', codeExplain(raw));
}

function codeOnState(state) {
  if (!/^Alarm/.test(state)) codeAlarm = '';
  else if (state.length > 6 && state.slice(6) !== codeAlarm) codeOnAlarm(state.toUpperCase());
}
