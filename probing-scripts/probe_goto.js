PRB_DEFAULTS['probe_goto.macro'] = String.raw`(Protected move to an absolute position in the active WCS)
(If the probe touches something on the way, it backs up and aborts)
(#1 = X, #2 = Y, #3 = Z, #4 = feed rate)
o<probe_goto> sub

  (Wait for motion to end, so that the position read is the real one)
  G4 P0
  #<x> = #5420
  #<y> = #5421
  #<z> = #5422

  o100 if [ABS[#1 - #<x>] GT 0.005 OR ABS[#2 - #<y>] GT 0.005 OR ABS[#3 - #<z>] GT 0.005]
    G90
    G38.3 X[#1] Y[#2] Z[#3] F[#4]
    o110 if [#5070 EQ 1]
      G1 X[#<x>] Y[#<y>] Z[#<z>] F[#3016]
      G4 P0
      (ABORT,Unexpected contact during a positioning move)
    o110 endif
  o100 endif

o<probe_goto> endsub
`;
