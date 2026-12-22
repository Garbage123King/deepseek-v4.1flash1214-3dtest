import {
  Fn,
  abs,
  clamp,
  cos,
  float,
  mix,
  pow,
  sin,
  vec2,
  vec3,
} from 'three/tsl';

/**
 * Tileable animated caustic network. A cheap domain-warped interference field that
 * produces the bright, shifting filaments sunlight casts through a rippled water surface.
 */
export const causticPattern: any = Fn(([p, t]: any) => {
  const q = p.mul(0.95).toVar();
  const tt = t.mul(0.55);
  q.addAssign(vec2(sin(q.y.mul(1.7).add(tt)), cos(q.x.mul(1.5).sub(tt.mul(0.8)))).mul(0.48));
  q.addAssign(vec2(sin(q.y.mul(2.35).sub(tt.mul(0.65))), cos(q.x.mul(2.15).add(tt.mul(0.7)))).mul(0.2));
  const a = sin(q.x.mul(2.15).add(tt)).mul(sin(q.y.mul(1.95).sub(tt.mul(0.9))));
  const b = sin(q.x.mul(3.7).sub(tt.mul(1.2)).add(1.3)).mul(sin(q.y.mul(3.3).add(tt.mul(0.8))));
  const c = sin(q.x.mul(5.2).add(q.y.mul(4.1)).add(tt.mul(1.5)));
  const f = abs(a.add(b.mul(0.45)).add(c.mul(0.14)));
  return pow(clamp(f.oneMinus(), 0.0, 1.0), 3.2);
});

/** Soft rectangle falloff for UVs in 0..1. */
export const softRect = Fn(([uv, feather]: any) => {
  const fx = clamp(uv.x.div(feather), 0.0, 1.0);
  const fy = clamp(uv.y.div(feather), 0.0, 1.0);
  const ex = clamp(uv.x.oneMinus().div(feather), 0.0, 1.0);
  const ey = clamp(uv.y.oneMinus().div(feather), 0.0, 1.0);
  const sx = fx.mul(fx).mul(float(3.0).sub(fx.mul(2.0)));
  const sy = fy.mul(fy).mul(float(3.0).sub(fy.mul(2.0)));
  const exs = ex.mul(ex).mul(float(3.0).sub(ex.mul(2.0)));
  const eys = ey.mul(ey).mul(float(3.0).sub(ey.mul(2.0)));
  return sx.mul(sy).mul(exs).mul(eys);
});

/** Warm/cool colour ramp helper. */
export const tint = Fn(([c, t]: any) => {
  return vec3(mix(c.x.mul(1.08), c.x, t), mix(c.y, c.y.mul(0.98), t), mix(c.z.mul(0.92), c.z.mul(1.08), t));
});
