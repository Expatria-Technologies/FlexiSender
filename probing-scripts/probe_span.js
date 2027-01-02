PRB_DEFAULTS['probe_span.macro'] = String.raw`(Probe both sides of a feature along one axis and move to its centre)
(#1 = axis: 0 X, 1 Y)
(#2 = 0 outside, for a boss or ridge. 1 inside, for a pocket or valley)
(#3 = expected width)
(#4 = clearance plane Z)
(#5 = probing depth Z)
(#6 = Z of the top, for outside)
(Start over or in the feature, at best near its centre: outside at the)
(clearance plane, inside at depth)
(Returns the centre. The width is left in #3042)
o<probe_span> sub

  #<axis> = #1
  #<inside> = #2
  #<width> = #3
  #<zclear> = #4
  #<zdeep> = #5
  #<half> = [#3040 / 2]

  G4 P0
  #<x> = #5420
  #<y> = #5421
  #<home> = #[5420 + #<axis>]

  #<side> = -1
  o200 while [#<side> LE 1]
    G4 P0
    #<from> = #[5420 + #<axis>]

    o210 if [#<inside> EQ 1]
      (Travel at the traverse rate until the step off width from where the wall)
      (is expected. That is counted from the first wall for the second one)
      o220 if [#<side> LT 0]
        #<target> = [#<home> - #<width> / 2 + #<half> + #3023]
        #<limit> = [#<home> - #<width> - #3018]
      o220 else
        #<target> = [#<low> + #<width> - 2 * #<half> - #3023]
        #<limit> = [#<low> + #<width> - 2 * #<half> + #3018]
      o220 endif
      #<distance> = [[#<limit> - #<from>] * #<side>]
      o230 if [#<distance> LT #3018]
        #<distance> = #3018
      o230 endif
      o<probe_touch> call [#<axis>] [#<side>] [#<distance>] [[#<target> - #<from>] * #<side>]
      #<hit> = #<_value>
    o210 else
      (The second side is counted from the first one)
      o270 if [#<side> LT 0]
        #<target> = [#<home> - #<width> / 2 - #<half> - #3023]
        #<distance> = [#<width> / 2 + #3023 + #3018]
      o270 else
        #<target> = [#<low> + #<width> + 2 * #<half> + #3023]
        #<distance> = [#<width> + #3023 + #3018]
      o270 endif
      o280 if [#<axis> EQ 0]
        #<x> = #<target>
      o280 else
        #<y> = #<target>
      o280 endif
      o<probe_goto> call [#<x>] [#<y>] [#<zclear>] [#3017]
      o<probe_lower> call [#<axis>] [#<side>] [#<zclear>] [#<zdeep>] [#6] [#<width> / 2 + #3023]
      G4 P0
      #<distance> = [#<distance> + ABS[#[5420 + #<axis>] - #<target>]]
      o<probe_touch> call [#<axis>] [0 - #<side>] [#<distance>]
      #<hit> = #<_value>
      (Straight up from the backed off position)
      G4 P0
      o<probe_goto> call [#5420] [#5421] [#<zclear>] [#3017]
    o210 endif

    o290 if [#<side> LT 0]
      #<low> = #<hit>
    o290 else
      #<high> = #<hit>
    o290 endif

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
