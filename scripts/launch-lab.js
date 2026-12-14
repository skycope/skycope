// Dev server only. No alternate camera, screenshot copies, or forced launch.
const $ = selector => document.querySelector(selector);
const frame = $("iframe");
const result = $("#result");
for (let i = 0; i < 8; i++) $("#angle").add(new Option(i * 45 + "°", i, false, i === 4));

let trace, timer;
$("#save").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(trace)], { type: "application/json" }));
  a.download = "launch-" + trace.seed + "-" + trace.angle + "-" + trace.weather + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

$("#run").onclick = () => {
  clearInterval(timer);
  const seed = Number($("#seed").value), weather = $("#weather").value, renderer = $("#renderer").value;
  const angle = Number($("#angle").value) * 45;
  trace = { seed, weather, renderer, angle, frames: [], events: [], contacts: [] };
  $("#save").disabled = true;
  $("#run").disabled = true;
  result.textContent = "Loading the game…";
  const started = performance.now();
  let state, placed, held, released, launch, previous;
  let turn = 0, step = 0, gap = 0, lastReport = 0;
  function finish(message) {
    clearInterval(timer);
    if (state) state.keys.delete("w");
    trace.outcome = message;
    result.textContent = message;
    $("#save").disabled = false;
    $("#run").disabled = false;
  }
  frame.onload = () => {
    timer = setInterval(() => {
      const now = performance.now();
      if (now - started > 90000) return finish("Timed out. Check WebGPU availability and the saved trace.");
      state = frame.contentWindow.skycope;
      if (!state?.revealedAt) return;
      const r = state.boat.ride;
      const w = state.walker;
      const { events, frames } = state.stability.drain();
      trace.events.push(...events);
      trace.frames.push(...frames);
      const reveal = frame.contentWindow.performance.timeOrigin + state.revealedAt;
      for (const f of frames) {
        if (previous && previous[0] >= reveal && f[0] <= reveal + 5000) gap = Math.max(gap, f[0] - previous[0]);
        if (held && previous) {
          step = Math.max(step, Math.hypot(f[1]-previous[1], f[2]-previous[2], f[3]-previous[3]));
          const a = f[4]-previous[4];
          turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(a), Math.cos(a))), Math.abs(f[5]-previous[5]));
        }
        previous = f;
      }
      if (!placed) {
        if (frame.contentWindow.performance.now() - state.revealedAt < 5200) return;
        if (r.afloat) return finish("Boat already afloat. Use a fresh browser profile.");
        const p = state.boat.landmark, yaw = p.facing + angle * Math.PI / 180;
        const x = p.x - Math.sin(yaw)*3, z = p.z - Math.cos(yaw)*3;
        Object.assign(w.cat, { x, z, y: w.surface(x,z), heading: yaw, speed: 0 });
        Object.assign(w.camera, { yaw, targetY: w.cat.y });
        r.wake();
        placed = now;
        return;
      }
      if (!held && now - placed > 800) {
        held = now;
        state.keys.add("w");
      }
      if (r.ride.state === "launching" && !launch) launch = now;
      if (launch && !released && (r.ride.t >= 1.8 || r.afloat)) {
        state.keys.delete("w");
        released = now;
      }
      const birds = state.landscape.wildlife.penguins.birds;
      const margin = Math.min(...birds.map(b => r.launcher.clearance(b.x,b.z)));
      trace.contacts.push({ ms: now - placed, phase: r.ride.state, held: !!held && !released, margin });
      const stats = r.ride.state + " · startup max " + gap.toFixed(0) + " ms · camera max " +
        step.toFixed(2) + " m / " + (turn*180/Math.PI).toFixed(1) + "° · nearest bird to route " + margin.toFixed(2) + " m";
      if (now - lastReport > 250) { result.textContent = stats; lastReport = now; }
      if (r.afloat && now - held >= 20000) finish("Reached water · " + stats);
      else if (!launch && now - placed > 12000) finish("No contact · " + stats);
    }, 40);
  };
  frame.src = "/?perf&seed=" + seed + "&minutes=750&weather=" + weather + "&renderer=" + renderer;
};
