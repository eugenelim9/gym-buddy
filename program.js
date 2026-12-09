// Edit this file to change exercises, targets, set counts or videos. No other code needs touching.
// kind: machine | body | dumbbell | timed
// start = starting weight in kg (guess; she adjusts on day 1 and the app remembers)
// step  = kg per +/- tap.  sets12 = sets in weeks 1-2, sets3 = sets from week 3.
// lo/hi = rep range (hi = "ready to go up" number). secs = hold time for timed moves.
// video = YouTube video id (leave "" to show a search link instead).
// each = true if the move is done per side / per arm.
// find = optional short hint shown under the 'Find it' photo (machines/<id>.jpg + machines/credits.json).
// tempo = optional short speed hint shown as a little pill, e.g. "2s up, 3s down".
// alts  = optional swaps for a busy or missing machine: {exerciseId: "why it is a good swap"}. Only use ids from this file;
//         an alt that is already in today's workout is hidden. Chest press and hip adduction have no safe swap in this plan.
window.PROGRAM = {
  cues: {
    machine: "Hold the handles loosely. Don't squeeze.",
    pull: "Stop when your elbows reach about 90°.",
    plank: "Don't lean on the inner elbow."
  },
  ex: {
    bike:      {video:"JjuH3j6ydsA", name:"Stationary bike", find:"Any stationary bike in the cardio area will do.", kind:"timed", how:"Easy pace. Keep your hands off the bars.", mins:5, sets12:1, sets3:1},
    wristup:   {video:"9B-c6lx5k9A", name:"Wrist hold, back of hand up", find:"Just sit on a bench. No weights needed.", kind:"timed", how:"Forearm on thigh, palm down. Press the back of your hand up into your other hand at half effort. No movement.", secs:30, each:true, sets12:3, sets3:3},
    wristdown: {video:"RYU_4laFcF4", name:"Wrist hold, palm up", find:"Just sit on a bench. No weights needed.", kind:"timed", how:"Same thing, palm up.", secs:30, each:true, sets12:3, sets3:3},

    legpress:  {video:"p5dCqF7wWUw", name:"Leg press", kind:"machine", how:"Feet hip-width, middle of the platform. Lower until knees are about 90°. Keep your tailbone on the pad.", start:22.5, step:2.5, lo:10, hi:12, sets12:2, sets3:3, sets7:4, cue:"machine", alts:{legext:"Works the same front-of-thigh muscles, seated.", boxsquat:"Same sit-and-stand move. No machine needed."}},
    row:       {video:"WqGbWExAimk", name:"Chest-supported row", kind:"machine", how:"Chest on the pad. Pull toward your ribs and squeeze your shoulder blades.", start:10, step:2.5, lo:10, hi:12, sets12:2, sets3:3, sets7:4, cue:"machine pull", alts:{cablerow:"Same pull toward your body, on the cable.", revpec:"Works the same upper back, chest on a pad."}},
    legcurl:   {video:"G5iP_YcDQdE", name:"Seated leg curl", find:"Yours is the seated version. This photo shows the lying one, so look for a seat with a pad behind your ankles.", kind:"machine", how:"Pad behind your ankles. Curl heels down and back, then take 3 seconds to return.", start:10, step:2.5, lo:12, hi:12, sets12:2, sets3:2, cue:"machine", tempo:"3s to return", alts:{bridge:"Works the back of your legs and glutes, on the floor.", hipthrust:"Glutes and the back of your legs, on a machine."}},
    bridge:    {video:"PhTDzR0TpZs", name:"Glute bridge", find:"Find the stretching mat area.", kind:"body", how:"On the floor, knees bent. Lift hips to a straight line and squeeze for 2 seconds.", lo:12, hi:12, sets12:2, sets3:3, tempo:"2s squeeze at the top", alts:{hipthrust:"The same hip lift on a machine, if one is free."}},
    deadbug:   {video:"JrcoGEZn6L4", name:"Dead bug", find:"Find the stretching mat area.", kind:"body", how:"On your back, arms up, knees at 90°. Slowly lower the opposite arm and leg. Keep your low back flat.", lo:6, hi:6, each:true, sets12:2, sets3:3, alts:{curlup:"Gentle core work, also lying on your back."}},

    boxsquat:  {video:"AVOS2JYsgrs", name:"Box squat", find:"Any sturdy flat bench works. Sit back until you touch it.", kind:"body", how:"Bench behind you. Sit back to touch it, then stand up through your heels. Arms forward.", lo:10, hi:10, sets12:2, sets3:3, alts:{legpress:"Same squat move, seated with your back supported.", legext:"Works the front of your thighs, seated."}},
    pulldown:  {video:"JGeRYIZdojU", name:"Lat pulldown", kind:"machine", how:"Close or palms-facing grip. Pull the bar to your upper chest.", start:15, step:2.5, lo:10, hi:12, sets12:2, sets3:3, cue:"machine pull", alts:{row:"Another back pull, with your chest supported.", cablerow:"Another back pull, seated at the cable."}},
    chestpress:{video:"TPcn7KR7Qqg", name:"Chest press", kind:"machine", how:"Seated. Push from mid-chest with straight wrists. Don't lock out hard.", start:10, step:2.5, lo:12, hi:12, sets12:2, sets3:2, cue:"machine"},
    abduction: {video:"G_8LItOiZ0Q", name:"Hip abduction", kind:"machine", how:"Seated, pads outside your knees. Push apart and pause for 2 seconds.", start:17.5, step:2.5, lo:15, hi:15, sets12:2, sets3:2, cue:"machine", tempo:"2s pause out wide", alts:{bridge:"Works your glutes on the floor. No machine needed."}},
    sideplank: {video:"lvpPNjRQONQ", name:"Side plank on knees", find:"Find the stretching mat area.", kind:"timed", how:"On your forearm, knees bent. Lift hips into a straight line.", secs:20, each:true, sets12:2, sets3:3, cue:"plank", note:"Skip if your right inner elbow tingles.", alts:{deadbug:"Core work with no weight on your elbow.", curlup:"Gentle core work lying on your back."}},
    curlup:    {video:"EACLH-6uWUM", name:"Curl-up", find:"Find the stretching mat area.", kind:"body", how:"One knee bent, hands under your low back. Lift head and shoulders about 2 cm and hold 8 seconds.", lo:5, hi:5, sets12:2, sets3:3, tempo:"8s hold each rep", alts:{deadbug:"Gentle core work, also on your back."}},

    hipthrust: {video:"q16w1EZUXj4", name:"Hip thrust", find:"Look for the hip thrust or glute drive machine. If there is none, use a flat bench and the Skip/Swap button.", kind:"machine", how:"Back on the pad, belt over hips. Drive up and squeeze for 2 seconds.", start:17.5, step:2.5, lo:10, hi:12, sets12:2, sets3:3, sets7:4, cue:"machine", tempo:"2s squeeze at the top", alts:{bridge:"The same glute squeeze on the floor. No machine needed."}},
    revpec:    {video:"8iB5-YKcS3g", name:"Reverse pec deck", find:"Look for the pec deck or rear delt machine. This photo shows the pec deck, so face the pad.", kind:"machine", how:"Face the pad, arms slightly bent. Sweep the handles back and out.", start:5, step:2.5, lo:12, hi:15, sets12:2, sets3:3, cue:"machine", alts:{row:"Upper back work with your chest supported.", cablerow:"Upper back work at the cable."}},
    legext:    {video:"4ZDm5EbiFI8", name:"Leg extension", kind:"machine", how:"Pad on your shins. Straighten your knees, then take 3 seconds to lower.", start:10, step:2.5, lo:12, hi:15, sets12:2, sets3:2, cue:"machine", tempo:"3s to lower", alts:{legpress:"Works the front of your thighs too.", boxsquat:"Same muscles, body weight only."}},
    cablerow:  {video:"lJoozxC0Rns", name:"Seated cable row", kind:"machine", how:"V-handle. Sit tall, pull to your stomach. No rocking.", start:10, step:2.5, lo:12, hi:12, sets12:2, sets3:2, sets7:3, cue:"machine pull", alts:{row:"Same pull, with your chest supported.", pulldown:"Another back pull, from above."}},
    adduction: {video:"CjAVezAggkI", name:"Hip adduction", find:"It is usually the same machine as hip abduction, with the pads set inward.", kind:"machine", how:"Seated, pads inside your knees. Squeeze together slowly.", start:17.5, step:2.5, lo:15, hi:15, sets12:2, sets3:2, cue:"machine"},

    wristext:  {video:"UcwgCTkVvIQ", name:"Wrist extension", find:"Grab the lightest pair of dumbbells and sit on a bench.", kind:"dumbbell", how:"Forearm on thigh, palm down. Lift the back of your hand. 2 seconds up, 3 seconds down.", start:1, step:0.5, lo:15, hi:15, sets12:3, sets3:3, tempo:"2s up, 3s down"},
    wristflex: {video:"nrQIgBFc4P8", name:"Wrist flexion", find:"Grab the lightest pair of dumbbells and sit on a bench.", kind:"dumbbell", how:"Same, palm up. 2 seconds up, 3 seconds down.", start:1, step:0.5, lo:15, hi:15, sets12:3, sets3:3, tempo:"2s up, 3s down"},
    rotation:  {video:"9XVf_yGLXNk", name:"Forearm rotation", find:"Grab the lightest pair of dumbbells and sit on a bench.", kind:"dumbbell", how:"Hold the dumbbell at one end, elbow at your side bent 90°. Turn palm down, then up.", start:1, step:0.5, lo:12, hi:12, sets12:2, sets3:2},
    thumbup:   {video:"uXPceU7jq6A", name:"Thumb-up lift", find:"Grab the lightest pair of dumbbells and sit on a bench.", kind:"dumbbell", how:"Hold the dumbbell at one end, thumb up, forearm resting. Tip the weight up.", start:1, step:0.5, lo:15, hi:15, sets12:2, sets3:2}
  },
  warmup: ["bike", "wristup", "wristdown"],
  finisher: ["wristext", "wristflex", "rotation", "thumbup"],
  days: {
    1: {name: "Legs and upper back", main: ["legpress", "row", "legcurl", "bridge", "deadbug", "curlup"]},
    2: {name: "Hips, lats and chest", main: ["boxsquat", "pulldown", "chestpress", "abduction", "sideplank", "curlup"]},
    3: {name: "Glutes, rear shoulders and core", main: ["hipthrust", "revpec", "legext", "cablerow", "adduction", "deadbug", "curlup", "sideplank"]}
  },
  swimDays: [2, 4, 6]
};

// ---- 简体中文 (Simplified Chinese) overlay. The app uses this when S.lang is 'zh'. English above is untouched.
// Same ids as ex/cues/days. Fields: name, find, how, note, tempo, alts (swap reasons). Keep the medical meaning identical to the English.
window.PROGRAM.zh = {
  cues: {
    machine: "手轻轻握住把手，不要用力捏。",
    pull: "手肘弯到大约 90° 就停。",
    plank: "不要把重量压在肘关节内侧。"
  },
  days: {
    1: "腿部和上背部",
    2: "髋部、背阔肌和胸部",
    3: "臀部、后肩和核心"
  },
  ex: {
    bike:      {name:"健身单车", find:"有氧区的任意一台健身单车都可以。", how:"轻松地骑，手不要撑在把手上。"},
    wristup:   {name:"手腕等长顶压（手背向上）", find:"坐在长凳上就行，不需要器械。", how:"前臂放在大腿上，手心朝下。另一只手压在手背上，手背向上用约一半的力顶住，保持不动。"},
    wristdown: {name:"手腕等长顶压（手心向上）", find:"坐在长凳上就行，不需要器械。", how:"和上一个一样，只是手心朝上。"},

    legpress:  {name:"腿举机", how:"双脚与髋同宽，踩在踏板中间。慢慢放下，直到膝盖约成 90°。尾椎一直贴着靠垫。", alts:{legext:"练到的也是大腿前侧，坐着做。", boxsquat:"同样是坐下再站起来，不需要器械。"}},
    row:       {name:"胸托坐姿划船", how:"胸口贴紧靠垫。把把手拉向肋骨，同时夹紧肩胛骨。", alts:{cablerow:"同样是向身体方向拉，用的是绳索器械。", revpec:"同样练上背，胸口靠在垫子上。"}},
    legcurl:   {name:"坐姿腿弯举", find:"你做的是坐姿版本。这张照片是俯卧版，要找的是脚踝后面有垫子的座椅。", how:"垫子压在脚踝后面。脚跟向下、向后弯，再用 3 秒慢慢放回去。", tempo:"3 秒放回", alts:{bridge:"练大腿后侧和臀部，在地垫上做。", hipthrust:"练臀部和大腿后侧，用器械做。"}},
    bridge:    {name:"臀桥", find:"去拉伸垫区找一块垫子。", how:"躺在地上，膝盖弯曲。把髋抬到身体成一条直线，夹紧臀部 2 秒。", tempo:"顶端夹紧 2 秒", alts:{hipthrust:"同样是髋部上抬，如果有空的器械就用器械。"}},
    deadbug:   {name:"死虫式", find:"去拉伸垫区找一块垫子。", how:"仰卧，双臂向上伸直，膝盖弯成 90°。慢慢放下对侧的手和腿，腰背保持贴地。", alts:{curlup:"轻柔的核心练习，同样是仰卧着做。"}},

    boxsquat:  {name:"坐凳深蹲", find:"任何一张结实的平凳都可以。向后坐到碰到凳子为止。", how:"凳子在你身后。向后坐到碰到凳子，再用脚跟发力站起来。双臂向前伸。", alts:{legpress:"同样是深蹲的动作，坐着、背有支撑。", legext:"练大腿前侧，坐着做。"}},
    pulldown:  {name:"高位下拉", how:"窄距握或反握（手心朝向自己）。把横杆拉到上胸口。", alts:{row:"另一种拉背动作，胸口有支撑。", cablerow:"另一种拉背动作，坐在绳索器械上做。"}},
    chestpress:{name:"坐姿推胸机", how:"坐稳。从胸口中间向前推，手腕保持挺直。手肘不要完全打直锁死。"},
    abduction: {name:"髋外展机", how:"坐好，垫子在膝盖外侧。向两边推开，停 2 秒。", tempo:"向外打开停 2 秒", alts:{bridge:"在地垫上练臀部，不需要器械。"}},
    sideplank: {name:"跪姿侧平板支撑", find:"去拉伸垫区找一块垫子。", how:"用前臂撑地，膝盖弯曲。把髋抬到身体成一条直线。", note:"如果右手肘内侧发麻，就跳过。", alts:{deadbug:"练核心，手肘不用承重。", curlup:"轻柔的核心练习，仰卧着做。"}},
    curlup:    {name:"小幅卷腹", find:"去拉伸垫区找一块垫子。", how:"一条腿弯曲，双手垫在腰下。头和肩膀抬起约 2 厘米，保持 8 秒。", tempo:"每次保持 8 秒", alts:{deadbug:"轻柔的核心练习，同样是仰卧着做。"}},

    hipthrust: {name:"臀推", find:"找臀推机或臀部发力器械。如果没有，就用一张平凳，再用“跳过 / 替换”按钮。", how:"背靠在垫子上，腰带压在髋部。向上顶起，夹紧臀部 2 秒。", tempo:"顶端夹紧 2 秒", alts:{bridge:"同样是夹紧臀部，在地上做，不需要器械。"}},
    revpec:    {name:"反向飞鸟机", find:"找蝴蝶机或后束飞鸟器械。这张照片是蝴蝶机，要面朝靠垫坐。", how:"面朝靠垫，手臂微微弯曲。把把手向后、向外打开。", alts:{row:"练上背，胸口有支撑。", cablerow:"练上背，用绳索器械做。"}},
    legext:    {name:"坐姿腿屈伸", how:"垫子压在小腿前侧。把膝盖伸直，再用 3 秒慢慢放下。", tempo:"3 秒放下", alts:{legpress:"同样练大腿前侧。", boxsquat:"练的是同样的肌肉，只用自己的体重。"}},
    cablerow:  {name:"坐姿绳索划船", how:"用 V 形把手。坐直，拉向肚子。身体不要前后晃。", alts:{row:"同样是拉的动作，胸口有支撑。", pulldown:"另一种拉背动作，从上往下拉。"}},
    adduction: {name:"髋内收机", find:"通常和髋外展是同一台机器，把垫子调到向内的位置。", how:"坐好，垫子在膝盖内侧。慢慢向中间夹紧。"},

    wristext:  {name:"反向腕弯举（手背向上）", find:"拿最轻的一对哑铃，坐在长凳上。", how:"前臂放在大腿上，手心朝下。抬起手背。2 秒抬起，3 秒放下。", tempo:"2 秒抬起，3 秒放下"},
    wristflex: {name:"腕弯举（手心向上）", find:"拿最轻的一对哑铃，坐在长凳上。", how:"同样的姿势，手心朝上。2 秒抬起，3 秒放下。", tempo:"2 秒抬起，3 秒放下"},
    rotation:  {name:"前臂旋转", find:"拿最轻的一对哑铃，坐在长凳上。", how:"握住哑铃的一端，手肘贴着身体弯成 90°。先把手心转向下，再转向上。"},
    thumbup:   {name:"手腕桡偏（拇指向上）", find:"拿最轻的一对哑铃，坐在长凳上。", how:"握住哑铃的一端，拇指朝上，前臂放稳。手腕向拇指一侧发力，把哑铃向上翘起。"}
  }
};
