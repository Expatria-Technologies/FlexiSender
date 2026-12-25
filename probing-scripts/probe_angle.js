PRB_DEFAULTS['probe_angle.macro'] = String.raw`(Probe two points along an outer edge to find its angle)
(#1 = axis to probe in: 0 X, 1 Y)
(#2 = direction to probe in: 1 or -1)
(Start over the stock, within the step off width of the edge. The second)
(point is the edge width away, in the plus direction of the other axis)
(The angle is counter-clockwise, and 0 when the edge is square to the machine)
o<probe_angle> sub
  M73
  G21 G90 G94
  #<axis> = #1
  #<dir> = #2

  o100 if [#3024 LE 0]
    (ABORT,Edge width must be greater than 0)
  o100 endif

  (Rotation from an earlier run is cleared before measuring)
  o110 if [#3030 EQ 0 AND #3031 EQ 1]
    G10 L2 P[#5220] R0
  o110 endif
  o<probe_begin> call

  G4 P0
  #<x> = #5420
  #<y> = #5421

  o<probe_touch> call [2] [-1] [#3020]
  #<z> = #<_value>
  (PRINT,PROBE:Z=#<z>)
  #<zclear> = [#<z> + #3021]
  #<zdeep> = [#<z> - #3040 - #3022]
  #<step> = [#3023 + #3040 / 2]

  o120 if [#<axis> EQ 0]
    #<x> = [#<x> - #<dir> * #<step>]
  o120 else
    #<y> = [#<y> - #<dir> * #<step>]
  o120 endif
  o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]
  o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3016]
  o<probe_touch> call [#<axis>] [#<dir>] [#3018 + #3023]
  #<first> = #<_value>

  (Back away by the max XY distance, then along the edge at depth. The room)
  (is needed when the stock is turned so that the edge comes closer)
  o130 if [#<axis> EQ 0]
    #<x> = [#<first> - #<dir> * #3018]
    o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3017]
    o<probe_goto> call [#<x>] [#<y> + #3024] [#<zdeep>] [#3017]
  o130 else
    #<y> = [#<first> - #<dir> * #3018]
    o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3017]
    o<probe_goto> call [#<x> + #3024] [#<y>] [#<zdeep>] [#3017]
  o130 endif
  o<probe_touch> call [#<axis>] [#<dir>] [2 * #3018]
  #<delta> = [#<_value> - #<first>]
  G4 P0
  o<probe_goto> call [#5420] [#5421] [#<zclear>] [#3017]

  #<angle> = [ATAN[#<delta>]/[#3024]]
  (The tip touches square to the edge, not along the axis)
  #<edge> = [#<first> + #<dir> * #3041 / COS[#<angle>]]

  o140 if [#<axis> EQ 0]
    #<angle> = [0 - #<angle>]
    #<x> = #<edge>
    (PRINT,PROBE:X=#<edge>)
  o140 else
    #<y> = #<edge>
    (PRINT,PROBE:Y=#<edge>)
  o140 endif
  (PRINT,PROBE:EDGE_DELTA=#<delta>)
  (PRINT,PROBE:EDGE_ANGLE=#<angle>)

  o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]

  o200 if [#3030 EQ 0]
    o210 if [#3031 EQ 1]
      (Origin on the first point, with the axes turned to follow the edge)
      (G92 turns with the axes, which would move the origin. This makes up for it)
      #<gx> = [#5211 - #5211 * COS[#<angle>] + #5212 * SIN[#<angle>]]
      #<gy> = [#5212 - #5211 * SIN[#<angle>] - #5212 * COS[#<angle>]]
      G10 L2 P[#5220] X[#<x> + #[5201 + 20 * #5220] + #<gx>] Y[#<y> + #[5202 + 20 * #5220] + #<gy>] Z[#<z> + #[5203 + 20 * #5220]] R[#<angle>]
    o210 elseif [#<axis> EQ 0]
      G10 L2 P[#5220] X[#<x> + #[5201 + 20 * #5220]] Z[#<z> + #[5203 + 20 * #5220]]
    o210 else
      G10 L2 P[#5220] Y[#<y> + #[5202 + 20 * #5220]] Z[#<z> + #[5203 + 20 * #5220]]
    o210 endif
  o200 endif

o<probe_angle> endsub
`;
