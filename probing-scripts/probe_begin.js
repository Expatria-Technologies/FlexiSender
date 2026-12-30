PRB_DEFAULTS['probe_begin.macro'] = String.raw`(Shared checks, called first by every probing routine)
(#1 = 1 from routines that correct their zero for a rotated WCS)
(Returns the effective tip radius: tip radius less the calibration offset)
o<probe_begin> sub

  o100 if [#3014 GT 0 AND #5400 NE #3014]
    (ABORT,Probe tool is not in the spindle. Loaded tool: #5400)
  o100 endif

  (FlexiSender sets #3033 to 1 once it knows that the firmware turns the WCS)
  (about its own zero. The scripts only work with that)
  o110 if [#[5210 + 20 * #5220] NE 0 AND [#1 NE 1 OR #3033 NE 1]]
    (ABORT,The active WCS is rotated. Clear the rotation before probing)
  o110 endif

  o120 if [#3016 LE 0 OR #3017 LE 0 OR #3019 LE 0 OR #3021 LE 0]
    (ABORT,Feed rates and clearances must be greater than 0)
  o120 endif

  (Tip diameter from the PROBING tab, or from the tool table when that is 0)
  #<tip_diameter> = #3013
  o130 if [#<tip_diameter> LE 0]
    #<tip_diameter> = #5410
  o130 endif
  o140 if [#<tip_diameter> LE 0]
    (ABORT,Tip diameter is not set)
  o140 endif

  #3040 = #<tip_diameter>
  #3041 = [#<tip_diameter> / 2 - #3032]

o<probe_begin> endsub [#3041]
`;
