PRB_DEFAULTS['probe_edge.macro'] = String.raw`(Probe one vertical face and set X0 or Y0 on it)
(#1 = axis: 0 X, 1 Y)
(#2 = direction to probe in: 1 or -1)
(#3 = 1 to find the top first and set Z0 as well. Start over the stock)
(     within the step off width of the edge)
(     0 to probe sideways from the current position)
o<probe_edge> sub
  M73
  G21 G90 G94
  #<axis> = #1
  #<dir> = #2
  #<top> = #3
  o<probe_begin> call

  G4 P0
  #<x> = #5420
  #<y> = #5421

  o100 if [#<top> EQ 1]
    o<probe_touch> call [2] [-1] [#3020]
    #<z> = #<_value>
    (PRINT,PROBE:Z=#<z>)
    #<zclear> = [#<z> + #3021]
    #<zdeep> = [#<z> - #3040 - #3022]

    o110 if [#<axis> EQ 0]
      #<x> = [#<x> - #<dir> * [#3023 + #3040 / 2]]
    o110 else
      #<y> = [#<y> - #<dir> * [#3023 + #3040 / 2]]
    o110 endif
    o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]
    o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3016]
  o100 endif

  o<probe_touch> call [#<axis>] [#<dir>] [#3018 + #<top> * #3023]
  #<edge> = [#<_value> + #<dir> * #3041]

  o200 if [#<axis> EQ 0]
    (PRINT,PROBE:X=#<edge>)
    #<x> = #<edge>
  o200 else
    (PRINT,PROBE:Y=#<edge>)
    #<y> = #<edge>
  o200 endif

  o210 if [#<top> EQ 1]
    G4 P0
    o<probe_goto> call [#5420] [#5421] [#<zclear>] [#3017]
    o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]
  o210 endif

  o300 if [#3030 EQ 0]
    o310 if [#<axis> EQ 0]
      G10 L2 P[#5220] X[#<edge> + #[5201 + 20 * #5220]]
    o310 else
      G10 L2 P[#5220] Y[#<edge> + #[5202 + 20 * #5220]]
    o310 endif
    o320 if [#<top> EQ 1]
      G10 L2 P[#5220] Z[#<z> + #[5203 + 20 * #5220]]
    o320 endif
  o300 endif

o<probe_edge> endsub
`;
