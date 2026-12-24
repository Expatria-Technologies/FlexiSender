PRB_DEFAULTS['probe_z.macro'] = String.raw`(Probe down to a surface and set Z0 on it)
(Start above the surface, within the maximum Z distance)
o<probe_z> sub
  M73
  G21 G90 G94
  o<probe_begin> call

  o<probe_touch> call [2] [-1] [#3020]
  #<z> = #<_value>
  (PRINT,PROBE:Z=#<z>)

  o100 if [#3030 EQ 0]
    G10 L2 P[#5220] Z[#<z> + #[5203 + 20 * #5220]]
  o100 endif

o<probe_z> endsub
`;
