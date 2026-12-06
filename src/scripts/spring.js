/* Spring integrator adapted from glisse (MIT).
   Copyright (c) 2026 Kelvin Zhang. See README for the license notice.
   https://github.com/0kzh/glisse */

const moving = new Set();
let frame = 0;
let last = 0;

function reduced() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// 解析解推进一步：过阻尼、临界阻尼、欠阻尼三种情况分别处理
function advance(s, dt) {
  const x = s.value - s.target;
  const v = s.velocity;
  const half = s.damping / 2;
  const disc = half * half - s.stiffness;
  if (Math.abs(disc) < 1e-4) {
    const decay = Math.exp(-half * dt);
    const b = v + half * x;
    s.value = s.target + decay * (x + b * dt);
    s.velocity = decay * (v - half * b * dt);
  } else if (disc > 0) {
    const root = Math.sqrt(disc);
    const r1 = -half + root;
    const r2 = -half - root;
    const a = (v - r2 * x) / (r1 - r2);
    const b = x - a;
    s.value = s.target + a * Math.exp(r1 * dt) + b * Math.exp(r2 * dt);
    s.velocity = a * r1 * Math.exp(r1 * dt) + b * r2 * Math.exp(r2 * dt);
  } else {
    const omega = Math.sqrt(-disc);
    const decay = Math.exp(-half * dt);
    const cos = Math.cos(omega * dt);
    const sin = Math.sin(omega * dt);
    s.value = s.target + decay * (x * cos + ((v + half * x) / omega) * sin);
    s.velocity = decay * (v * cos - ((half * v + s.stiffness * x) / omega) * sin);
  }
}

function tick(time) {
  frame = 0;
  const dt = Math.min(0.064, Math.max(0, (time - last) / 1000));
  last = time;
  for (const s of moving) {
    advance(s, dt);
    // 停止阈值按弹簧自身的量纲给定：缩放用 1e-4，像素用 0.01，
    // 避免在回弹波峰处被提前吸附到终点（旧版固定 0.05 会截掉 bouncy 的回弹）
    if (Math.abs(s.value - s.target) < s.precision && Math.abs(s.velocity) < s.precision * 10) {
      s.value = s.target;
      s.velocity = 0;
      moving.delete(s);
    }
    s.paint(s.value, s.velocity);
  }
  if (moving.size) frame = requestAnimationFrame(tick);
}

export const springPresets = {
  snappy: { down: [680, 34], up: [460, 13] },
  default: { down: [520, 32], up: [280, 12] },
  bouncy: { down: [480, 30], up: [168, 8.5] },
};

/**
 * precision：停止判定精度，按数值量纲传入。缩放类建议 1e-4，像素类建议 0.01。
 */
export function createSpring(value, stiffness, damping, paint, precision = 1e-3) {
  const s = { value, target: value, velocity: 0, stiffness, damping, paint, precision };
  return {
    get value() {
      return s.value;
    },
    get velocity() {
      return s.velocity;
    },
    set(target, instant = false, velocity) {
      s.target = target;
      if (velocity !== undefined) s.velocity = velocity;
      if (instant || reduced() || document.hidden) {
        s.value = target;
        s.velocity = 0;
        moving.delete(s);
        paint(target, 0);
        return;
      }
      moving.add(s);
      if (!frame) {
        last = Number(document.timeline?.currentTime ?? performance.now());
        frame = requestAnimationFrame(tick);
      }
    },
    tune(nextStiffness, nextDamping) {
      s.stiffness = nextStiffness;
      s.damping = nextDamping;
    },
    stop() {
      moving.delete(s);
    },
  };
}
