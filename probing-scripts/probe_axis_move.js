PRB_DEFAULTS['probe_axis_move.macro'] = String.raw`(Move one axis to an absolute position in the active WCS)
(#1 = axis: 0 X, 1 Y, 2 Z)
(#2 = target)
(#3 = feed rate)
(#4 = 1 to stop on contact, 0 for a plain feed move)
o<probe_axis_move> sub

  G90
  o100 if [#4 EQ 1]
    o110 if [#1 EQ 0]
      G38.3 X[#2] F[#3]
    o110 elseif [#1 EQ 1]
      G38.3 Y[#2] F[#3]
    o110 else
      G38.3 Z[#2] F[#3]
    o110 endif
  o100 else
    o120 if [#1 EQ 0]
      G1 X[#2] F[#3]
    o120 elseif [#1 EQ 1]
      G1 Y[#2] F[#3]
    o120 else
      G1 Z[#2] F[#3]
    o120 endif
  o100 endif

o<probe_axis_move> endsub
`;
