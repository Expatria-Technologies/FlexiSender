PRB_DEFAULTS['probe_zero.macro'] = String.raw`(Move the zero of the active WCS to a probed position, unless only measuring)
(#1 = X, #2 = Y, #3 = Z, all in the active WCS. An axis with 0 keeps its zero)
(The offsets are in machine directions, so a rotated WCS needs X and Y turned)
o<probe_zero> sub

  o100 if [#3030 EQ 0]
    #<angle> = #[5210 + 20 * #5220]
    #<x> = [#1 * COS[#<angle>] - #2 * SIN[#<angle>]]
    #<y> = [#1 * SIN[#<angle>] + #2 * COS[#<angle>]]
    G10 L2 P[#5220] X[#<x> + #[5201 + 20 * #5220]] Y[#<y> + #[5202 + 20 * #5220]] Z[#3 + #[5203 + 20 * #5220]]
  o100 endif

o<probe_zero> endsub
`;
