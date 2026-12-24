PRB_DEFAULTS['probe_span.macro'] = String.raw`(Probe both sides of a feature along one axis and move to its centre)
(#1 = axis: 0 X, 1 Y)
(#2 = 0 outside, for a boss or ridge. 1 inside, for a pocket or valley)
(#3 = expected width)
(#4 = clearance plane Z)
(#5 = probing depth Z)
(Start near the centre: outside at the clearance plane, inside at depth)
(Returns the centre. The width is left in #3042)
o<probe_span> sub

  #<axis> = #1
  #<inside> = #2
  #<zclear> = #4
  #<zdeep> = #5

  G4 P0
  #<x> = #5420
  #<y> = #5421
  #<home> = #[5420 + #<axis>]

  o100 if [#<inside> EQ 1]
    (Travel at the traverse rate until the step off width from the wall)
    #<reach> = [#3 / 2 - #3040 / 2 - #3023]
    o110 if [#<reach> LT 0]
      #<reach> = 0
    o110 endif
    #<distance> = [#3 / 2 - #<reach> + #3018]
  o100 else
    #<reach> = [#3 / 2 + #3040 / 2 + #3023]
    #<distance> = [#3023 + #3018]
  o100 endif

  #<side> = -1
  o200 while [#<side> LE 1]

    #<target> = [#<home> + #<side> * #<reach>]
    o210 if [#<axis> EQ 0]
      #<x> = #<target>
    o210 else
      #<y> = #<target>
    o210 endif

    o220 if [#<inside> EQ 1]
      o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3017]
      o<probe_touch> call [#<axis>] [#<side>] [#<distance>]
      #<hit> = #<_value>
    o220 else
      o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]
      o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3016]
      o<probe_touch> call [#<axis>] [0 - #<side>] [#<distance>]
      #<hit> = #<_value>
      (Straight up from the backed off position)
      G4 P0
      o<probe_goto> call [#5420] [#5421] [#<zclear>] [#3017]
    o220 endif

    o230 if [#<side> LT 0]
      #<low> = #<hit>
    o230 else
      #<high> = #<hit>
    o230 endif

    #<side> = [#<side> + 2]
  o200 endwhile

  #<centre> = [[#<low> + #<high>] / 2]
  o300 if [#<axis> EQ 0]
    #<x> = #<centre>
  o300 else
    #<y> = #<centre>
  o300 endif

  o310 if [#<inside> EQ 1]
    #3042 = [#<high> - #<low> + 2 * #3041]
    o<probe_goto> call [#<x>] [#<y>] [#<zdeep>] [#3017]
  o310 else
    #3042 = [#<high> - #<low> - 2 * #3041]
    o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]
  o310 endif

o<probe_span> endsub [#<centre>]
`;
