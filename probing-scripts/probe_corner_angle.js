PRB_DEFAULTS['probe_corner_angle.macro'] = String.raw`(Probe the top and an outside corner of turned stock, and find its angle)
(#1 = -1 for a left corner, 1 for a right corner)
(#2 = -1 for a front corner, 1 for a back corner)
(One face is touched once. The other is touched twice, the edge width apart,)
(to find the angle: the front or back face at the front left and back right)
(corners, and the left or right face at the other two)
(Start over the stock, within the step off width of both edges)
(The angle is counter-clockwise, and 0 when the stock is square to the machine)
o<probe_corner_angle> sub
  M73
  G21 G90 G94
  #<sx> = #1
  #<sy> = #2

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
  #<step> = [#3023 + #3040 / 2]

  o<probe_touch> call [2] [-1] [#3020]
  #<z> = #<_value>
  (PRINT,PROBE:Z=#<z>)
  #<zclear> = [#<z> + #3021]
  #<zdeep> = [#<z> - #3040 - #3022]

  (a = axis across the face that gives the angle, b = axis along it)
  o120 if [#<sx> EQ #<sy>]
    #<a> = 1
    #<sa> = #<sy>
    #<sb> = #<sx>
  o120 else
    #<a> = 0
    #<sa> = #<sx>
    #<sb> = #<sy>
  o120 endif

  (One touch on the other face. a_one and b_one are the tip centre)
  o130 if [#<a> EQ 1]
    o<probe_goto> call [#<x> + #<sx> * #<step>] [#<y>] [#<zclear>] [#3017]
    o<probe_goto> call [#<x> + #<sx> * #<step>] [#<y>] [#<zdeep>] [#3016]
    #<a_one> = #<y>
    #<b_start> = #<x>
  o130 else
    o<probe_goto> call [#<x>] [#<y> + #<sy> * #<step>] [#<zclear>] [#3017]
    o<probe_goto> call [#<x>] [#<y> + #<sy> * #<step>] [#<zdeep>] [#3016]
    #<a_one> = #<x>
    #<b_start> = #<y>
  o130 endif
  o<probe_touch> call [1 - #<a>] [0 - #<sb>] [#3018 + #3023]
  #<b_one> = #<_value>
  G4 P0
  o<probe_goto> call [#5420] [#5421] [#<zclear>] [#3017]

  (Two touches on the face that gives the angle, the second away from the corner)
  o140 if [#<a> EQ 1]
    #<y> = [#<y> + #<sy> * #<step>]
  o140 else
    #<x> = [#<x> + #<sx> * #<step>]
  o140 endif
  o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]
  o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3016]
  o<probe_touch> call [#<a>] [0 - #<sa>] [#3018 + #3023]
  #<first> = #<_value>

  (Back away by the max XY distance, then along the face at depth. The room)
  (is needed when the stock is turned so that the face comes closer)
  o150 if [#<a> EQ 1]
    #<y> = [#<first> + #<sa> * #3018]
    o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3017]
    o<probe_goto> call [#<x> - #<sb> * #3024] [#<y>] [#<zdeep>] [#3017]
  o150 else
    #<x> = [#<first> + #<sa> * #3018]
    o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3017]
    o<probe_goto> call [#<x>] [#<y> - #<sb> * #3024] [#<zdeep>] [#3017]
  o150 endif
  o<probe_touch> call [#<a>] [0 - #<sa>] [2 * #3018]
  #<delta> = [[#<first> - #<_value>] * #<sb>]
  G4 P0
  o<probe_goto> call [#5420] [#5421] [#<zclear>] [#3017]

  (The tip touches square to a face, not along the axis)
  #<slope> = [#<delta> / #3024]
  #<radius> = [#3041 / COS[ATAN[#<slope>]/[1]]]
  #<a_face> = [#<first> - #<sa> * #<radius>]
  #<b_face> = [#<b_one> - #<sb> * #<radius>]

  (The corner is where the two faces cross. They are square to each other)
  #<b_edge> = [#<b_face> - #<slope> * [#<a_face> - #<slope> * #<b_start> - #<a_one>]]
  #<b_edge> = [#<b_edge> / [1 + #<slope> * #<slope>]]
  #<a_edge> = [#<a_face> + #<slope> * [#<b_edge> - #<b_start>]]

  #<angle> = [ATAN[#<slope>]/[1]]
  o160 if [#<a> EQ 1]
    #<x> = #<b_edge>
    #<y> = #<a_edge>
  o160 else
    #<x> = #<a_edge>
    #<y> = #<b_edge>
    #<angle> = [0 - #<angle>]
  o160 endif
  (PRINT,PROBE:X=#<x>)
  (PRINT,PROBE:Y=#<y>)
  (PRINT,PROBE:EDGE_DELTA=#<delta>)
  (PRINT,PROBE:EDGE_ANGLE=#<angle>)

  o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]

  o200 if [#3030 EQ 0]
    o210 if [#3031 EQ 1]
      (Origin on the corner, with the axes turned to follow the stock)
      (G92 turns with the axes, which would move the origin. This makes up for it)
      #<gx> = [#5211 - #5211 * COS[#<angle>] + #5212 * SIN[#<angle>]]
      #<gy> = [#5212 - #5211 * SIN[#<angle>] - #5212 * COS[#<angle>]]
      G10 L2 P[#5220] X[#<x> + #[5201 + 20 * #5220] + #<gx>] Y[#<y> + #[5202 + 20 * #5220] + #<gy>] Z[#<z> + #[5203 + 20 * #5220]] R[#<angle>]
    o210 else
      G10 L2 P[#5220] X[#<x> + #[5201 + 20 * #5220]] Y[#<y> + #[5202 + 20 * #5220]] Z[#<z> + #[5203 + 20 * #5220]]
    o210 endif
  o200 endif

o<probe_corner_angle> endsub
`;
