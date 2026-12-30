PRB_DEFAULTS['probe_z.macro'] = String.raw`(Probe down to a surface and set Z0 on it)
(Start above the surface, within the maximum Z distance)
o<probe_z> sub
  M73
  G21 G90 G94
  o<probe_begin> call [1]

  o<probe_touch> call [2] [-1] [#3020]
  #<z> = #<_value>
  (PRINT,PROBE:Z=#<z>)

  o<probe_zero> call [0] [0] [#<z>]

o<probe_z> endsub
`;
