PRB_DEFAULTS['probe_centre.macro'] = String.raw`(Shared by probe_boss and probe_pocket: probe X, then Y)
(#1 = 0 outside, 1 inside)
(#2 = expected X width, 0 to skip X)
(#3 = expected Y width, 0 to skip Y)
(#4 = 1 for a round feature, which probes X again through the true centre)
(#5 = clearance plane Z)
(#6 = probing depth Z)
(#7 = Z of the top, for outside)
(Leaves the centre in #3043 and #3044, 0 for a skipped axis, and the widths)
(in #1001 and #1003)
o<probe_centre> sub

  #<x> = 0
  #<y> = 0
  #<xwidth> = 0
  #<ywidth> = 0

  o100 if [#2 GT 0]
    o<probe_span> call [0] [#1] [#2] [#5] [#6] [#7]
    #<x> = #<_value>
    #<xwidth> = #3042
  o100 endif
  o110 if [#3 GT 0]
    o<probe_span> call [1] [#1] [#3] [#5] [#6] [#7]
    #<y> = #<_value>
    #<ywidth> = #3042
  o110 endif
  o120 if [#4 EQ 1]
    o<probe_span> call [0] [#1] [#2] [#5] [#6] [#7]
    #<x> = #<_value>
    #<xwidth> = #3042
  o120 endif

  (The size shows if something else was probed)
  o190 if [[#2 GT 0 AND ABS[#<xwidth> - #2] GT 2 * #3018] OR [#3 GT 0 AND ABS[#<ywidth> - #3] GT 2 * #3018]]
    (ABORT,The measured size is far from the expected size. Check it and the start)
  o190 endif

  o200 if [#2 GT 0]
    (PRINT,PROBE:X_CENTRE=#<x>)
    (PRINT,PROBE:X_WIDTH=#<xwidth>)
  o200 endif
  o210 if [#3 GT 0]
    (PRINT,PROBE:Y_CENTRE=#<y>)
    (PRINT,PROBE:Y_WIDTH=#<ywidth>)
  o210 endif
  o220 if [#4 EQ 1]
    #<diameter> = [[#<xwidth> + #<ywidth>] / 2]
    (PRINT,PROBE:DIAMETER=#<diameter>)
  o220 endif

  #1001 = #<xwidth>
  #1003 = #<ywidth>
  #3043 = #<x>
  #3044 = #<y>

o<probe_centre> endsub
`;
