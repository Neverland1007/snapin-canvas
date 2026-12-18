// Blender turntable: 60 poses at 6° intervals followed by the extra 2°
// steps near the front. Keep the glasses and their reflections in the pose.
const front = new Map();
let index = 60;
for (let angle = -24; angle <= 24; angle += 2) {
  if (angle % 6) front.set(angle, index++);
}
function frameAt(degrees) {
  const yaw = Math.round(degrees / 2) * 2;
  return front.get(yaw) ?? ((Math.round(yaw / 6) % 60) + 60) % 60;
}
function ease(t) {
  return t * t * (3 - 2 * t);
}
function glance(t, start) {
  const elapsed = t - start;
  if (elapsed < 0 || elapsed > 1.8) return 0;
  return ease(Math.min(1, elapsed / .5, (1.8 - elapsed) / .6));
}
export function bananaPose(t, working) {
  const cycle = working ? .92 : 12;
  const phase = t % cycle;
  const beat = working ? phase : phase - 11;
  const spin = !working || Math.floor(t / cycle) % 3 === 2;
  let yaw = working ? 0 : -22 * glance(phase, 1.3) + 18 * glance(phase, 5.6);
  let lift = 0, squash = 0;
  if (beat >= 0 && beat < .78) {
    if (beat < .12) squash = .1 * Math.sin(Math.PI * beat / .12);
    else if (beat < .62) {
      const u = (beat - .12) / .5;
      lift = 4 * u * (1 - u);
      if (spin) yaw = 360 * ease(u);
      else yaw = 16 * lift * (Math.floor(t / cycle) % 2 ? 1 : -1);
    } else squash = .13 * Math.sin(Math.PI * (beat - .62) / .16);
  }
  const breath = .55 * Math.sin(Math.PI * t / 2);
  return {
    frame: frameAt(yaw),
    y: -breath - lift * (spin ? 10 : 6) + squash * 14,
    tilt: spin && lift > 0 ? -7 * lift : yaw * .21,
    scale: 1 - squash + .04 * lift
  };
}
