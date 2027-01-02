PRB_DEFAULTS['probe_boss.macro'] = String.raw`(Find the centre and size of a boss or ridge, and set X0 Y0 Z0)
(#1 = expected X width, 0 to skip X)
(#2 = expected Y width, 0 to skip Y)
(#3 = 1 for a round boss)
(Start over the boss, within the maximum Z distance. The nearer to the centre)
(the better: from further away, it has to step outwards to get down)
o<probe_boss> sub
  M73
  G21 G90 G94
  #<wx> = #1
  #<wy> = #2
  #<round> = #3
  o<probe_begin> call [1]

  o<probe_touch> call [2] [-1] [#3020]
  #<z> = #<_value>
  (PRINT,PROBE:Z=#<z>)

  (probe_centre only measures here. Older versions of it set the zero themselves)
  #<mode> = #3030
  #3030 = 1
  #3043 = 99999
  o<probe_centre> call [0] [#<wx>] [#<wy>] [#<round>] [#<z> + #3021] [#<z> - #3040 - #3022] [#<z>]
  #3030 = #<mode>
  o90 if [#3043 GT 90000]
    (ABORT,probe_centre.macro is an older version. Update the scripts)
  o90 endif

  o<probe_zero> call [#3043] [#3044] [#<z>]

o<probe_boss> endsub
`;
