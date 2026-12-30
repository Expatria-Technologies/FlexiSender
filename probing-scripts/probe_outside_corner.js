PRB_DEFAULTS['probe_outside_corner.macro'] = String.raw`(Probe the top and two outer faces at a corner, and set X0 Y0 Z0 there)
(#1 = -1 for a left corner, 1 for a right corner)
(#2 = -1 for a front corner, 1 for a back corner)
(Start over the stock, within the step off width of both edges)
o<probe_outside_corner> sub
  M73
  G21 G90 G94
  #<sx> = #1
  #<sy> = #2
  o<probe_begin> call [1]

  G4 P0
  #<x> = #5420
  #<y> = #5421
  #<step> = [#3023 + #3040 / 2]

  o<probe_touch> call [2] [-1] [#3020]
  #<z> = #<_value>
  (PRINT,PROBE:Z=#<z>)
  #<zclear> = [#<z> + #3021]
  #<zdeep> = [#<z> - #3040 - #3022]

  (X face)
  o<probe_goto> call [#<x> + #<sx> * #<step>] [#<y>] [#<zclear>] [#3017]
  o<probe_goto> call [#<x> + #<sx> * #<step>] [#<y>] [#<zdeep>] [#3016]
  o<probe_touch> call [0] [0 - #<sx>] [#3018 + #3023]
  #<xedge> = [#<_value> - #<sx> * #3041]
  (PRINT,PROBE:X=#<xedge>)
  G4 P0
  o<probe_goto> call [#5420] [#5421] [#<zclear>] [#3017]

  (Y face)
  o<probe_goto> call [#<x>] [#<y> + #<sy> * #<step>] [#<zclear>] [#3017]
  o<probe_goto> call [#<x>] [#<y> + #<sy> * #<step>] [#<zdeep>] [#3016]
  o<probe_touch> call [1] [0 - #<sy>] [#3018 + #3023]
  #<yedge> = [#<_value> - #<sy> * #3041]
  (PRINT,PROBE:Y=#<yedge>)
  G4 P0
  o<probe_goto> call [#5420] [#5421] [#<zclear>] [#3017]

  o<probe_goto> call [#<xedge>] [#<yedge>] [#<zclear>] [#3017]

  o<probe_zero> call [#<xedge>] [#<yedge>] [#<z>]

o<probe_outside_corner> endsub
`;
