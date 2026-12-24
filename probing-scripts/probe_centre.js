PRB_DEFAULTS['probe_centre.macro'] = String.raw`(Shared by probe_boss and probe_pocket: probe X, then Y, and set X0 Y0)
(#1 = 0 outside, 1 inside)
(#2 = expected X width, 0 to skip X)
(#3 = expected Y width, 0 to skip Y)
(#4 = 1 for a round feature, which probes X again through the true centre)
(#5 = clearance plane Z)
(#6 = probing depth Z)
o<probe_centre> sub

  #<xwidth> = 0
  #<ywidth> = 0

  o100 if [#2 GT 0]
    o<probe_span> call [0] [#1] [#2] [#5] [#6]
    #<x> = #<_value>
    #<xwidth> = #3042
  o100 endif
  o110 if [#3 GT 0]
    o<probe_span> call [1] [#1] [#3] [#5] [#6]
    #<y> = #<_value>
    #<ywidth> = #3042
  o110 endif
  o120 if [#4 EQ 1]
    o<probe_span> call [0] [#1] [#2] [#5] [#6]
    #<x> = #<_value>
    #<xwidth> = #3042
  o120 endif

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

  o300 if [#3030 EQ 0]
    o310 if [#2 GT 0]
      G10 L2 P[#5220] X[#<x> + #[5201 + 20 * #5220]]
    o310 endif
    o320 if [#3 GT 0]
      G10 L2 P[#5220] Y[#<y> + #[5202 + 20 * #5220]]
    o320 endif
  o300 endif

o<probe_centre> endsub
`;
