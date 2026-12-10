import {clamp} from "./music.js";

// Adapted from the single-GRU architecture in Revach et al., KalmanNet,
// https://arxiv.org/abs/2107.10043
// The GRU estimates two gains. Position is measured in
// tempo-normalized score beats and speed in beats per nominal beat.
const inputs = 6, units = 6, stride = inputs + units + 1;
const gateSize = units * stride, output = 3 * gateSize;
const size = output + 2 * (units + 1);
const sigmoid = x => 1 / (1 + Math.exp(-x));
const zeros = n => new Float64Array(n);

export function initialWeights(seed = 73) {
  const weights = Float64Array.from({length:size}, () => {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return (seed / 4294967296 - .5) * .65;
  });
  for (let g = 0; g < 3; g++)
    for (let j = 0; j < units; j++) weights[g*gateSize + (j+1)*stride-1] = 0;
  weights[output+units] = .55;
  weights[output+2*units+1] = -.10;
  return weights;
}

function affineGate(w, start, x, h, activation) {
  const values = zeros(units);
  for (let j = 0; j < units; j++) {
    const offset = start + j*stride;
    let a = w[offset+stride-1];
    for (let i = 0; i < inputs; i++) a += w[offset+i]*x[i];
    for (let i = 0; i < units; i++) a += w[offset+inputs+i]*h[i];
    values[j] = activation(a);
  }
  return values;
}

export function startState(observation, speed = 1) {
  return {position:observation, speed, observed:observation, phaseUpdate:0, speedUpdate:0, h:zeros(units)};
}

export function filterStep(weights, old, observation, dt, clarity = 1, tape) {
  const prior = old.position + dt*old.speed;
  const error = observation-prior, bounded = clamp(error,-1.5,1.5);
  const normalized = Math.tanh(error);
  const features = [
    normalized, Math.abs(normalized), Math.tanh((observation-old.observed-dt)/Math.max(.4,dt)),
    Math.tanh(old.phaseUpdate), Math.tanh(2*old.speedUpdate), clamp(4*(clarity-.85),-1,1)
  ];
  const z = affineGate(weights,0,features,old.h,sigmoid);
  const r = affineGate(weights,gateSize,features,old.h,sigmoid);
  const gated = r.map((value,i) => value*old.h[i]);
  const c = affineGate(weights,2*gateSize,features,gated,Math.tanh);
  const h = z.map((value,i) => (1-value)*old.h[i]+value*c[i]);
  const heads = [0,1].map(k => {
    const start = output+k*(units+1);
    let sum = weights[start+units];
    for (let i = 0; i < units; i++) sum += weights[start+i]*h[i];
    return sigmoid(sum);
  });
  const trust = .55+.45*clamp(clarity,0,1);
  const phaseGain = trust*(.24+.69*heads[0]);
  const speedWeight = trust*(.035+.53*heads[1]), interval = Math.max(.45,dt);
  const speedGain = speedWeight/interval;
  const phaseUpdate = phaseGain*bounded, speedUpdate = speedGain*bounded;
  const speed = clamp(old.speed+speedUpdate,.44,1.85);
  if (tape) tape.push({old,h,features,z,r,c,gated,heads,dt,error,bounded,trust,phaseGain,speedGain,speed});
  // These two terms also describe the native velocity update as a weighted
  // observation. Playback can change its response without altering training.
  const observedSpeed = old.speed + bounded/interval;
  return {position:prior+phaseUpdate,speed,observed:observation,phaseUpdate,speedUpdate,h,speedWeight,observedSpeed};
}

// Backpropagation through both the recurrent gain network and the state
// update. Loss is scored BEFORE observing each next onset. A large timing
// error has bounded influence on the gradients.
export function predictionLoss(weights, sequence, gradient) {
  if (sequence.length < 2) return 0;
  const tape = gradient ? [] : null;
  let state = startState(sequence[0].beat), loss = 0;
  const count = sequence.length-1;
  for (let i = 1; i < sequence.length; i++) {
    const {beat,time,clarity} = sequence[i], dt = time-sequence[i-1].time;
    const error = Math.abs(beat-state.position-state.speed*dt);
    loss += error < .6 ? .5*error*error : .6*(error-.3);
    state = filterStep(weights,state,beat,dt,clarity,tape);
  }
  if (!gradient) return loss/count;
  let dPosition = 0, dSpeed = 0, dPhaseUpdate = 0, dSpeedUpdate = 0;
  let dHidden = zeros(units);
  for (let t = tape.length-1; t >= 0; t--) {
    const s = tape[t];
    const speedSlope = s.speed > .44 && s.speed < 1.85 ? dSpeed : 0;
    const dPhase = dPhaseUpdate + dPosition, dRate = dSpeedUpdate + speedSlope;
    let dPrior = dPosition-clamp(s.error,-.6,.6)/count;
    let dError = Math.abs(s.error)<1.5 ? dPhase*s.phaseGain+dRate*s.speedGain : 0;
    const dHeads = [
      dPhase*s.bounded*s.trust*.69,
      dRate*s.bounded*s.trust*.53/Math.max(.45,s.dt)
    ];
    for (let k = 0; k < 2; k++) {
      const start = output+k*(units+1), d = dHeads[k]*s.heads[k]*(1-s.heads[k]);
      gradient[start+units] += d;
      for (let i = 0; i < units; i++) {
        gradient[start+i] += d*s.h[i];
        dHidden[i] += d*weights[start+i];
      }
    }
    const dOld = zeros(units), dFeatures = zeros(inputs), dGated = zeros(units);
    function backGate(g, deltas, recurrent, dRecurrent) {
      for (let j = 0; j < units; j++) {
        const offset = g*gateSize+j*stride, d = deltas[j];
        gradient[offset+stride-1] += d;
        for (let i = 0; i < inputs; i++) {
          gradient[offset+i] += d*s.features[i];
          dFeatures[i] += d*weights[offset+i];
        }
        for (let i = 0; i < units; i++) {
          gradient[offset+inputs+i] += d*recurrent[i];
          dRecurrent[i] += d*weights[offset+inputs+i];
        }
      }
    }
    const dCandidate = dHidden.map((d,i) => d*s.z[i]*(1-s.c[i]*s.c[i]));
    backGate(2,dCandidate,s.gated,dGated);
    const dReset = dGated.map((d,i) => d*s.old.h[i]*s.r[i]*(1-s.r[i]));
    backGate(1,dReset,s.old.h,dOld);
    const dUpdate = dHidden.map((d,i) => d*(s.c[i]-s.old.h[i])*s.z[i]*(1-s.z[i]));
    backGate(0,dUpdate,s.old.h,dOld);
    for (let i = 0; i < units; i++) dOld[i] += dHidden[i]*(1-s.z[i])+dGated[i]*s.r[i];
    dHidden = dOld;
    dError += (dFeatures[0]+Math.sign(s.error)*dFeatures[1])*(1-s.features[0]**2);
    dPrior -= dError;
    dPosition = dPrior;
    dSpeed = speedSlope+dPrior*s.dt;
    dPhaseUpdate = dFeatures[3]*(1-s.features[3]**2);
    dSpeedUpdate = 2*dFeatures[4]*(1-s.features[4]**2);
  }
  return loss/count;
}

// A bounded update with a backtracking step keeps fine-tuning stable for
// short or unusually expressive practice passages.
export function fitWindows(weights, windows, step = 1) {
  if (!windows.length) return;
  const gradient = zeros(weights.length);
  let loss = 0;
  for (const window of windows) loss += predictionLoss(weights,window,gradient);
  const norm = Math.sqrt(gradient.reduce((sum,g) => sum+g*g,0));
  const scale = step/Math.max(norm, .02*windows.length);
  const candidate = weights.slice();
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < weights.length; i++)
      candidate[i] = clamp(weights[i]-scale*gradient[i]/2**j,-5,5);
    let next = 0;
    for (const window of windows) next += predictionLoss(candidate,window);
    if (next < loss) { weights.set(candidate); break; }
  }
}
