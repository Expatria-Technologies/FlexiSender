PRB_DEFAULTS['probe_touch.macro'] = String.raw`(Touch a surface along one axis: fast, back off, then slow)
(#1 = axis: 0 X, 1 Y, 2 Z)
(#2 = direction: 1 or -1)
(#3 = maximum distance)
(#4 = part of that to go at the traverse rate first, 0 or left out for none)
(Returns the contact position of the tip in the active WCS. For X and Y this)
(is the tip centre. The probe is left backed off from the surface, in the)
(middle when there is less room than the clearance)
o<probe_touch> sub

  #<axis> = #1
  #<dir> = #2

  #<clearance> = #3019
  o100 if [#<axis> EQ 2]
    #<clearance> = #3021
  o100 endif

  (The tool offset is in machine directions, so turn it for a rotated WCS)
  #<angle> = #[5210 + 20 * #5220]
  #<offset> = #[5401 + #<axis>]
  o90 if [#<axis> EQ 0]
    #<offset> = [#5401 * COS[#<angle>] + #5402 * SIN[#<angle>]]
  o90 elseif [#<axis> EQ 1]
    #<offset> = [#5402 * COS[#<angle>] - #5401 * SIN[#<angle>]]
  o90 endif

  G4 P0
  #<start> = #[5420 + #<axis>]

  (First at the traverse rate if asked to, then the fast touch)
  #<travel> = 0
  o105 if [#4 GT 0.005]
    #<travel> = 1
  o105 endif
  #<found> = 0
  o110 while [#<found> EQ 0]
    o112 if [#<travel> EQ 1]
      o<probe_axis_move> call [#<axis>] [#<start> + #<dir> * #4] [#3017] [1]
    o112 else
      o<probe_axis_move> call [#<axis>] [#<start> + #<dir> * #3] [#3016] [1]
    o112 endif
    o114 if [#5070 EQ 1]
      (#5061 to #5063 leave out the tool length and G92 offsets)
      #<contact> = [#[5061 + #<axis>] - #<offset> - #[5211 + #<axis>]]
      #<back> = [#<contact> - #<dir> * #<clearance>]
      o115 if [[#<back> - #<start>] * #<dir> GE 0]
        o<probe_axis_move> call [#<axis>] [#<back>] [#3017] [0]
      o115 else
        (Past the start, the way back is not known to be free. A narrow slot has)
        (its other wall there)
        o<probe_axis_move> call [#<axis>] [#<start>] [#3017] [0]
        G4 P0
        o<probe_axis_move> call [#<axis>] [#<back>] [#3016] [1]
        o116 if [#5070 EQ 1]
          #<back> = [[#<contact> + #[5061 + #<axis>] - #<offset> - #[5211 + #<axis>]] / 2]
          o<probe_axis_move> call [#<axis>] [#<back>] [#3017] [0]
        o116 endif
      o115 endif
      (A contact at the traverse rate is only good enough to start the fast touch)
      #<found> = [1 - #<travel>]
    o114 elseif [#<travel> EQ 0]
      o<probe_axis_move> call [#<axis>] [#<start>] [#3017] [0]
      G4 P0
      (ABORT,No contact within the maximum distance)
    o114 endif
    #<travel> = 0
  o110 endwhile

  (Slow touch, skipped when the slow feed rate is 0)
  o120 if [#3015 GT 0]
    o<probe_axis_move> call [#<axis>] [#<contact> + #<dir> * #<clearance>] [#3015] [1]
    o130 if [#5070 EQ 0]
      (ABORT,Slow probe made no contact)
    o130 endif
    #<contact> = [#[5061 + #<axis>] - #<offset> - #[5211 + #<axis>]]
    o<probe_axis_move> call [#<axis>] [#<back>] [#3017] [0]
  o120 endif

o<probe_touch> endsub [#<contact>]
`;
