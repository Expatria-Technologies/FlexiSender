PRB_DEFAULTS['probe_pocket.macro'] = String.raw`(Find the centre and size of a pocket or valley, and set X0 Y0)
(#1 = expected X width, 0 to skip X)
(#2 = expected Y width, 0 to skip Y)
(#3 = 1 for a round pocket)
(#4 = 1 to start in the pocket near the centre, at probing depth)
(     0 to start over the wall: the left wall, or the front wall when)
(     X is skipped. This finds the top and sets Z0 as well)
o<probe_pocket> sub
  M73
  G21 G90 G94
  #<wx> = #1
  #<wy> = #2
  #<round> = #3
  #<inside> = #4
  o<probe_begin> call [1]

  G4 P0
  #<x> = #5420
  #<y> = #5421
  #<zclear> = #5422
  #<zdeep> = #5422
  #<z> = 0

  o100 if [#<inside> EQ 0]
    o<probe_touch> call [2] [-1] [#3020]
    #<z> = #<_value>
    (PRINT,PROBE:Z=#<z>)
    #<zclear> = [#<z> + #3021]
    #<zdeep> = [#<z> - #3040 - #3022]

    (Step into the pocket, find the first wall, then go to the middle)
    #<step> = [#3023 + #3040 / 2]
    o110 if [#<wx> GT 0]
      #<x> = [#<x> + #<step>]
    o110 else
      #<y> = [#<y> + #<step>]
    o110 endif
    o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]
    o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3016]
    o120 if [#<wx> GT 0]
      o<probe_touch> call [0] [-1] [#3018 + #3023]
      #<x> = [#<_value> - #3041 + #<wx> / 2]
    o120 else
      o<probe_touch> call [1] [-1] [#3018 + #3023]
      #<y> = [#<_value> - #3041 + #<wy> / 2]
    o120 endif
    o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3017]
  o100 endif

  (probe_centre only measures here. Older versions of it set the zero themselves)
  #<mode> = #3030
  #3030 = 1
  #3043 = 99999
  o<probe_centre> call [1] [#<wx>] [#<wy>] [#<round>] [#<zclear>] [#<zdeep>]
  #3030 = #<mode>
  o190 if [#3043 GT 90000]
    (ABORT,probe_centre.macro is an older version. Update the scripts)
  o190 endif

  o200 if [#<inside> EQ 0]
    G4 P0
    o<probe_goto> call [#5420] [#5421] [#<zclear>] [#3017]
  o200 endif
  o<probe_zero> call [#3043] [#3044] [#<z>]

o<probe_pocket> endsub
`;
