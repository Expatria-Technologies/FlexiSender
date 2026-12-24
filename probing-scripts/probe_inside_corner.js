PRB_DEFAULTS['probe_inside_corner.macro'] = String.raw`(Probe the top and two inner walls at a pocket corner, and set X0 Y0 Z0 there)
(#1 = -1 for a left corner, 1 for a right corner)
(#2 = -1 for a front corner, 1 for a back corner)
(Start over the stock at the corner. The step off width must carry the tip)
(clear into the pocket)
o<probe_inside_corner> sub
  M73
  G21 G90 G94
  #<sx> = #1
  #<sy> = #2
  o<probe_begin> call

  G4 P0
  #<step> = [#3023 + #3040 / 2]
  #<x> = [#5420 - #<sx> * #<step>]
  #<y> = [#5421 - #<sy> * #<step>]

  o<probe_touch> call [2] [-1] [#3020]
  #<z> = #<_value>
  (PRINT,PROBE:Z=#<z>)
  #<zclear> = [#<z> + #3021]
  #<zdeep> = [#<z> - #3040 - #3022]

  o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]
  o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3016]

  o<probe_touch> call [0] [#<sx>] [#3018 + #3023]
  #<xedge> = [#<_value> + #<sx> * #3041]
  (PRINT,PROBE:X=#<xedge>)
  o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3017]

  o<probe_touch> call [1] [#<sy>] [#3018 + #3023]
  #<yedge> = [#<_value> + #<sy> * #3041]
  (PRINT,PROBE:Y=#<yedge>)
  o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3017]

  o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]
  o<probe_goto> call [#<xedge>] [#<yedge>] [#<zclear>] [#3017]

  o100 if [#3030 EQ 0]
    G10 L2 P[#5220] X[#<xedge> + #[5201 + 20 * #5220]] Y[#<yedge> + #[5202 + 20 * #5220]] Z[#<z> + #[5203 + 20 * #5220]]
  o100 endif

o<probe_inside_corner> endsub
`;
