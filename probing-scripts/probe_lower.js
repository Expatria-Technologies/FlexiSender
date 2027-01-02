PRB_DEFAULTS['probe_lower.macro'] = String.raw`(Go down beside a feature, for a start that was not over its centre)
(When the tip lands on the top again, it steps further in the same direction)
(#1 = axis to step along: 0 X, 1 Y)
(#2 = direction to step in: 1 or -1)
(#3 = clearance plane Z, where the tip is now)
(#4 = probing depth Z)
(#5 = Z of the top)
(#6 = how far it may step in all)
o<probe_lower> sub

  #<axis> = #1
  #<moved> = 0
  #<down> = 0
  o100 while [#<down> EQ 0]
    o<probe_axis_move> call [2] [#4] [#3016] [1]
    o110 if [#5070 EQ 0]
      #<down> = 1
    o110 else
      #<contact> = [#5063 - #5403 - #5213]
      G1 Z[#3] F[#3016]
      G4 P0
      (Anything that is not level with the top is a clamp or the like)
      o120 if [ABS[#<contact> - #5] GT 0.5]
        (ABORT,Unexpected contact on the way down)
      o120 endif
      #<moved> = [#<moved> + #3023 + #3040 / 2]
      o130 if [#<moved> GT #6]
        (ABORT,Could not get down beside the feature. Check its size and the start)
      o130 endif
      #<x> = #5420
      #<y> = #5421
      o140 if [#<axis> EQ 0]
        #<x> = [#<x> + #2 * [#3023 + #3040 / 2]]
      o140 else
        #<y> = [#<y> + #2 * [#3023 + #3040 / 2]]
      o140 endif
      o<probe_goto> call [#<x>] [#<y>] [#3] [#3017]
    o110 endif
  o100 endwhile

o<probe_lower> endsub
`;
