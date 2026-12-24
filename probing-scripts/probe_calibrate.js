PRB_DEFAULTS['probe_calibrate.macro'] = String.raw`(Measure a feature of known size to find the calibration offset)
(#1 = 0 for a boss, 1 for a pocket)
(#2 = true X width)
(#3 = true Y width)
(#4 = 1 for a round feature)
(Start as for probe_boss, or for probe_pocket over the left wall)
(The work offsets are not changed)
o<probe_calibrate> sub
  #<mode> = #3030
  #3030 = 1
  #3032 = 0

  o100 if [#1 EQ 1]
    o<probe_pocket> call [#2] [#3] [#4] [0]
  o100 else
    o<probe_boss> call [#2] [#3] [#4]
  o100 endif
  #3030 = #<mode>

  (A probe that trips late reads bosses small and pockets large)
  #<error> = [[#1001 - #2 + #1003 - #3] / 2]
  o110 if [#1 EQ 1]
    #3032 = [#<error> / 2]
  o110 else
    #3032 = [0 - #<error> / 2]
  o110 endif
  (PRINT,PROBE:CAL_OFFSET=#3032)

o<probe_calibrate> endsub
`;
