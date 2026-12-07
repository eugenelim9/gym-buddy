// Edit this file to change exercises, targets, set counts or videos. No other code needs touching.
// kind: machine | body | dumbbell | timed
// start = starting weight in kg (guess; she adjusts on day 1 and the app remembers)
// step  = kg per +/- tap.  sets12 = sets in weeks 1-2, sets3 = sets from week 3.
// lo/hi = rep range (hi = "ready to go up" number). secs = hold time for timed moves.
// video = YouTube video id (leave "" to show a search link instead).
// each = true if the move is done per side / per arm.
window.PROGRAM = {
  cues: {
    machine: "Hold the handles loosely. Don't squeeze.",
    pull: "Stop when your elbows reach about 90°.",
    plank: "Don't lean on the inner elbow."
  },
  ex: {
    bike:      {video:"JjuH3j6ydsA", name:"Stationary bike", kind:"timed", how:"Easy pace. Keep your hands off the bars.", mins:5, sets12:1, sets3:1},
    wristup:   {video:"9B-c6lx5k9A", name:"Wrist hold, back of hand up", kind:"timed", how:"Forearm on thigh, palm down. Press the back of your hand up into your other hand at half effort. No movement.", secs:30, each:true, sets12:3, sets3:3},
    wristdown: {video:"RYU_4laFcF4", name:"Wrist hold, palm up", kind:"timed", how:"Same thing, palm up.", secs:30, each:true, sets12:3, sets3:3},

    legpress:  {video:"p5dCqF7wWUw", name:"Leg press", kind:"machine", how:"Feet hip-width, middle of the platform. Lower until knees are about 90°. Keep your tailbone on the pad.", start:22.5, step:2.5, lo:10, hi:12, sets12:2, sets3:3, sets7:4, cue:"machine"},
    row:       {video:"WqGbWExAimk", name:"Chest-supported row", kind:"machine", how:"Chest on the pad. Pull toward your ribs and squeeze your shoulder blades.", start:10, step:2.5, lo:10, hi:12, sets12:2, sets3:3, sets7:4, cue:"machine pull"},
    legcurl:   {video:"G5iP_YcDQdE", name:"Seated leg curl", kind:"machine", how:"Pad behind your ankles. Curl heels down and back, then take 3 seconds to return.", start:10, step:2.5, lo:12, hi:12, sets12:2, sets3:2, cue:"machine"},
    bridge:    {video:"PhTDzR0TpZs", name:"Glute bridge", kind:"body", how:"On the floor, knees bent. Lift hips to a straight line and squeeze for 2 seconds.", lo:12, hi:12, sets12:2, sets3:3},
    deadbug:   {video:"JrcoGEZn6L4", name:"Dead bug", kind:"body", how:"On your back, arms up, knees at 90°. Slowly lower the opposite arm and leg. Keep your low back flat.", lo:6, hi:6, each:true, sets12:2, sets3:3},

    boxsquat:  {video:"AVOS2JYsgrs", name:"Box squat", kind:"body", how:"Bench behind you. Sit back to touch it, then stand up through your heels. Arms forward.", lo:10, hi:10, sets12:2, sets3:3},
    pulldown:  {video:"JGeRYIZdojU", name:"Lat pulldown", kind:"machine", how:"Close or palms-facing grip. Pull the bar to your upper chest.", start:15, step:2.5, lo:10, hi:12, sets12:2, sets3:3, cue:"machine pull"},
    chestpress:{video:"TPcn7KR7Qqg", name:"Chest press", kind:"machine", how:"Seated. Push from mid-chest with straight wrists. Don't lock out hard.", start:10, step:2.5, lo:12, hi:12, sets12:2, sets3:2, cue:"machine"},
    abduction: {video:"G_8LItOiZ0Q", name:"Hip abduction", kind:"machine", how:"Seated, pads outside your knees. Push apart and pause for 2 seconds.", start:17.5, step:2.5, lo:15, hi:15, sets12:2, sets3:2, cue:"machine"},
    sideplank: {video:"lvpPNjRQONQ", name:"Side plank on knees", kind:"timed", how:"On your forearm, knees bent. Lift hips into a straight line.", secs:20, each:true, sets12:2, sets3:3, cue:"plank", note:"Skip if your right inner elbow tingles."},
    curlup:    {video:"EACLH-6uWUM", name:"Curl-up", kind:"body", how:"One knee bent, hands under your low back. Lift head and shoulders about 2 cm and hold 8 seconds.", lo:5, hi:5, sets12:2, sets3:3},

    hipthrust: {video:"q16w1EZUXj4", name:"Hip thrust", kind:"machine", how:"Back on the pad, belt over hips. Drive up and squeeze for 2 seconds.", start:17.5, step:2.5, lo:10, hi:12, sets12:2, sets3:3, sets7:4, cue:"machine", fallback:"bridge"},
    revpec:    {video:"8iB5-YKcS3g", name:"Reverse pec deck", kind:"machine", how:"Face the pad, arms slightly bent. Sweep the handles back and out.", start:5, step:2.5, lo:12, hi:15, sets12:2, sets3:3, cue:"machine"},
    legext:    {video:"4ZDm5EbiFI8", name:"Leg extension", kind:"machine", how:"Pad on your shins. Straighten your knees, then take 3 seconds to lower.", start:10, step:2.5, lo:12, hi:15, sets12:2, sets3:2, cue:"machine"},
    cablerow:  {video:"lJoozxC0Rns", name:"Seated cable row", kind:"machine", how:"V-handle. Sit tall, pull to your stomach. No rocking.", start:10, step:2.5, lo:12, hi:12, sets12:2, sets3:2, sets7:3, cue:"machine pull"},
    adduction: {video:"CjAVezAggkI", name:"Hip adduction", kind:"machine", how:"Seated, pads inside your knees. Squeeze together slowly.", start:17.5, step:2.5, lo:15, hi:15, sets12:2, sets3:2, cue:"machine"},

    wristext:  {video:"UcwgCTkVvIQ", name:"Wrist extension", kind:"dumbbell", how:"Forearm on thigh, palm down. Lift the back of your hand. 2 seconds up, 3 seconds down.", start:1, step:0.5, lo:15, hi:15, sets12:3, sets3:3},
    wristflex: {video:"nrQIgBFc4P8", name:"Wrist flexion", kind:"dumbbell", how:"Same, palm up. 2 seconds up, 3 seconds down.", start:1, step:0.5, lo:15, hi:15, sets12:3, sets3:3},
    rotation:  {video:"9XVf_yGLXNk", name:"Forearm rotation", kind:"dumbbell", how:"Hold the dumbbell at one end, elbow at your side bent 90°. Turn palm down, then up.", start:1, step:0.5, lo:12, hi:12, sets12:2, sets3:2},
    thumbup:   {video:"uXPceU7jq6A", name:"Thumb-up lift", kind:"dumbbell", how:"Hold the dumbbell at one end, thumb up, forearm resting. Tip the weight up.", start:1, step:0.5, lo:15, hi:15, sets12:2, sets3:2}
  },
  warmup: ["bike", "wristup", "wristdown"],
  finisher: ["wristext", "wristflex", "rotation", "thumbup"],
  days: {
    1: {weekday: 1, name: "Legs and upper back", main: ["legpress", "row", "legcurl", "bridge", "deadbug"]},
    2: {weekday: 3, name: "Hips, lats and chest", main: ["boxsquat", "pulldown", "chestpress", "abduction", "sideplank", "curlup"]},
    3: {weekday: 5, name: "Glutes, rear shoulders and core", main: ["hipthrust", "revpec", "legext", "cablerow", "adduction", "deadbug"]}
  },
  swimDays: [2, 4, 6]
};
