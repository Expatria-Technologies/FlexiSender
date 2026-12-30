PRB_DEFAULTS['probe_touch.macro'] = String.raw`(Touch a surface along one axis: fast, back off, then slow)
(#1 = axis: 0 X, 1 Y, 2 Z)
(#2 = direction: 1 or -1)
(#3 = maximum distance)
(Returns the contact position of the tip in the active WCS. For X and Y this)
(is the tip centre. The probe is left backed off from the surface)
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

  (Fast touch)
  o<probe_axis_move> call [#<axis>] [#<start> + #<dir> * #3] [#3016] [1]
  o110 if [#5070 EQ 0]
    o<probe_axis_move> call [#<axis>] [#<start>] [#3017] [0]
    G4 P0
    (ABORT,No contact within the maximum distance)
  o110 endif

  (#5061 to #5063 leave out the tool length and G92 offsets)
  #<contact> = [#[5061 + #<axis>] - #<offset> - #[5211 + #<axis>]]
  o<probe_axis_move> call [#<axis>] [#<contact> - #<dir> * #<clearance>] [#3017] [0]

  (Slow touch, skipped when the slow feed rate is 0)
  o120 if [#3015 GT 0]
    o<probe_axis_move> call [#<axis>] [#<contact> + #<dir> * #<clearance>] [#3015] [1]
    o130 if [#5070 EQ 0]
      (ABORT,Slow probe made no contact)
    o130 endif
    #<contact> = [#[5061 + #<axis>] - #<offset> - #[5211 + #<axis>]]
    o<probe_axis_move> call [#<axis>] [#<contact> - #<dir> * #<clearance>] [#3017] [0]
  o120 endif

o<probe_touch> endsub [#<contact>]
`;
