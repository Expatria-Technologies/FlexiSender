PRB_DEFAULTS['probe_boss.macro'] = String.raw`(Find the centre and size of a boss or ridge, and set X0 Y0 Z0)
(#1 = expected X width, 0 to skip X)
(#2 = expected Y width, 0 to skip Y)
(#3 = 1 for a round boss)
(Start over the centre, within the maximum Z distance)
o<probe_boss> sub
  M73
  G21 G90 G94
  #<wx> = #1
  #<wy> = #2
  #<round> = #3
  o<probe_begin> call

  o<probe_touch> call [2] [-1] [#3020]
  #<z> = #<_value>
  (PRINT,PROBE:Z=#<z>)

  o<probe_centre> call [0] [#<wx>] [#<wy>] [#<round>] [#<z> + #3021] [#<z> - #3040 - #3022]

  o100 if [#3030 EQ 0]
    G10 L2 P[#5220] Z[#<z> + #[5203 + 20 * #5220]]
  o100 endif

o<probe_boss> endsub
`;
